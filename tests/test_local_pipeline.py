#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ローカルPythonパイプラインの統合テスト
"""

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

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

        # 2-1b: 正常ドラフト（非手術・薬物療法: デュピクセント導入説明）のバリデーション通過確認
        non_surg_req = dict(req)
        non_surg_req["procedureName"] = "難治性副鼻腔炎に対するデュピクセント導入説明"
        non_surg_req["treatmentProtocol"] = "外来通院での自己注射導入（初回2本、以後2週に1回1本皮下投与）"
        non_surg_req["complications"] = "注射部位反応（発赤・腫れ）、結膜炎、アレルギー反応"
        non_surg_md = tmp_path / "non_surg.md"
        process_request.generate_draft_markdown(non_surg_req, non_surg_md)
        non_surg_errors = process_request.validate_markdown_strict(non_surg_md)
        assert len(non_surg_errors) == 0, f"非手術ドラフトでバリデーションエラー: {non_surg_errors}"
        non_surg_content = non_surg_md.read_text(encoding="utf-8")
        assert "**実施予定日**：" in non_surg_content, "非手術では実施予定日ラベルが使われるべき"
        print("  ✔ 正常ドラフト（非手術・薬物療法/検査）のバリデーション通過: PASS")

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

    print("\n\033[36m=== 3. 組版エンジン連携テスト ===\033[0m")
    check_docx = subprocess.run([sys.executable, "-c", "import docx"], capture_output=True)
    has_docx = (check_docx.returncode == 0)

    if has_docx:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            cmd = [sys.executable, str(PIPELINE_SCRIPT), "--self-test", "--output-dir", str(tmp_path)]
            res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
            assert res.returncode == 0, f"Self-test failed: {res.stderr}"
            docx_files = list(tmp_path.glob("*.docx"))
            assert len(docx_files) > 0, "Word(.docx)が生成されていません"
            print(f"  ✔ convert_to_office.py 連携による Word(.docx) 生成: PASS ({docx_files[0].name})")
    else:
        # python-docx がない環境でも、親切なエラー通知が行われることを検証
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

    print("\n\033[32m=== すべてのローカルパイプラインテストに合格しました！ ===\033[0m")


if __name__ == "__main__":
    test_pipeline()
