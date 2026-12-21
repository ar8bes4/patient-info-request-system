#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
他施設展開 手術説明書 ローカルエージェント連携パイプライン
リクエストJSONからMarkdown草案を生成・検証し、Patient-informationの組版エンジンでWord(.docx)を出力する。
"""

from __future__ import annotations
import argparse
import html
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
CHROME_PDF_TIMEOUT_SECONDS = 30
DRAFT_BANNER_MARKERS = ("要医師確認ドラフト", "AI支援により起草された試作版", "AI支援試作版")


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


def build_clean_pdf_filename(request_data: dict) -> str:
    """リクエストJSONから確認後・印刷用クリーンPDFファイル名を決定する。"""
    docx_name = build_output_filename(request_data)
    stem = docx_name[:-5] if docx_name.lower().endswith(".docx") else Path(docx_name).stem
    return f"{stem}_確認後印刷用.pdf"


def parse_markdown_for_print(md_path: Path) -> tuple[list[tuple[str, object]], dict[str, str]]:
    """患者説明Markdownを印刷用HTMLレンダリング向けに構造解析する。"""
    content = md_path.read_text(encoding="utf-8")
    front_matter_pattern = re.compile(r"^---\s*\n(.*?)\n---\s*\n", re.DOTALL)
    match = front_matter_pattern.match(content)
    metadata: dict[str, str] = {}
    if match:
        body = content[match.end():]
        for line in match.group(1).splitlines():
            line_str = line.strip()
            if line_str and not line_str.startswith("#") and ":" in line_str:
                k, v = line_str.split(":", 1)
                metadata[k.strip()] = v.strip().strip("\"'")
    else:
        body = content

    image_pattern = re.compile(r"^!\[([^\]]*)\]\(([^)]+)\)$")
    lines = body.split("\n")
    parsed: list[tuple[str, object]] = []
    idx = 0

    while idx < len(lines):
        raw_line = lines[idx]
        stripped = raw_line.strip()
        idx += 1

        if not stripped:
            continue
        if stripped.startswith("{{") and stripped.endswith("}}"):
            continue
        if stripped in ("---", "***", "___"):
            parsed.append(("hr", ""))
            continue

        image_match = image_pattern.match(stripped)
        if image_match:
            alt_text, relative_path = image_match.groups()
            image_path = str((md_path.parent / relative_path).resolve())
            parsed.append(("image", (alt_text, image_path)))
            continue

        if stripped.startswith("# "):
            parsed.append(("h1", stripped[2:]))
        elif stripped.startswith("## "):
            parsed.append(("h2", stripped[3:]))
        elif stripped.startswith("### "):
            parsed.append(("h3", stripped[4:]))
        elif stripped.startswith("> [!"):
            tag_match = re.match(r"^>\s*\[!(.*?)\]\s*(.*)", stripped)
            tag = tag_match.group(1).upper() if tag_match else "NOTE"
            first_text = tag_match.group(2).strip() if tag_match and tag_match.group(2) else ""
            callout_lines = [first_text] if first_text else []
            while idx < len(lines):
                next_stripped = lines[idx].strip()
                if next_stripped.startswith(">"):
                    content_line = re.sub(r"^>\s?", "", next_stripped)
                    if content_line:
                        callout_lines.append(content_line)
                    idx += 1
                else:
                    break
            parsed.append(("callout", (tag, callout_lines)))
        elif stripped.startswith("> "):
            quote_lines = [stripped[2:]]
            while idx < len(lines):
                next_stripped = lines[idx].strip()
                if next_stripped.startswith("> ") and not next_stripped.startswith("> [!"):
                    quote_lines.append(next_stripped[2:])
                    idx += 1
                else:
                    break
            parsed.append(("quote", " ".join(quote_lines)))
        elif re.match(r"^\s*[\*\-]\s+", raw_line):
            indent_spaces = len(raw_line) - len(raw_line.lstrip())
            level = indent_spaces // 2
            bullet_text = re.sub(r"^\s*[\*\-]\s+", "", raw_line)
            parsed.append(("bullet", (level, bullet_text)))
        elif re.match(r"^\s*\d+\.\s+", raw_line):
            indent_spaces = len(raw_line) - len(raw_line.lstrip())
            level = indent_spaces // 2
            num_match = re.match(r"^\s*(\d+)\.\s+(.*)", raw_line)
            if num_match:
                parsed.append(("num_list", (level, num_match.group(1), num_match.group(2))))
            else:
                parsed.append(("paragraph", stripped))
        elif stripped.startswith("|") and stripped.endswith("|"):
            table_lines = [stripped]
            while idx < len(lines):
                next_stripped = lines[idx].strip()
                if next_stripped.startswith("|") and next_stripped.endswith("|"):
                    table_lines.append(next_stripped)
                    idx += 1
                else:
                    break
            rows = []
            for t_line in table_lines:
                cells = [c.strip() for c in t_line.split("|")[1:-1]]
                if all(c.replace("-", "").replace(":", "").strip() == "" for c in cells if c):
                    continue
                rows.append(cells)
            if rows:
                parsed.append(("table", rows))
        else:
            parsed.append(("paragraph", stripped))

    return parsed, metadata


def _is_draft_banner_callout(tag: str, lines: list[str]) -> bool:
    """【要医師確認ドラフト】バナーのコールアウトかどうかを判定する。"""
    if tag.upper() != "IMPORTANT":
        return False
    joined = "\n".join(lines)
    return any(marker in joined for marker in DRAFT_BANNER_MARKERS)


def _format_inline_html(text: str) -> str:
    """**太字** と <br> を安全にHTML変換する（その他はエスケープ）。"""
    chunks = re.split(r"(<br\s*/?>)", text, flags=re.I)
    out: list[str] = []
    for chunk in chunks:
        if re.fullmatch(r"<br\s*/?>", chunk, flags=re.I):
            out.append("<br>")
            continue
        parts = re.split(r"(\*\*.*?\*\*)", chunk)
        for part in parts:
            if not part:
                continue
            if part.startswith("**") and part.endswith("**") and len(part) >= 4:
                out.append(f"<strong>{html.escape(part[2:-2])}</strong>")
            else:
                out.append(html.escape(part))
    return "".join(out)


def render_print_html(md_path: Path, strip_draft_banner: bool = True) -> str:
    """Markdown正本からA4印刷最適化済みのHTMLを組み立てる。"""
    parsed, metadata = parse_markdown_for_print(md_path)
    font_size_val = str(metadata.get("font_size", "")).lower()
    target_audience = str(metadata.get("target_audience", "")).lower()

    if font_size_val in ("16", "16pt", "16.0", "huge"):
        body_pt = 16.0
        is_large = True
    elif font_size_val in ("14", "14pt", "14.0", "xlarge") or "高齢者" in target_audience or "大きな文字" in target_audience or font_size_val == "large":
        body_pt = 14.0
        is_large = True
    elif font_size_val in ("12", "12pt", "12.0", "medium_large"):
        body_pt = 12.0
        is_large = True
    else:
        body_pt = 10.5
        is_large = False

    page_margin = "14mm 15mm 14mm 15mm" if is_large else "17mm 18mm 17mm 18mm"
    h1_pt = 18.0
    h2_pt = 15.5 if is_large else 13.0
    h3_pt = 14.5 if is_large else 11.2
    line_height = 1.48 if is_large else 1.50

    callout_styles = {
        "IMPORTANT": ("#FEF2F2", "#DC2626", "【重要】"),
        "CAUTION": ("#FEF2F2", "#DC2626", "【緊急・警告】"),
        "WARNING": ("#FFFBEB", "#D97706", "【注意】"),
        "TIP": ("#F0FDF4", "#16A34A", "【ポイント】"),
        "NOTE": ("#F0FDFA", "#0F766E", "【まとめ】"),
    }

    body_html: list[str] = []
    idx = 0
    while idx < len(parsed):
        item_type, content = parsed[idx]
        if item_type == "bullet":
            items: list[tuple[int, str]] = []
            while idx < len(parsed) and parsed[idx][0] == "bullet":
                items.append(parsed[idx][1])  # type: ignore[arg-type]
                idx += 1
            body_html.append('<ul class="doc-list">')
            for lvl, txt in items:
                ml = f' style="margin-left:{lvl * 14}px"' if lvl > 0 else ""
                body_html.append(f"<li{ml}>{_format_inline_html(txt)}</li>")
            body_html.append("</ul>")
            continue

        if item_type == "num_list":
            items_num: list[tuple[int, str, str]] = []
            while idx < len(parsed) and parsed[idx][0] == "num_list":
                items_num.append(parsed[idx][1])  # type: ignore[arg-type]
                idx += 1
            body_html.append('<div class="num-list">')
            for lvl, prefix, txt in items_num:
                ml = f' style="padding-left:{16 + lvl * 14}px"' if lvl > 0 else ""
                body_html.append(
                    f'<div class="num-item"{ml}><span class="num-prefix">{html.escape(prefix)}.</span>'
                    f'<span class="num-text">{_format_inline_html(txt)}</span></div>'
                )
            body_html.append("</div>")
            continue

        idx += 1
        if item_type == "h1":
            body_html.append(f"<h1>{_format_inline_html(str(content))}</h1>")
        elif item_type == "h2":
            body_html.append(f"<h2>{_format_inline_html(str(content))}</h2>")
        elif item_type == "h3":
            body_html.append(f"<h3>{_format_inline_html(str(content))}</h3>")
        elif item_type == "hr":
            body_html.append('<hr class="section-rule">')
        elif item_type == "quote":
            body_html.append(f"<blockquote>{_format_inline_html(str(content))}</blockquote>")
        elif item_type == "callout":
            tag, c_lines = content  # type: ignore[misc]
            if strip_draft_banner and _is_draft_banner_callout(tag, c_lines):
                continue
            bg, border, label = callout_styles.get(tag, callout_styles["NOTE"])
            parts_callout: list[str] = [
                f'<div class="callout" style="background:{bg};border-left-color:{border};">'
            ]
            bullet_buf: list[str] = []

            def _flush_bullets() -> None:
                if bullet_buf:
                    parts_callout.append('<ul class="callout-list">' + "".join(bullet_buf) + "</ul>")
                    bullet_buf.clear()

            for line_idx, c_line in enumerate(c_lines):
                if line_idx == 0:
                    clean_first = re.sub(r"^(?:#{1,6}\s+|[\*\-]\s+)", "", c_line).strip()
                    parts_callout.append(
                        f'<p class="callout-title"><span class="callout-tag" style="color:{border};">'
                        f"{html.escape(label)}</span> {_format_inline_html(clean_first)}</p>"
                    )
                else:
                    b_match = re.match(r"^\s*[\*\-]\s+(.*)", c_line)
                    if b_match:
                        bullet_buf.append(f"<li>{_format_inline_html(b_match.group(1))}</li>")
                    else:
                        _flush_bullets()
                        parts_callout.append(f"<p>{_format_inline_html(c_line)}</p>")
            _flush_bullets()
            parts_callout.append("</div>")
            body_html.append("".join(parts_callout))
        elif item_type == "image":
            alt_text, image_path = content  # type: ignore[misc]
            img_file = Path(image_path)
            if img_file.is_file():
                cap = f'<figcaption>{html.escape(alt_text)}</figcaption>' if alt_text else ""
                body_html.append(
                    f'<figure class="figure"><img src="{html.escape(img_file.as_uri())}" alt="{html.escape(alt_text)}">{cap}</figure>'
                )
            else:
                body_html.append(f'<p class="missing-image">【図版未検出】{html.escape(alt_text)}</p>')
        elif item_type == "table":
            rows_data: list[list[str]] = content  # type: ignore[assignment]
            if not rows_data:
                continue
            col_count = max(len(r) for r in rows_data)
            tbl_parts = ['<table class="doc-table">']
            for r_idx, row in enumerate(rows_data):
                if r_idx == 0:
                    tbl_parts.append("<thead><tr>")
                    for c_idx in range(col_count):
                        cell_txt = row[c_idx] if c_idx < len(row) else ""
                        align = ' class="col-center"' if (col_count == 4 and c_idx in (0, 2)) else ""
                        tbl_parts.append(f"<th{align}>{_format_inline_html(cell_txt)}</th>")
                    tbl_parts.append("</tr></thead><tbody>")
                else:
                    tbl_parts.append("<tr>")
                    for c_idx in range(col_count):
                        cell_txt = row[c_idx] if c_idx < len(row) else ""
                        if col_count == 2 and c_idx == 0:
                            cls = ' class="col-day"'
                        elif col_count == 4 and c_idx in (0, 2):
                            cls = ' class="col-center"'
                        else:
                            cls = ""
                        tbl_parts.append(f"<td{cls}>{_format_inline_html(cell_txt)}</td>")
                    tbl_parts.append("</tr>")
            tbl_parts.append("</tbody></table>")
            body_html.append("".join(tbl_parts))
        elif item_type == "paragraph":
            txt = str(content)
            if re.search(r"\*\*(?:手術日|実施予定日)\*\*：", txt):
                body_html.append(f'<p class="meta-line">{_format_inline_html(txt)}</p>')
            else:
                body_html.append(f"<p>{_format_inline_html(txt)}</p>")

    doc_title = html.escape(metadata.get("title", md_path.stem))
    return f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>{doc_title}</title>
<style>
  @page {{
    size: A4 portrait;
    margin: {page_margin};
  }}
  * {{
    box-sizing: border-box;
  }}
  body {{
    font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "YuGothic", "BIZ UDGothic", "Yu Gothic", "Meiryo", sans-serif;
    font-size: {body_pt}pt;
    line-height: {line_height};
    color: #1F2933;
    margin: 0;
    padding: 0;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}
  h1 {{
    font-size: {h1_pt}pt;
    color: #0F766E;
    text-align: center;
    margin: 0 0 10pt 0;
    line-height: 1.28;
    font-weight: 700;
    break-after: avoid;
    page-break-after: avoid;
  }}
  h2 {{
    font-size: {h2_pt}pt;
    color: #0F766E;
    margin: 11pt 0 5pt 0;
    line-height: 1.3;
    font-weight: 700;
    break-after: avoid;
    page-break-after: avoid;
  }}
  h3 {{
    font-size: {h3_pt}pt;
    color: #115E59;
    margin: 8pt 0 3pt 0;
    line-height: 1.3;
    font-weight: 700;
    break-after: avoid;
    page-break-after: avoid;
  }}
  p {{
    margin: 0 0 5pt 0;
  }}
  .meta-line {{
    text-align: center;
    margin: 2pt 0 10pt 0;
    padding: 5pt 8pt;
    background: #F8FAFC;
    border: 1px solid #CBD5E1;
    border-radius: 4px;
  }}
  .section-rule {{
    border: none;
    border-top: 1px solid #CBD5E1;
    margin: 7pt 0;
  }}
  .doc-list {{
    margin: 2pt 0 5pt 0;
    padding-left: 16pt;
  }}
  .doc-list li {{
    margin: 0 0 3.5pt 0;
  }}
  .num-list {{
    margin: 2pt 0 5pt 0;
  }}
  .num-item {{
    display: flex;
    align-items: flex-start;
    padding-left: 10pt;
    margin: 0 0 3.5pt 0;
  }}
  .num-prefix {{
    color: #0F766E;
    font-weight: 700;
    min-width: 16pt;
    flex-shrink: 0;
  }}
  .num-text {{
    flex: 1;
  }}
  .callout {{
    border-left: 4px solid #0F766E;
    padding: 7pt 10pt;
    margin: 6pt 0;
    border-radius: 0 4px 4px 0;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .callout-title {{
    margin: 0 0 3pt 0;
    font-weight: 700;
  }}
  .callout p:last-child {{
    margin-bottom: 0;
  }}
  .callout-list {{
    margin: 2pt 0 0 0;
    padding-left: 15pt;
  }}
  .callout-list li {{
    margin: 0 0 2pt 0;
  }}
  .doc-table {{
    width: 100%;
    border-collapse: collapse;
    margin: 6pt 0 8pt 0;
    font-size: 9.5pt;
    border-top: 1.5px solid #CBD5E1;
    border-bottom: 1.5px solid #CBD5E1;
  }}
  .doc-table thead {{
    display: table-header-group;
  }}
  .doc-table tr {{
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .doc-table th {{
    background: #0F766E;
    color: #FFFFFF;
    font-weight: 700;
    padding: 5pt 8pt;
    text-align: left;
    border-bottom: 1px solid #CBD5E1;
  }}
  .doc-table td {{
    padding: 5pt 8pt;
    border-bottom: 1px solid #E2E8F0;
    vertical-align: top;
  }}
  .doc-table tbody tr:nth-child(odd) {{
    background: #F8FAFC;
  }}
  .doc-table .col-day {{
    width: 24%;
    font-weight: 700;
    white-space: nowrap;
  }}
  .doc-table .col-center {{
    text-align: center;
  }}
  .figure {{
    text-align: center;
    margin: 8pt 0;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .figure img {{
    max-width: 92%;
    height: auto;
  }}
  .figure figcaption {{
    color: #475569;
    font-size: 9pt;
    margin-top: 3pt;
  }}
  blockquote {{
    margin: 4pt 0 6pt 16pt;
    color: #475569;
  }}
</style>
</head>
<body>
{"".join(body_html)}
</body>
</html>
"""


