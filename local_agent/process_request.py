#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
他施設展開 手術説明書 ローカルエージェント連携パイプライン
リクエストJSONからMarkdown草案を生成・検証し、Patient-informationの組版エンジンでWord(.docx)を出力する。
"""

from __future__ import annotations
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
WORKSPACE_ROOT = BASE_DIR.parents[1]
PATIENT_INFO_DIR = WORKSPACE_ROOT / "10_Medical" / "Patient-information"
PATIENT_INFO_SRC = PATIENT_INFO_DIR / "src"
CONVERT_SCRIPT = PATIENT_INFO_DIR / "convert_to_office.py"

COMPILE_TIMEOUT_SECONDS = 60
SOFFICE_TIMEOUT_SECONDS = 30
QLMANAGE_TIMEOUT_SECONDS = 20


def ensure_workspace_site_packages() -> None:
    """ワークスペース内 venv の site-packages を親プロセスの sys.path に追加する（Mac/Linux サンドボックス対応）。"""
    venv_lib = WORKSPACE_ROOT / "scratch" / "python" / ".venv" / "lib"
    if not venv_lib.is_dir():
        return
    for sp in sorted(venv_lib.glob("python*/site-packages"), reverse=True):
        if sp.is_dir() and str(sp) not in sys.path:
            sys.path.append(str(sp))


def has_python_docx() -> bool:
    """親プロセスまたはワークスペース site-packages で python-docx が利用可能か判定する。"""
    ensure_workspace_site_packages()
    try:
        import docx  # noqa: F401
        return True
    except ImportError:
        return False


ensure_workspace_site_packages()

# 禁止表現（主観的安心表現・過度な保証）
FALSE_REASSURANCE_PATTERNS = [
    re.compile(r"安心(?:して|な|感)", re.I),
    re.compile(r"心配(?:ありません|いりません|無用)", re.I),
    re.compile(r"100%安全", re.I),
    re.compile(r"危険性(?:ゼロ|は全くありません)", re.I),
    re.compile(r"絶対に治る", re.I),
]

# 署名欄パターン（説明書マスターには署名欄を含めない規約）
SIGNATURE_PATTERNS = [
    re.compile(r"説明医師署名", re.I),
    re.compile(r"患者(?:・家族)?同意署名", re.I),
    re.compile(r"上記説明を理解し、同意します", re.I),
]


def load_request(json_path: Path) -> dict:
    with open(json_path, "r", encoding="utf-8") as f:
        return json.load(f)


def find_matching_source(procedure_name: str) -> Path | None:
    """既存の14術式原本から類似するものを検索"""
    if not PATIENT_INFO_SRC.is_dir():
        return None
    for md_file in PATIENT_INFO_SRC.glob("*.md"):
        stem = md_file.stem
        # キーワード照合（副鼻腔炎、真珠腫、扁桃、鼓膜、デュピクセント、顔面神経、甲状腺など）
        keywords = [
            "副鼻腔", "ESS", "デュピクセント", "真珠腫", "鼓室形成", "扁桃", "アデノイド",
            "鼓膜", "リティンパ", "顔面神経", "鼻中隔", "下鼻甲介", "脂肪腫", "人工内耳",
            "声帯", "ラリンゴ", "甲状腺", "耳下腺", "軟口蓋", "声門", "下咽頭", "上咽頭", "中咽頭"
        ]
        for kw in keywords:
            if kw in procedure_name and kw in stem:
                return md_file
    return None


def generate_draft_markdown(request_data: dict, output_path: Path) -> Path:
    """リクエストJSONから初期ドラフトMarkdownを作成"""
    req_id = request_data.get("requestId", "REQ-UNKNOWN")
    facility = request_data.get("facility", "依頼施設")
    doctor_name = request_data.get("doctorName", "担当医")
    procedure = request_data.get("procedureName", "説明文書")

    # 汎用プロトコルとリスク情報
    treatment_protocol = request_data.get("treatmentProtocol", "")
    if not treatment_protocol:
        # 旧形式フォールバック
        parts = []
        if request_data.get("anesthesia"): parts.append(f"麻酔方式: {request_data.get('anesthesia')}")
        if request_data.get("stayDuration"): parts.append(f"入院期間目安: {request_data.get('stayDuration')}")
        if request_data.get("woundCare"): parts.append(f"創部・処置仕様: {request_data.get('woundCare')}")
        if request_data.get("bathingRule"): parts.append(f"入浴・生活目安: {request_data.get('bathingRule')}")
        if request_data.get("postopPrecautions"): parts.append(f"注意事項: {request_data.get('postopPrecautions')}")
        treatment_protocol = "、".join(parts) or "貴院の標準的運用プロトコルに準拠"

    complications = request_data.get("complications", "一般的な偶発症・合併症・副作用（出血、感染、アレルギー等）")
    notes = request_data.get("customNotes", "")

    # 類似原本があるか確認
    similar_src = find_matching_source(procedure)
    source_ref = f"依頼施設プロトコル（{facility}）"
    if similar_src:
        source_ref += f" ＋ 院内既存原本({similar_src.name})を参考"

    # 手術か非手術か判定してラベル切り替え
    is_surgery = any(kw in procedure for kw in ["手術", "摘出", "切除", "形成", "挿入", "穿孔", "排膿"])
    date_label = "**手術日**" if is_surgery else "**実施予定日**"
    site_label = "**術側**" if is_surgery else "**部位・対象（該当時）**"

    target_audience = request_data.get("targetAudienceLabel", "")
    volume_label = request_data.get("volumeLabel", "")
    is_elderly = "高齢者" in target_audience or "大きな文字" in target_audience
    is_compact = "1枚" in volume_label or "コンパクト" in volume_label

    extra_fm = ""
    if is_elderly:
        extra_fm += 'font_size: "14"\n'
    if target_audience:
        extra_fm += f'target_audience: "{target_audience}"\n'

    # 高齢者・大活字指定時は「用紙1枚に固執しない」方針を適用（十分な臨床情報と可読性を優先し自然な複数ページ展開）
    if is_compact and not is_elderly:
        # 一般成人向け・標準サイズ(10.5pt)でのA4用紙1枚コンパクトドラフト
        content = f"""---
