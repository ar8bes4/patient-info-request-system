#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ローカルPythonパイプラインの統合テスト
"""

import builtins
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

BASE_DIR = Path(__file__).resolve().parent.parent
PIPELINE_SCRIPT = BASE_DIR / "local_agent" / "process_request.py"
SAMPLE_JSON = BASE_DIR / "config" / "sample_request.json"

sys.path.insert(0, str(BASE_DIR / "local_agent"))
import process_request


def test_pipeline():
    print("\033[36m=== 1. ドラフトMarkdown自動起草テスト (--prepare) ===\033[0m")
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        draft_md = tmp_path / "test_draft.md"
        req = process_request.load_request(SAMPLE_JSON)
        
        process_request.generate_draft_markdown(req, draft_md)
        assert draft_md.is_file(), "ドラフトMarkdownが生成されていません"
        
        content = draft_md.read_text(encoding="utf-8")
        assert "好酸球性副鼻腔炎" in content, "術式名が含まれている必要があります"
        assert "**手術日**：" in content, "必須の手書き手術日欄が含まれている必要があります"
        assert "県立総合病院" in content, "施設名が含まれている必要があります"
        assert "要医師確認ドラフト" in content, "Human Check注意喚起バナーが含まれている必要があります"
        print("  ✔ リクエストJSONからのドラフトMarkdown起草: PASS")

    print("\n\033[36m=== 2. 厳格バリデーション（禁止表現・署名欄遮断）テスト ===\033[0m")
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        
        # 2-1: 正常ドラフトのバリデーション通過確認（手術）
        clean_md = tmp_path / "clean.md"
        process_request.generate_draft_markdown(req, clean_md)
        clean_errors = process_request.validate_markdown_strict(clean_md)
        assert len(clean_errors) == 0, f"正常ドラフトでバリデーションエラーが発生しました: {clean_errors}"
        print("  ✔ 正常ドラフト（手術）のバリデーション通過: PASS")

        # 2-1b: 自由記述バリエーション（ユーザー提示3例）のバリデーション通過確認
        free_text_examples = [
            ("局所麻酔で鼓膜再生療法", True),
            ("全身麻酔で扁桃摘出術[入院期間６泊７日]", True),
            ("末梢性顔面神経麻痺の病状説明書", False)
        ]
        for ex_title, is_surg in free_text_examples:
            ex_req = dict(req)
            ex_req["procedureName"] = ex_title
            ex_md = tmp_path / f"test_{abs(hash(ex_title))}.md"
            process_request.generate_draft_markdown(ex_req, ex_md)
            ex_errors = process_request.validate_markdown_strict(ex_md)
            assert len(ex_errors) == 0, f"{ex_title} でエラー: {ex_errors}"
            matched = process_request.find_matching_source(ex_title)
            print(f"  ✔ 自由記述「{ex_title}」: バリデーションPASS (原本参照: {matched.name if matched else '新規起草'})")

        # 2-2: 主観的安心表現混入の遮断確認
        bad_md1 = tmp_path / "bad_reassurance.md"
        bad_content1 = clean_md.read_text(encoding="utf-8") + "\n絶対に治る手術ですので安心してください。心配ありません。\n"
        bad_md1.write_text(bad_content1, encoding="utf-8")
        errors1 = process_request.validate_markdown_strict(bad_md1)
        assert any("主観的安心表現" in e for e in errors1), "主観的安心表現が検知される必要があります"
        print("  ✔ 主観的安心表現（安心／心配ありません）の機械的遮断: PASS")

        # 2-3: 署名欄混入の遮断確認
        bad_md2 = tmp_path / "bad_signature.md"
        bad_content2 = clean_md.read_text(encoding="utf-8") + "\n## 説明医師署名\n＿＿＿＿＿＿＿＿＿＿\n"
        bad_md2.write_text(bad_content2, encoding="utf-8")
        errors2 = process_request.validate_markdown_strict(bad_md2)
        assert any("署名欄" in e for e in errors2), "署名欄が検知される必要があります"
        print("  ✔ 説明書マスターへの署名欄混入の機械的遮断: PASS")

        # 2-4: 手書き記入欄欠落の遮断確認
        bad_md3 = tmp_path / "bad_metadata.md"
        bad_content3 = clean_md.read_text(encoding="utf-8").replace("**手術日**：", "手術日：")
        bad_md3.write_text(bad_content3, encoding="utf-8")
        errors3 = process_request.validate_markdown_strict(bad_md3)
        assert any("手書き記入欄" in e for e in errors3), "手書き記入欄欠落が検知される必要があります"
        print("  ✔ 手書き記入欄欠落の機械的遮断: PASS")

        # 2-5: 未置換プレースホルダー混入の遮断確認 (medical-writer準拠)
        bad_md4 = tmp_path / "bad_placeholder.md"
        bad_content4 = clean_md.read_text(encoding="utf-8") + "\n* 合併症：[要入力]\n"
        bad_md4.write_text(bad_content4, encoding="utf-8")
        errors4 = process_request.validate_markdown_strict(bad_md4)
        assert any("未置換プレースホルダー" in e for e in errors4), "未置換プレースホルダーが検知される必要があります"
        print("  ✔ 未置換プレースホルダー（[要入力]等）の機械的遮断: PASS")

        # 2-6: 見出し階層飛びの遮断確認 (medical-writer準拠)
        bad_md5 = tmp_path / "bad_heading.md"
        bad_content5 = clean_md.read_text(encoding="utf-8") + "\n# 大見出し\n### 階層飛び見出し\n"
        bad_md5.write_text(bad_content5, encoding="utf-8")
        errors5 = process_request.validate_markdown_strict(bad_md5)
        assert any("見出し階層" in e for e in errors5), "見出し階層飛びが検知される必要があります"
        print("  ✔ 見出し階層飛びの機械的遮断: PASS")

    print("\n\033[36m=== 3. 組版エンジン連携・組版後Word構造検査テスト ===\033[0m")
    has_docx = process_request.has_python_docx()

    if has_docx:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            cmd = [sys.executable, "-B", str(PIPELINE_SCRIPT), "--self-test", "--output-dir", str(tmp_path)]
            res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
            assert res.returncode == 0, f"Self-test failed: {res.stderr}\n{res.stdout}"
            docx_files = list(tmp_path.glob("*.docx"))
            assert len(docx_files) > 0, "Word(.docx)が生成されていません"
            compiled_docx = docx_files[0]
            draft_md = tmp_path / "test_draft.md"

            # 3-1: 正常な生成Wordに対する validate_docx_post_compile 合格確認
            post_errors = process_request.validate_docx_post_compile(compiled_docx, draft_md)
            assert len(post_errors) == 0, f"正常なWord文書で組版後検査エラーが発生しました: {post_errors}"
            print(f"  ✔ convert_to_office.py 連携による Word(.docx) 生成・組版後検査: PASS ({compiled_docx.name})")

            # 3-2: 異常なWord文書（段落不足・見出し欠落・未展開変数・文字化け）の遮断確認
            import docx
            bad_docx_path = tmp_path / "bad_output.docx"
            bad_doc = docx.Document()
            bad_doc.add_paragraph("短いテスト {unexpanded_var} と文字化け \ufffd")
            bad_doc.save(bad_docx_path)
            bad_post_errors = process_request.validate_docx_post_compile(bad_docx_path, draft_md)
            assert any("段落数が少なすぎます" in e for e in bad_post_errors), "段落不足が検知される必要があります"
            assert any("見出し項目" in e for e in bad_post_errors), "見出し欠落が検知される必要があります"
            assert any("未展開のテンプレート変数" in e for e in bad_post_errors), "未展開変数が検知される必要があります"
            assert any("文字化け" in e for e in bad_post_errors), "文字化けが検知される必要があります"
            print("  ✔ 異常Word文書（段落不足・見出し欠落・未展開変数・文字化け）の機械的遮断: PASS")

            # 3-3: python-docx が import できない場合の Fail-Closed 動作検証
            real_import = builtins.__import__

            def fake_import(name, *args, **kwargs):
                if name == "docx" or name.startswith("docx."):
                    raise ImportError("Simulated missing python-docx")
                return real_import(name, *args, **kwargs)

            with mock.patch("builtins.__import__", side_effect=fake_import):
                fail_closed_errors = process_request.validate_docx_post_compile(compiled_docx, draft_md)
                assert len(fail_closed_errors) > 0 and any("Fail-Closed" in e for e in fail_closed_errors), (
                    f"python-docx 不在時は Fail-Closed エラーを返すべきです: {fail_closed_errors}"
                )
            print("  ✔ python-docx 不在時の組版後検査 Fail-Closed 遮断: PASS")
    else:
        # python-docx がない環境でも、親切なエラー通知と Fail-Closed 検査が行われることを検証
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            test_md = tmp_path / "test.md"
            process_request.generate_draft_markdown(req, test_md)
            try:
                process_request.compile_to_docx(test_md, req, tmp_path)
                assert False, "python-docx がない場合はRuntimeErrorが発生すべきです"
            except RuntimeError as ex:
                assert "python-docx" in str(ex)
                print(f"  ✔ python-docx未導入環境での親切なエラーハンドリング: PASS\n    ({str(ex).strip()})")

    print("\n\033[36m=== 4. ファイル名正規化・隔離環境・QAプレビュー回帰テスト ===\033[0m")
    # 4-1: 全角スペース正規化と deliverablePath 優先採用
    fullwidth_req = {
        "requestId": "REQ-20261221-TEST",
        "facility": "磐田市立総合病院",
        "procedureName": "全身麻酔で耳介血腫除去術\u3000入院期間2泊3日",
    }
    expected_name = "REQ-20261221-TEST_磐田市立総合病院_全身麻酔で耳介血腫除去術_入院期間2泊3日.docx"
    assert process_request.build_output_filename(fullwidth_req) == expected_name, (
        f"全角スペースが正規化されていません: {process_request.build_output_filename(fullwidth_req)}"
    )
    explicit_req = dict(fullwidth_req)
    explicit_req["deliverablePath"] = "_deliverables/patient-info-request-system/CUSTOM_FILE_NAME.docx"
    assert process_request.build_output_filename(explicit_req) == "CUSTOM_FILE_NAME.docx"
    print("  ✔ 出力ファイル名（全角スペース正規化 / deliverablePath優先）: PASS")

    # 4-2: LibreOffice隔離環境の構築確認
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        iso_env = process_request._isolated_office_env(tmp_path)
        assert Path(iso_env["HOME"]) == tmp_path / "lo_home"
        assert Path(iso_env["XDG_CACHE_HOME"]) == tmp_path / "lo_home"
        assert (tmp_path / "lo_home").is_dir()
    print("  ✔ LibreOffice環境変数隔離 (_isolated_office_env): PASS")

    # 4-3: generate_qa_previews の隔離オプション・タイムアウト防御テスト
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        dummy_docx = tmp_path / "sample.docx"
        dummy_docx.write_bytes(b"dummy")
        qa_dir = tmp_path / "qa"

        recorded_calls = []

        def fake_run_timeout(cmd, **kwargs):
            recorded_calls.append((cmd, kwargs))
            raise subprocess.TimeoutExpired(cmd=cmd, timeout=kwargs.get("timeout", 1))

        with mock.patch.object(process_request.shutil, "which", side_effect=lambda name: f"/usr/bin/{name}" if name == "soffice" else None):
            with mock.patch.object(process_request.subprocess, "run", side_effect=fake_run_timeout):
                res = process_request.generate_qa_previews(dummy_docx, qa_dir, timeout_seconds=7)

        assert len(recorded_calls) == 1, f"soffice呼び出し回数が想定外です: {len(recorded_calls)}"
        called_cmd, called_kwargs = recorded_calls[0]
        assert any(arg.startswith("-env:UserInstallation=file://") for arg in called_cmd), "UserInstallation隔離が未指定"
        assert called_kwargs.get("timeout") == 7, "timeout引数が伝播していません"
        assert "lo_home" in called_kwargs.get("env", {}).get("HOME", ""), "HOME隔離が未設定"
        assert any("タイムアウト" in w for w in res["warnings"]), "タイムアウト警告が返されていません"
    print("  ✔ generate_qa_previews 隔離実行＆タイムアウト防御: PASS")

    print("\n\033[36m=== 5. 確認後・印刷用クリーンPDF（ドラフト枠除去・日本語埋め込み）テスト ===\033[0m")
    # 5-1: build_clean_pdf_filename の正規化確認
    expected_pdf_name = "REQ-20261221-TEST_磐田市立総合病院_全身麻酔で耳介血腫除去術_入院期間2泊3日_確認後印刷用.pdf"
    assert process_request.build_clean_pdf_filename(fullwidth_req) == expected_pdf_name
    print("  ✔ 印刷用クリーンPDFファイル名生成: PASS")

    # 5-2: render_print_html のドラフト枠限定除去・臨床コールアウト保持・14pt高齢者対応
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        md_for_pdf = tmp_path / "draft_case.md"
        process_request.generate_draft_markdown(req, md_for_pdf)
        md_text = md_for_pdf.read_text(encoding="utf-8")
        # 臨床上重要な IMPORTANT ブロックを1つ追加し、誤って消えないことも検証
        md_text += "\n> [!IMPORTANT]\n> 術後の固定は自己判断で外さないでください。\n"
        md_for_pdf.write_text(md_text, encoding="utf-8")

        clean_html = process_request.render_print_html(md_for_pdf, strip_draft_banner=True)
        assert "要医師確認ドラフト" not in clean_html, "ドラフト枠が除去されていません"
        assert "AI支援により起草された試作版" not in clean_html, "ドラフト枠本文が除去されていません"
        assert "術後の固定は自己判断で外さないでください" in clean_html, "臨床IMPORTANT枠まで誤除去されています"
        assert "すぐに病院へ連絡すべき症状" in clean_html, "WARNINGコールアウトが消えています"
        assert "font-size: 10.5pt;" in clean_html

        elderly_req = dict(req)
        elderly_req["targetAudienceLabel"] = "高齢者（大きな文字・14pt）"
        elderly_md = tmp_path / "elderly_case.md"
        process_request.generate_draft_markdown(elderly_req, elderly_md)
        elderly_html = process_request.render_print_html(elderly_md, strip_draft_banner=True)
        assert "font-size: 14.0pt;" in elderly_html, "高齢者向け14pt指定がPDF HTMLに反映されていません"
        print("  ✔ ドラフト枠限定除去・臨床重要枠保持・高齢者14pt CSS: PASS")

        # 5-3: 実ブラウザでのPDF生成＆検証（未導入環境ではモック検証）
        if process_request._find_headless_browser():
            clean_pdf_out = process_request.compile_clean_print_pdf(md_for_pdf, fullwidth_req, tmp_path / "out")
            assert clean_pdf_out.parent.name == "print_pdf", "print_pdf/ 配下に出力されていません"
            pdf_errs = process_request.validate_pdf_post_compile(clean_pdf_out, md_for_pdf, expect_no_draft_banner=True)
            assert len(pdf_errs) == 0, f"クリーンPDF組版後検査エラー: {pdf_errs}"
            print(f"  ✔ Chrome Headless 日本語クリーンPDF生成＆検査: PASS ({clean_pdf_out.name})")
        else:
            with mock.patch.object(process_request, "_find_headless_browser", return_value="/usr/bin/chrome"):
                with mock.patch.object(
                    process_request.subprocess,
                    "run",
                    side_effect=subprocess.TimeoutExpired(cmd=["chrome"], timeout=5),
                ):
                    try:
                        process_request.compile_clean_print_pdf(md_for_pdf, fullwidth_req, tmp_path / "out", timeout_seconds=5)
                        assert False, "タイムアウト時はRuntimeErrorを送出すべきです"
                    except RuntimeError as ex:
                        assert "タイムアウト" in str(ex)
            print("  ✔ Chrome未導入環境モック・タイムアウト防御: PASS")

    print("\n\033[32m=== すべてのローカルパイプラインテストに合格しました！ ===\033[0m")


class TestLocalPipeline(unittest.TestCase):
    """unittest discover 互換のテストスイート"""

    def test_full_local_pipeline(self):
        test_pipeline()


if __name__ == "__main__":
    test_pipeline()