def _find_headless_browser() -> str | None:
    """日本語フォントを忠実にPDF埋め込みできるヘッドレスブラウザを検出する。"""
    candidates: list[str] = []
    if sys.platform == "darwin":
        candidates.extend([
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ])
    elif sys.platform == "win32":
        program_files = [
            os.environ.get("PROGRAMFILES", r"C:\Program Files"),
            os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
            os.environ.get("LOCALAPPDATA", ""),
        ]
        for base in program_files:
            if base:
                candidates.extend([
                    str(Path(base) / "Google" / "Chrome" / "Application" / "chrome.exe"),
                    str(Path(base) / "Microsoft" / "Edge" / "Application" / "msedge.exe"),
                ])
    for candidate in candidates:
        if Path(candidate).is_file():
            return candidate
    for cmd_name in ("google-chrome", "chromium", "chromium-browser", "msedge", "chrome"):
        found = shutil.which(cmd_name)
        if found:
            return found
    return None


def compile_clean_print_pdf(
    md_path: Path,
    request_data: dict,
    output_dir: Path,
    strip_draft_banner: bool = True,
    timeout_seconds: int = CHROME_PDF_TIMEOUT_SECONDS,
) -> Path:
    """Markdown正本から確認後・印刷用クリーンPDF（ドラフト枠除去・日本語フォント埋め込み）を生成する。"""
    browser_cmd = _find_headless_browser()
    if not browser_cmd:
        raise RuntimeError(
            "ヘッドレスブラウザ（Google Chrome / Microsoft Edge / Chromium）が見つからないため、"
            "印刷用クリーンPDFを生成できません。"
        )

    pdf_dir = output_dir / "print_pdf"
    pdf_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = (pdf_dir / build_clean_pdf_filename(request_data)).resolve()
    html_text = render_print_html(md_path, strip_draft_banner=strip_draft_banner)

    with tempfile.TemporaryDirectory(prefix="chrome_pdf_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        html_path = tmp_path / "print.html"
        html_path.write_text(html_text, encoding="utf-8")
        chrome_prof = tmp_path / "chrome_prof"
        chrome_prof.mkdir(parents=True, exist_ok=True)

        cmd = [
            browser_cmd,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            f"--user-data-dir={chrome_prof}",
            "--no-pdf-header-footer",
            f"--print-to-pdf={pdf_path}",
            html_path.resolve().as_uri(),
        ]
        try:
            res = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout_seconds,
            )
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(
                f"印刷用クリーンPDF生成がタイムアウトしました ({timeout_seconds}秒)。"
            ) from exc

        if not pdf_path.is_file() or pdf_path.stat().st_size == 0:
            detail = (res.stderr or res.stdout or "").strip()
            raise RuntimeError(f"印刷用クリーンPDFの生成に失敗しました (code={res.returncode}): {detail}")

    return pdf_path