title: "{procedure} のご説明"
version: "0.1.0"
status: "draft"
reviewed_by: "未確認"
review_date: ""
evidence_source: "{source_ref}"
change_reason: "他施設リクエスト({req_id} / {facility} {doctor_name}先生)に基づく要点コンパクトドラフト作成"
updated: "2026-10-23"
{extra_fm}---

# 🏥 {procedure} のご説明

{date_label}：＿＿＿＿＿＿＿＿＿＿＿＿　　　　{site_label}：＿＿＿＿＿＿＿＿＿＿＿＿

> [!IMPORTANT]
> **【要医師確認ドラフト（{facility} 提供版）】** 本説明書はAI支援試作版です。担当医の最終確認（Human Check）を経てから患者様へご説明・ご交付ください。

{procedure} について、処置の目的、手順、およびご自宅での注意点をご説明します。

---

## 1. この治療・処置の目的と特徴
* **治療・検査の目的**: 病変の制御および詳しい原因の特定・機能改善を目指します。
* **身体への負担の軽減**: 安全に配慮した標準的手順により、身体への侵襲をできる限り抑えて実施します。
* **手術・治療を行わない場合の選択肢（代替療法・自然経過）**: 本処置を受けるかは患者さんの自由意志です。経過観察や保存的治療などの代替選択肢について担当医とご相談いただけます。

---

## 2. 当日の流れと手順（{facility} 仕様）
* **麻酔および運用プロトコル**: {treatment_protocol}
* **安全管理**: リアルタイムで周辺組織や血管・神経を確認しながら、安全最優先で進めます。

---

## 3. ご自宅での過ごし方と注意点
{f'* **当院からの特記事項**: {notes}' if notes else '* **安静度と生活制限**: 処置後の注意事項や内服薬等の指示を遵守してください。'}
* **生活の注意**: 再出血や創部悪化を防ぐため、当日の激しい運動、長風呂、飲酒、創部を強く触る行為は避けてください。

---

## 4. 起こりうる症状と、至急ご連絡いただきたい目安（緊急受診）
重点リスク・合併症（{complications}）および一般的な偶発症に注意が必要です。

> [!CAUTION]
> ### ⚠️ 次の症状が現れた場合は、我慢せず至急当院へご連絡・ご受診ください
> - 「止まらない多量の出血」
> - 「急激な腫れ・硬い盛り上がり」
> - 「激しい痛み・38℃以上の高熱」
> - 「息苦しさ・呼吸困難・声のかすれや飲み込みにくさ」
"""
    else:
        # 通常の複数ページ包括ドラフト
        content = f"""---
title: "{procedure} のご説明"
version: "0.1.0"
status: "draft"
reviewed_by: "未確認"
review_date: ""
evidence_source: "{source_ref}"
change_reason: "他施設リクエスト({req_id} / {facility} {doctor_name}先生)に基づくドラフト作成"
updated: "2026-10-23"
{extra_fm}---

# 🏥 {procedure} のご説明

{date_label}：＿＿＿＿＿＿＿＿＿＿＿＿　　　　{site_label}：＿＿＿＿＿＿＿＿＿＿＿＿

> [!IMPORTANT]
> **【要医師確認ドラフト（{facility} 提供版）】**
> 本説明書はAI支援により起草された試作版です。貴院の運用指針および担当医による最終確認（Human Check）を経てから患者様へご説明・ご交付ください。

この説明書は、{procedure} を受けられる患者さんとご家族に対し、病態、治療の目的・必要性、代替手段、処置内容、リスク・合併症、および術後の生活上の注意点について詳しくご説明するものです。

---

## 1. 病名と病態について
* **病因と病態**: 症状の原因となっている疾患の病態について説明します。病変や機能障害を放置すると、徐々に進行したり日常生活に大きな支障をきたす恐れがあります。
* **病状の評価**: 診察および精密検査の結果に基づき、現在の状態を正確に把握した上で本方針を計画しています。

---

## 2. 治療・処置の目的と必要性
* **治療の目的**: 病変の除去・制御および機能の改善・維持を目指します。
* **期待される効果**: 症状の緩和、日常生活におけるQOL（生活の質）の向上を図り、将来的な重篤な合併症を予防します。

---

## 3. 手術・治療を行わない場合の選択肢と自然経過（代替療法）
本治療・処置を受けるかどうかは、患者さんご自身の自由意志に基づいて決定していただけます。

* **治療を行わない場合（自然経過）**: 直ちに命に関わらない病態では、急いで手術や処置を行わずに定期検査を行いながら経過観察とすることも選択肢の一つです。ただし、病態によっては自然回復が期待できず、年月とともに症状が進行・悪化する可能性があります。
* **代替療法・保存的治療**: 病状やご希望に応じて、薬物療法、装具療法（補聴器等）、または他の保存的処置など、手術以外の代替手段が検討可能な場合があります。それぞれのメリットとデメリットを担当医とご相談の上、納得のいく方針をお選びいただけます。

---

## 4. 予定される手術・処置の内容と手順
* **麻酔および運用仕様（{facility} プロトコル）**: {treatment_protocol}
* **具体的な手順**: 安全に万全の配慮を払いながら、標準的な術式に沿って進めます。
* **術中判断による変更の可能性**: 手術中の病変の広がりや癒着の程度、解剖学的異常が確認された場合、安全を最優先として予定術式を変更することがあります。

---

## 5. 起こりうる主なリスク・合併症（インフォームド・コンセント）
安全に万全の配慮を尽くして実施いたしますが、解剖学的局在や体質・病態により、以下のような合併症・副作用が起こる可能性があります。

* **重点リスク・特記事項**: {complications}
* **一般的な偶発症・有害事象**: 局所の出血や腫脹、創部・穿刺部感染、薬剤に伴うアレルギー反応など。

---

## 6. 入院・療養の経過と日常生活の注意点
{f'* **当院からの特記事項**: {notes}' if notes else '* **日常生活**: 処置後の注意事項や内服薬・点眼/点鼻等の指示を遵守してください。'}
* **安静度と生活制限**: 術後の創部安静、入浴・洗髪・運動等の制限期間については、回復状況に応じて医師が個別にお伝えします。

---

## 7. 緊急時の受診目安（Red Flags・連絡基準）
処置・治療後に以下のような異常を認めた場合は、我慢せず直ちに当院までご連絡ください。

> [!WARNING]
> **すぐに病院へ連絡すべき症状（Red Flags）**
> - 「止まらない多量の出血」
> - 「激しい痛み・頭痛」
> - 「38℃以上の高熱」
> - 「呼吸苦・強い息苦しさ」
> - 「急激な腫れ・視力や聴力の急変」

---