def validate_pdf_post_compile(
    pdf_path: Path,
    source_md_path: Path | None = None,
    expect_no_draft_banner: bool = True,
) -> list[str]:
    """印刷用PDFの組版後機械的検査（サイズ・日本語テキスト・見出し整合・フォント埋め込み・ドラフト枠不在）。"""
    if not pdf_path.is_file():
        return [f"生成されたPDFファイルが存在しません: {pdf_path}"]
    if pdf_path.stat().st_size < 1000:
        return [f"PDFファイルサイズが小さすぎます（{pdf_path.stat().st_size} bytes）。"]

    errors: list[str] = []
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
            if txt_res.returncode != 0:
                errors.append(f"pdftotext によるPDFテキスト検証に失敗しました: {txt_res.stderr.strip()}")
            else:
                extracted = txt_res.stdout
                if len(extracted.strip()) < 200:
                    errors.append(f"PDFの抽出テキスト量が少なすぎます（{len(extracted.strip())}文字）。")
                if "\ufffd" in extracted:
                    errors.append("PDFテキスト内に文字化け（\\ufffd）が検出されました。")
                if expect_no_draft_banner:
                    for marker in DRAFT_BANNER_MARKERS:
                        if marker in extracted:
                            errors.append(f"印刷用クリーンPDFにドラフト枠文言（{marker}）が残存しています。")
                if source_md_path and source_md_path.is_file():
                    md_text = source_md_path.read_text(encoding="utf-8")
                    for h in re.findall(r"^##\s+(.+)$", md_text, re.MULTILINE):
                        clean_h = re.sub(r"[\*\_\#\(\)]", "", h).strip()
                        core_kw = clean_h.split()[0] if clean_h else ""
                        if core_kw and core_kw not in extracted:
                            errors.append(f"PDF内に見出し「{clean_h}」が見つかりません。")
        except subprocess.TimeoutExpired:
            errors.append("pdftotext 検証がタイムアウトしました。")

    pdffonts_cmd = shutil.which("pdffonts")
    if pdffonts_cmd:
        try:
            fnt_res = subprocess.run(
                [pdffonts_cmd, str(pdf_path)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=15,
            )
            if fnt_res.returncode == 0:
                font_lines = fnt_res.stdout.splitlines()[2:]
                embedded = [line for line in font_lines if re.search(r"\byes\b", line)]
                if not embedded:
                    errors.append("PDFに埋め込みフォントが検出されませんでした（文字化け・白抜けのリスク）。")
        except subprocess.TimeoutExpired:
            errors.append("pdffonts 検証がタイムアウトしました。")

    return errors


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
    parser.add_argument("--no-clean-pdf", action="store_true", help="確認後・印刷用クリーンPDFの自動生成をスキップ")
    parser.add_argument("--build-clean-pdf", type=Path, help="既存Markdownから印刷用クリーンPDF（print_pdf/）を単独生成・検証")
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
        if not args.no_clean_pdf:
            try:
                pdf_path = compile_clean_print_pdf(draft_path, target_req, args.output_dir)
                pdf_errs = validate_pdf_post_compile(pdf_path, draft_path)
                if pdf_errs:
                    print("❌ 印刷用クリーンPDFチェックに失敗しました:")
                    for pe in pdf_errs:
                        print(f"  - {pe}")
                    sys.exit(1)
                print(f"✔ 5. 確認後・印刷用クリーンPDF（ドラフト枠なし）生成＆検証: {pdf_path}")
            except RuntimeError as exc:
                if "ヘッドレスブラウザ" in str(exc):
                    print(f"NOTE: {exc}")
                else:
                    raise
        if args.qa_preview:
            qa_out = args.qa_dir or (args.output_dir / f"{req_id}_qa")
            qa_res = generate_qa_previews(docx_path, qa_out)
            print(f"✔ Visual QAプレビュー出力: {qa_out} (pages={qa_res['page_count']}, text_chars={qa_res['extracted_text_chars']}, quicklook={qa_res['quicklook_png']})")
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
        if not args.no_clean_pdf:
            try:
                pdf_path = compile_clean_print_pdf(args.compile, req, args.output_dir)
                pdf_errs = validate_pdf_post_compile(pdf_path, args.compile)
                if pdf_errs:
                    print("❌ 印刷用クリーンPDFチェックに失敗しました:")
                    for pe in pdf_errs:
                        print(f"  - {pe}")
                    sys.exit(1)
                print(f"✔ 確認後・印刷用クリーンPDF（ドラフト枠なし）生成＆検証: {pdf_path}")
            except RuntimeError as exc:
                if "ヘッドレスブラウザ" in str(exc):
                    print(f"NOTE: {exc}")
                else:
                    raise
        if args.qa_preview:
            qa_out = args.qa_dir or (args.output_dir / f"{req.get('requestId', 'REQ')}_qa")
            qa_res = generate_qa_previews(docx_path, qa_out)
            print(f"✔ Visual QAプレビュー出力: {qa_out} (pages={qa_res['page_count']}, text_chars={qa_res['extracted_text_chars']}, quicklook={qa_res['quicklook_png']})")
            for w in qa_res["warnings"]:
                print(f"  NOTE: {w}")
        return

    if args.build_clean_pdf:
        if not args.request:
            print("ERROR: --build-clean-pdf には --request <request.json> が必要です。")
            sys.exit(1)
        req = load_request(args.request)
        errs = validate_markdown_strict(args.build_clean_pdf)
        if errs:
            print("ERROR: バリデーションに失敗しました:")
            for e in errs:
                print(f"  - {e}")
            sys.exit(1)
        pdf_path = compile_clean_print_pdf(args.build_clean_pdf, req, args.output_dir)
        pdf_errs = validate_pdf_post_compile(pdf_path, args.build_clean_pdf)
        if pdf_errs:
            print("❌ 印刷用クリーンPDFチェックに失敗しました:")
            for pe in pdf_errs:
                print(f"  - {pe}")
            sys.exit(1)
        print(f"✔ 確認後・印刷用クリーンPDF（ドラフト枠なし）生成＆検証: {pdf_path}")
        return

    parser.print_help()


if __name__ == "__main__":
    main()