## 8. 長期的な経過観察・通院について
処置や手術が終了した後も、治癒の確認や再発予防のために定期的な通院・検査が必要となる場合があります。指示された通院スケジュールを守ってご受診ください。
"""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(content, encoding="utf-8")
    return output_path


def validate_markdown_strict(md_path: Path) -> list[str]:
    """厳格な患者説明書バリデーション（10_Medical/Patient-information 及び medical-writer 規約準拠）"""
    if not md_path.is_file():
        return [f"ファイルが存在しません: {md_path}"]

    content = md_path.read_text(encoding="utf-8")
    errors = []

    # 1. YAMLフロントマターおよび必須フィールド検査 (medical-writer準拠)
    if not content.startswith("---"):
        errors.append("YAMLフロントマターが存在しません。")
    else:
        parts = content.split("---", 2)
        if len(parts) < 3:
            errors.append("YAMLフロントマターの構文が不正です。")
        else:
            fm_text = parts[1]
            required_fields = ["title", "version", "status", "reviewed_by", "review_date", "evidence_source", "change_reason", "updated"]
            for field in required_fields:
                if not re.search(rf"^{field}\s*:", fm_text, re.MULTILINE):
                    errors.append(f"フロントマターに必須フィールド '{field}' がありません。")

    # 2. 未置換プレースホルダー検査 (medical-writer準拠)
    placeholder_patterns = [
        re.compile(r"\{\{[^}]+\}\}"),
        re.compile(r"\b(?:TODO|FIXME|TBD|PLACEHOLDER)\b", re.I),
        re.compile(r"\[(?:要記載|未設定|要入力|要確認)\]", re.I),
        re.compile(r"\bundefined\b", re.I),
    ]
    for line_idx, line in enumerate(content.splitlines(), start=1):
        for pattern in placeholder_patterns:
            if match := pattern.search(line):
                # テンプレート変数説明等の例外でなければエラー
                errors.append(f"未置換プレースホルダー（行{line_idx}）: {match.group(0)}")

    # 3. 禁止表現（主観的安心表現）検査 (Prohibition of False Reassurance)
    for pattern in FALSE_REASSURANCE_PATTERNS:
        matches = pattern.findall(content)
        if matches:
            errors.append(f"禁止された主観的安心表現が検出されました: {matches}")

    # 4. 署名欄混入検査 (Omission of Signature Block)
    for pattern in SIGNATURE_PATTERNS:
        matches = pattern.findall(content)
        if matches:
            errors.append(f"説明書マスターに署名欄が含まれています（署名欄は院内同意書で一元管理するため削除してください）: {matches}")

    # 5. 手書きメタデータ欄の存在確認 (Front-page Clinical Metadata)
    if not re.search(r"\*\*(?:手術日|実施予定日)\*\*：", content):
        errors.append("1ページ目冒頭の必須手書き記入欄（**手術日**：または**実施予定日**：...）が見当たりません。")

    # 6. 医療安全受診目安の存在確認 (Safety Checklist / Red Flags)
    if not re.search(r"(?:連絡|受診|救急|直ちに|異常|緊急)", content):
        errors.append("術後の緊急連絡先・受診目安（Red Flags）の記載が見当たりません。")

    # 7. インフォームド・コンセント項目：手術・治療を行わない場合の選択肢（代替治療・自然経過）
    # ※要点サマリー・簡潔版（外来処置向け等）の場合は、紙面制約・要点伝達を最優先とするため代替療法の省略を許容
    is_compact = bool(re.search(r'(?:volume|分量)\s*[:=]\s*["\']?(?:compact|簡潔|要点|a4_one)', content, re.I))
    if not is_compact:
        if not re.search(r"(?:手術|治療|処置)を行わない(?:場合|選択|経過|こと)|代替(?:治療|選択|手段|療法)|保存的(?:治療|療法)|補聴器", content):
            errors.append("インフォームド・コンセント必須項目「手術・治療を行わない場合の選択肢・自然経過（代替療法等）」の記載が見当たりません（※簡潔版の場合はフロントマターに volume: compact を明記してください）。")

    # 8. 見出し階層飛び検査 (Heading Levels Jump check)
    body = content.split("---", 2)[2] if content.startswith("---") and len(content.split("---", 2)) >= 3 else content
    levels = [
        len(m.group(1))
        for line in body.splitlines()
        if (m := re.match(r"^(#{1,6})\s+", line))
    ]
    if any(next_level > level + 1 for level, next_level in zip(levels, levels[1:])):
        errors.append("見出し階層が飛んでいます（例: # の直後に ### がある等）。")

    return errors


def validate_docx_post_compile(docx_path: Path, source_md_path: Path = None) -> list[str]:
    """Word(.docx)組版後の機械的検査（構造・欠落・文字化け等の完全性検証）"""
    if not docx_path.is_file():
        return [f"生成されたdocxファイルが存在しません: {docx_path}"]

    errors = []
    ensure_workspace_site_packages()
    try:
        import docx
    except ImportError:
        return [
            "python-docx が利用できないため、組版後Wordファイルの機械的構造検査を実行できませんでした（Fail-Closed）。"
        ]

    try:
        doc = docx.Document(docx_path)
    except Exception as e:
        return [f"Word文書の読み込みに失敗しました（破損の可能性）: {e}"]

    # 1. パラグラフ数・文字数の最低基準検査
    total_paragraphs = len(doc.paragraphs)
    if total_paragraphs < 5:
        errors.append(f"Word文書の段落数が少なすぎます（{total_paragraphs}段落）。組版が途中で途切れた可能性があります。")

    all_text = "\n".join(p.text for p in doc.paragraphs)
    if len(all_text.strip()) < 200:
        errors.append(f"Word文書のテキスト量が極端に少ないです（{len(all_text.strip())}文字）。")

    # 2. Markdownの主要見出しがWord側に見出しまたは段落として正しく反映されているか確認
    if source_md_path and source_md_path.is_file():
        md_text = source_md_path.read_text(encoding="utf-8")
        md_headings = re.findall(r"^##\s+(.+)$", md_text, re.MULTILINE)
        for h in md_headings:
            clean_h = re.sub(r"[\*\_\#\(\)]", "", h).strip()
            # 見出しキーワードがWord内に存在するか
            core_keyword = clean_h.split()[0] if clean_h else ""
            if core_keyword and core_keyword not in all_text:
                errors.append(f"Markdownの見出し項目「{clean_h}」がWord文書内で見つかりません（セクション欠落の可能性）。")

    # 3. 未展開テンプレートプレースホルダーの検査
    unexpanded_vars = re.findall(r"\{[a-zA-Z0-9_]+\}", all_text)
    if unexpanded_vars:
        errors.append(f"Word文書内に未展開のテンプレート変数が残存しています: {set(unexpanded_vars)}")

    # 4. 文字化け・置換異常文字の検査
    if "\ufffd" in all_text:
        errors.append("Word文書内に文字化け（Unicode置換文字 \\ufffd）が検出されました。")

    return errors


def _sanitize_filename_segment(value: str, fallback: str) -> str:
    """ファイル名に使えない区切り文字および半角・全角スペースをアンダースコアへ正規化する。"""
    normalized = re.sub(r"[\s/\\]+", "_", value.strip()).strip("_")
    return normalized or fallback


def build_output_filename(request_data: dict) -> str:
    """リクエストJSONから成果物Wordファイル名を決定する（deliverablePath優先・全角スペース正規化）。"""
    deliverable_path = str(request_data.get("deliverablePath", "")).strip()
    if deliverable_path.lower().endswith(".docx"):
        name = Path(deliverable_path).name
        if name:
            return name

    req_id = _sanitize_filename_segment(str(request_data.get("requestId", "REQ-UNKNOWN")), "REQ-UNKNOWN")
    facility = _sanitize_filename_segment(str(request_data.get("facility", "病院")), "病院")
    procedure = _sanitize_filename_segment(str(request_data.get("procedureName", "手術説明書")), "手術説明書")
    return f"{req_id}_{facility}_{procedure}.docx"


def _isolated_office_env(base_dir: Path) -> dict[str, str]:
    """サンドボックス内でのLibreOfficeハングを防ぐためHOME/XDG_CACHE_HOMEを一時ディレクトリへ隔離する。"""
    lo_home = base_dir / "lo_home"
    lo_home.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["HOME"] = str(lo_home)
    env["XDG_CACHE_HOME"] = str(lo_home)
    return env


def generate_qa_previews(
    docx_path: Path,
    qa_dir: Path,
    timeout_seconds: int = SOFFICE_TIMEOUT_SECONDS,
) -> dict:
    """Visual QA用のPDF/PNGおよびQuickLookプレビューをタイムアウト付きで安全に生成する。"""
    qa_dir.mkdir(parents=True, exist_ok=True)
    result: dict[str, object] = {
        "docx": str(docx_path),
        "pdf": None,
        "page_count": None,
        "extracted_text_chars": None,
        "png_pages": [],
        "quicklook_png": None,
        "warnings": [],
    }
    warnings: list[str] = []

    soffice_cmd = shutil.which("soffice")
    if not soffice_cmd and sys.platform == "darwin":
        mac_lo = Path("/Applications/LibreOffice.app/Contents/MacOS/soffice")
        if mac_lo.is_file():
            soffice_cmd = str(mac_lo)

    with tempfile.TemporaryDirectory(prefix="lo_qa_") as lo_tmp:
        tmp_path = Path(lo_tmp)
        lo_profile = tmp_path / "lo_profile"
        lo_profile.mkdir(parents=True, exist_ok=True)
        isolated_env = _isolated_office_env(tmp_path)

        if soffice_cmd:
            cmd = [
                soffice_cmd,
                f"-env:UserInstallation=file://{lo_profile}",
                "--headless",
                "--convert-to",
                "pdf",
                "--outdir",
                str(qa_dir),
                str(docx_path),
            ]
            try:
                res = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    env=isolated_env,
                    timeout=timeout_seconds,
                )
                if res.returncode != 0:
                    detail = (res.stderr or res.stdout or "").strip()
                    warnings.append(f"soffice PDF変換が非0終了しました (code={res.returncode}): {detail}")
            except subprocess.TimeoutExpired:
                warnings.append(f"soffice PDF変換がタイムアウトしました ({timeout_seconds}s)。")
        else:
            warnings.append("soffice が見つからないため PDF 変換をスキップしました。")

        pdf_path = qa_dir / f"{docx_path.stem}.pdf"
        if pdf_path.is_file():
            result["pdf"] = str(pdf_path)
            pdftotext_cmd = shutil.which("pdftotext")
            if pdftotext_cmd:
                try:
                    txt_res = subprocess.run(
                        [pdftotext_cmd, str(pdf_path), "-"],
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        timeout=15,
                    )
                    if txt_res.returncode == 0:
                        extracted = txt_res.stdout
                        result["extracted_text_chars"] = len(extracted.strip())
                        ff_count = extracted.count("\x0c")
                        result["page_count"] = ff_count if ff_count > 0 else (1 if extracted.strip() else 0)
                    else:
                        warnings.append(f"pdftotext 実行に失敗しました: {txt_res.stderr.strip()}")
                except subprocess.TimeoutExpired:
                    warnings.append("pdftotext がタイムアウトしました (15s)。")

            pdftoppm_cmd = shutil.which("pdftoppm")
            if pdftoppm_cmd:
                try:
                    ppm_res = subprocess.run(
                        [pdftoppm_cmd, "-png", "-r", "150", str(pdf_path), str(qa_dir / "page")],
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        timeout=20,
                    )
                    if ppm_res.returncode == 0:
                        result["png_pages"] = [str(p) for p in sorted(qa_dir.glob("page-*.png"))]
                    else:
                        warnings.append(f"pdftoppm 実行に失敗しました: {ppm_res.stderr.strip()}")
                except subprocess.TimeoutExpired:
                    warnings.append("pdftoppm がタイムアウトしました (20s)。")

    if sys.platform == "darwin":
        ql_cmd = shutil.which("qlmanage")
        if ql_cmd:
            try:
                ql_res = subprocess.run(
                    [ql_cmd, "-t", "-s", "1200", "-o", str(qa_dir), str(docx_path)],
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=QLMANAGE_TIMEOUT_SECONDS,
                )
                if ql_res.returncode == 0:
                    ql_pngs = sorted(
                        p for p in qa_dir.glob("*.png") if not p.name.startswith("page-")
                    )
                    if ql_pngs:
                        result["quicklook_png"] = str(ql_pngs[0])
                else:
                    warnings.append(f"qlmanage 実行に失敗しました: {(ql_res.stderr or ql_res.stdout).strip()}")
            except subprocess.TimeoutExpired:
                warnings.append(f"qlmanage がタイムアウトしました ({QLMANAGE_TIMEOUT_SECONDS}s)。")
        warnings.append(
            "macOS の LibreOffice PDF は『游ゴシック』非対応のため日本語が白抜けする場合があります。"
            "1ページ目視覚確認は QuickLook PNG、ページ数・全テキスト検証は pdftotext を優先してください。"
        )

    result["warnings"] = warnings
    return result


def compile_to_docx(md_path: Path, request_data: dict, output_dir: Path) -> Path:
    """Patient-information の convert_to_office.py を利用して Word(.docx) を生成"""
    if not CONVERT_SCRIPT.is_file():
        raise FileNotFoundError(f"convert_to_office.py が見つかりません: {CONVERT_SCRIPT}")

    output_filename = build_output_filename(request_data)

    # 作業用一時ディレクトリ
    temp_dir = output_dir / "temp"
    temp_dir.mkdir(parents=True, exist_ok=True)
    temp_md = temp_dir / md_path.name
    shutil.copy2(md_path, temp_md)

    # convert_to_office.py の実行 (Mac/Windows両対応)
    # まず python-docx が利用可能なPython環境を探索
    python_bin = sys.executable
    if not has_python_docx():
        # scratch/python/.venv があればフォールバック（サンドボックス外のシンボリックリンクによるPermissionError等を捕捉）
        venv_py = WORKSPACE_ROOT / "scratch" / "python" / ".venv" / "bin" / "python"
        if venv_py.is_file():
            try:
                venv_check = subprocess.run([str(venv_py), "-c", "import docx"], capture_output=True)
                if venv_check.returncode == 0:
                    python_bin = str(venv_py)
            except OSError:
                pass
        if python_bin == sys.executable:
            shutil.rmtree(temp_dir, ignore_errors=True)
            raise RuntimeError(
                "現在のPython環境に 'python-docx' がインストールされていません。\n"
                "Word(.docx)の生成には 'pip install python-docx' が必要です。"
            )

    cmd = [python_bin, str(CONVERT_SCRIPT), str(temp_md)]
    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=_isolated_office_env(temp_dir),
            timeout=COMPILE_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired as exc:
        shutil.rmtree(temp_dir, ignore_errors=True)
        raise RuntimeError(
            f"convert_to_office.py がタイムアウトしました ({COMPILE_TIMEOUT_SECONDS}秒)。"
        ) from exc

    if result.returncode != 0:
        shutil.rmtree(temp_dir, ignore_errors=True)
        raise RuntimeError(f"convert_to_office.py の実行に失敗しました:\n{result.stderr}\n{result.stdout}")

    # 生成された docx を探す (Patient-information/docx/ 配下に出力される)
    generated_docx = PATIENT_INFO_DIR / "docx" / f"{temp_md.stem}.docx"
    final_docx = output_dir / output_filename

    if not generated_docx.is_file():
        # もし同名で出力されている場合
        alt_docx = temp_md.with_suffix(".docx")
        if alt_docx.is_file():
            generated_docx = alt_docx
        else:
            raise FileNotFoundError(f"生成されたdocxが見つかりません: {generated_docx}")

    output_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(generated_docx, final_docx)
    if generated_docx.resolve() != final_docx.resolve() and generated_docx.is_file():
        generated_docx.unlink()
    shutil.rmtree(temp_dir, ignore_errors=True)
    return final_docx


def main():
    parser = argparse.ArgumentParser(description="他施設向け手術説明書 ローカル生成パイプライン")
    parser.add_argument("--process", type=Path, help="リクエストJSONファイルから起草・検品・Word生成を一括実行")
    parser.add_argument("--json", type=str, help="リクエストJSON文字列を直接渡して一括実行")
    parser.add_argument("--prepare", type=Path, help="リクエストJSONから初期ドラフトMarkdownを生成")
    parser.add_argument("--compile", type=Path, help="MarkdownからWord(.docx)を生成")
    parser.add_argument("--request", type=Path, help="リクエストJSONファイルパス（--compile時に併用）")
    parser.add_argument("--output-dir", type=Path, default=BASE_DIR / "output", help="出力ディレクトリ")
    parser.add_argument("--qa-preview", action="store_true", help="組版後にVisual QA用のPDF/PNG/QuickLookプレビューを生成")
    parser.add_argument("--qa-dir", type=Path, default=None, help="Visual QAプレビューの出力先ディレクトリ")
    parser.add_argument("--self-test", action="store_true", help="パイプラインの自己診断テストを実行")

    args = parser.parse_args()

    if args.self_test:
        sample_json = BASE_DIR / "config" / "sample_request.json"
        if not sample_json.is_file():
            print(f"ERROR: {sample_json} がありません。")
            sys.exit(1)
        req = load_request(sample_json)
        test_draft = args.output_dir / "test_draft.md"
        generate_draft_markdown(req, test_draft)
        errs = validate_markdown_strict(test_draft)
        if errs:
            print(f"Validation FAILED: {errs}")
            sys.exit(1)
        docx_path = compile_to_docx(test_draft, req, args.output_dir)
        post_errs = validate_docx_post_compile(docx_path, test_draft)
        if post_errs:
            print(f"Post-compile validation FAILED: {post_errs}")
            sys.exit(1)
        print(f"SUCCESS: Self-test passed. Generated & verified: {docx_path}")
        sys.exit(0)

    # 一気通貫処理 (--process または --json)
    target_req = None
    if args.json:
        target_req = json.loads(args.json)
    elif args.process:
        target_req = load_request(args.process)

    if target_req:
        req_id = target_req.get("requestId", "REQ-NEW")
        args.output_dir.mkdir(parents=True, exist_ok=True)
        draft_path = args.output_dir / f"{req_id}_draft.md"
        generate_draft_markdown(target_req, draft_path)
        print(f"✔ 1. ドラフトMarkdownを起草しました: {draft_path}")

        errs = validate_markdown_strict(draft_path)
        if errs:
            print("❌ バリデーションに失敗しました:")
            for e in errs:
                print(f"  - {e}")
            sys.exit(1)
        print("✔ 2. 厳格バリデーション（禁止表現・署名欄・手書き欄）: 全項目クリア")

        docx_path = compile_to_docx(draft_path, target_req, args.output_dir)
        print(f"✔ 3. A4組版済みWord(.docx)を生成しました: {docx_path}")

        post_errs = validate_docx_post_compile(docx_path, draft_path)
        if post_errs:
            print("❌ 組版後Word機械的チェックに失敗しました:")
            for pe in post_errs:
                print(f"  - {pe}")
            sys.exit(1)
        print("✔ 4. 組版後Word機械的チェック（見出し整合性・欠落・文字化け検査）: 全項目完全合格！")
        if args.qa_preview:
            qa_out = args.qa_dir or (args.output_dir / f"{req_id}_qa")
            qa_res = generate_qa_previews(docx_path, qa_out)
            print(f"✔ 5. Visual QAプレビュー出力: {qa_out} (pages={qa_res['page_count']}, text_chars={qa_res['extracted_text_chars']}, quicklook={qa_res['quicklook_png']})")
            for w in qa_res["warnings"]:
                print(f"  NOTE: {w}")
        return

    if args.prepare:
        req = load_request(args.prepare)
        req_id = req.get("requestId", "REQ-NEW")
        draft_path = args.output_dir / f"{req_id}_draft.md"
        generate_draft_markdown(req, draft_path)
        print(f"ドラフトMarkdownを生成しました: {draft_path}")
        return

    if args.compile:
        if not args.request:
            print("ERROR: --compile には --request <request.json> が必要です。")
            sys.exit(1)
        req = load_request(args.request)
        errs = validate_markdown_strict(args.compile)
        if errs:
            print(f"ERROR: バリデーションに失敗しました:")
            for e in errs:
                print(f"  - {e}")
            sys.exit(1)
        docx_path = compile_to_docx(args.compile, req, args.output_dir)
        print(f"Word(.docx)の生成に成功しました: {docx_path}")

        post_errs = validate_docx_post_compile(docx_path, args.compile)
        if post_errs:
            print("❌ 組版後Word機械的チェックに失敗しました:")
            for pe in post_errs:
                print(f"  - {pe}")
            sys.exit(1)
        print("✔ 組版後Word機械的チェック（見出し整合性・欠落・文字化け検査）: 全項目完全合格！")
        if args.qa_preview:
            qa_out = args.qa_dir or (args.output_dir / f"{req.get('requestId', 'REQ')}_qa")
            qa_res = generate_qa_previews(docx_path, qa_out)
            print(f"✔ Visual QAプレビュー出力: {qa_out} (pages={qa_res['page_count']}, text_chars={qa_res['extracted_text_chars']}, quicklook={qa_res['quicklook_png']})")
            for w in qa_res["warnings"]:
                print(f"  NOTE: {w}")
        return

    parser.print_help()


if __name__ == "__main__":
    main()
