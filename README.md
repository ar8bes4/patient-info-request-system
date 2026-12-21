# 【耳鼻咽喉科】手術説明書 他施設展開リクエスト＆デュアルトラック提供システム

> **ステータス**: 稼働中 (v1.0.0)  
> **開発元**: 浜松医科大学 耳鼻咽喉科・頭頸部外科 / AIOS Operational Tools  
> **技術スタック**: Google Apps Script (GAS), clasp, Google Forms, Google Sheets, Python 3, OpenXML (python-docx)

---

## 👂 概要 (Overview)

本システムは、[`10_Medical/Patient-information`](../../10_Medical/Patient-information/README.md) で培われた「Markdown正本（SSOT）＋機械的ルール検品＋OpenXMLネイティブ自動組版」による患者説明文書作成インフラを、関連病院や共同研究施設へ安全に水平展開するための**招待制（ホワイトリスト認証）受付・配信プラットフォーム**です。

他施設の医師にPythonやGitの環境構築を強いることなく、**ブラウザからのフォーム入力のみ**で高品質な説明文書をデュアルトラック（2段階）で提供します。

```mermaid
flowchart LR
    A[協力医<br>Googleログイン] -->|フォーム入力| B(Googleフォーム)
    B -->|onFormSubmit| C{ホワイトリスト判定<br>& PHI検査}
    C -- 未登録/PHI疑義 --> D[保留/却下通知]
    C -- 承認済 --> E[【トラックA：即時返信】<br>XML構造化プロンプト]
    E --> F[依頼管理キュー]
    F -->|JSON取得| G[ローカルPC（母艦Mac mini）<br>検品 & Word自動組版]
    G -->|Drive配置| H[【トラックB：確認後送付】<br>Gmail下書き作成]
```

### 💡 デュアルトラック（二段階提供）の特長
1. **トラックA（即時自動返信：精緻なXML構造化プロンプト）**
   - フォーム送信直後に、貴院のクリニカルパス（麻酔法、入院日数、抜糸有無、重点合併症リスクなど）と最新の臨床執筆規約を埋め込んだXMLプロンプトを自動返信。
   - 依頼医は手元のChatGPTやClaudeに貼り付けるだけで、**待ち時間ゼロ**でドラフトテキストを自力生成できます。
2. **トラックB（非同期セミオート提供：検品・組版済みWordファイル）**
   - 当方の母艦エージェント環境にて、決定論的ルール検品（主観的安心表現の排除、必須項目確認）とA4印刷最適化組版を実施。
   - 1ページ目表題直下に手書き記入欄（`**手術日**：＿＿＿ **術側**：＿＿＿`）を備え、ヘッダーに「要医師確認ドラフト」を明記した完成版Word（`.docx`）をお届けします。

---

## 📁 ディレクトリ構成

```text
40_Operation/patient-info-request-system/
├── README.md                   # 本書（運用マニュアル・導入手順）
├── docs/                       # 他施設部長向け システム趣旨説明＆利用ガイダンスSPA（GitHub / Cloudflare Pages）
│   └── index.html              # 単一自己完結HTML（Tailwind CSS / Lucide / 疑似シミュレーター）
├── .gitignore                  # Git除外設定（.clasp.json, node_modules等）
├── .claspignore                # clasp同期除外設定（src/ 内のgs/html/jsonのみpush）
├── .clasp.json.example         # clasp設定テンプレート
├── package.json                # npm scripts & clasp依存定義
├── config/
│   ├── whitelist.example.json  # ホワイトリスト設定例
│   └── sample_request.json     # サンプルリクエストJSON
├── src/                        # clasp rootDir（GASへ反映されるコード群）
│   ├── appsscript.json         # GASマニフェスト（Asia/Tokyo・OAuthスコープ）
│   ├── Config.gs               # アプリ定数・主要術式カタログ・設定取得
│   ├── PromptBuilder.gs        # XMLプロンプト生成・ホワイトリスト照合・PHIフィルタ
│   └── SetupAndHandler.gs      # フォーム/シート一発構築・onFormSubmit・下書き作成
├── local_agent/
│   └── process_request.py      # ローカルPC用：JSONからMarkdown生成・検品・Word組版
└── tests/
    ├── run-gas-tests.js        # GAS純粋ロジック単体テスト（Node.js）
    └── test_local_pipeline.py  # ローカルPythonパイプライン統合テスト
```

---

## 🚀 導入手順（セットアップ）

### 方法1：clasp を使った自動デプロイ（推奨）

本リポジトリは `clasp` に完全対応しています。

```bash
# 1. 依存関係の確認（プロジェクトルートにて）
npm test

# 2. 新規GASプロジェクトの作成（初回のみ）
npx clasp create --type standalone --title "手術説明書リクエスト受付システム" --rootDir src

# 3. コードのプッシュ
npm run clasp:push

# 4. ブラウザでスクリプトを開く
npx clasp open
```

### 方法2：ブラウザエディタへの直接コピー（手動の場合）

1. [Google Apps Script 新規作成画面（script.new）](https://script.new) にアクセスします。
2. 左上のプロジェクト名を「**手術説明書リクエスト受付システム**」に変更します。
3. `src/Config.gs`、`src/PromptBuilder.gs`、`src/SetupAndHandler.gs` の内容をそれぞれ貼り付けます。
4. プロジェクト設定で「`appsscript.json` を表示」にチェックを入れ、`src/appsscript.json` の内容を反映します。

---

## ⚙️ システム初期化（初回1回のみ実行）

1. GASエディタ上部のツールバーで、実行関数を **`setupRequestSystem`** に設定し、**「実行」**をクリックします。
2. 初回のみアクセス権限承認ポップアップが出ますので承認します。
3. 実行ログに以下のURLが出力され、システム環境が一発で構築されます。
   - **【参加者用 フォームURL】**（他施設医師に案内するGoogleフォーム）
   - **【管理者用 スプレッドシートURL】**（ホワイトリスト管理＆リクエスト一覧台帳）
   - **【生成Word保管 DriveフォルダURL】**（完成したWordファイルの保存先）

---

## 📋 日常の運用フロー

### 1. 協力医師の事前登録（ホワイトリスト管理）
* 管理用スプレッドシートの **「ホワイトリスト」** シートを開きます。
* 利用を許可する先生の「メールアドレス（Googleアカウント）」「医師氏名」「所属施設名」を入力し、有効フラグを `TRUE` に設定します。
* ※未登録のアカウントからフォーム送信があった場合は、自動で丁寧な案内メールが返信され、リクエストは遮断されます。

### 2. 依頼受付とトラックA（全自動）
* 医師がGoogleフォームから術式や施設パス（麻酔、入院期間、抜糸有無など）を送信します。
* 送信完了と同時に、GASが認証・PHIチェックを行い、**「XML構造化プロンプト」を医師へ即時自動返信**します。
* 同時にスプレッドシートの **「依頼管理キュー」** に新規リクエストが行追加され、管理者にメール通知が届きます。

### 3. ローカルPCでのWord・印刷用PDF生成（トラックB）
* 管理者（Mac mini環境）にて、キューシートの「ローカル実行用JSON」列の内容を取得（または `config/sample_request.json` のように保存）します。
* 以下のコマンドを実行すると、検品済みの **編集用Word（`.docx`）** と **確認後・印刷用クリーンPDF（`output/print_pdf/*_確認後印刷用.pdf`、要医師確認ドラフト枠を自動除去・日本語フォント埋め込み済み）** を同時ビルドします。

```bash
# ドラフトMarkdownの準備
python3 local_agent/process_request.py --prepare config/sample_request.json

# 検品・Word自動組版＋確認後・印刷用クリーンPDFの同時生成
python3 local_agent/process_request.py --compile output/REQ-xxxx_draft.md --request config/sample_request.json

# 既存Markdownから印刷用クリーンPDFのみ単独生成したい場合
python3 local_agent/process_request.py --build-clean-pdf output/REQ-xxxx_draft.md --request config/sample_request.json
```

* ※クリーンPDFの自動生成を省略してWordのみ出力したい場合は `--no-clean-pdf` を付与します。

### 4. Drive保管とワンクリックGmail下書き作成
* 生成された `.docx` ファイルを、Google Driveの同期フォルダ（`_deliverables/patient-info-request-system/` 直下）へ配置します。
* **重要**: GAS の `fileMap`（`REQ-` 正規表現照合）と `MimeType.MICROSOFT_WORD` 添付が衝突しないよう、**印刷用クリーンPDFは直下に置かず、必ずサブフォルダ `print_pdf/`（`_deliverables/patient-info-request-system/print_pdf/`）へ配置**してください。
* スプレッドシートを開き、上部メニューの **「📄 説明書システム管理」 > 「1. 保管フォルダからWordファイルを紐付けてGmail下書き作成」** をクリックします。
* システムが受付IDを自動照合し、Wordファイルを添付した返信メールの**Gmail下書き**を自動作成します。
* 管理者がGmailの「下書き」トレイで内容を確認し、送信ボタンを押せば完了です。また、院内・手元ですぐ印刷したい場合は内容確認後に `print_pdf/` 内のクリーンPDFをそのままUSB等へコピーして印刷できます。

---

## 🌐 他施設部長向け 案内Webページ（ガイダンスSPA）

他院の耳鼻咽喉科部長や臨床責任者へシステムを展開・ご案内する際、大仰な宣伝を排し、システムの狙い、医療安全設計、具体的な出力サンプル、および利用手順を3分で把握できる**単一自己完結型のガイダンスSPA**（`docs/index.html`）を同梱しています。

* **ソースファイル**: `docs/index.html`
* **配布用スタンドアロン**: `_deliverables/patient-info-request-system/index.html`
* **ホスティング方法**:
  - **GitHub Pages**: リポジトリの `Settings > Pages` にて、Source を `Deploy from a branch`、Branch を `main`、Folder を `/docs` に設定するだけで即時公開されます。
  - **Cloudflare Pages**: GitHub連携、または `npx wrangler pages deploy docs` にて爆速・無料エッジ配信が可能です。
* **主な機能・内容**:
  - 臨床現場の課題と本システムの狙い（標準8項目の網羅・担当医の起草負担軽減）
  - デュアルトラック（即時プロンプト / 検品済みA4 Word納品）の解説
  - 術式別インタラクティブプレビュー（好酸球性副鼻腔炎、小児扁桃摘出、CNB）
  - 医療安全・PHIリアルタイム自動遮断シミュレーター
  - よくあるご質問（費用、院内システム影響、改変の自由、他科展開）
  - Googleフォームへの直通リンクおよび追加登録・問い合わせ窓口

---

## 🛡️ 医療安全・コンプライアンス（設計ポリシー）

1. **個人情報（PHI）の厳格遮断**:
   - フォーム入力は定型説明書（レディメイド資料）専用とし、具体的な患者氏名、カルテ番号、生年月日、手術日などの入力はフォーム規約およびGASの正規表現フィルタ（`detectPotentialPhi_`）で自動検知・保留します。
2. **主観的安心表現の禁止（Academic and Clinical Tone Policy）**:
   - 「安心してください」「心配ありません」「100%安全」といった過度な保証表現を、プロンプト指示およびローカルPythonバリデーションの両段階で機械的に排除します。
3. **Human Check（医師承認）の必須化**:
   - 返却するWord文書冒頭に「【要医師確認ドラフト】」のバナーを自動挿入し、各施設での最終確認を経てから使用することを強制します。

---

## 🔒 データ保護およびプライバシー方針（Data Protection Policy）

本システムにおいてユーザー（依頼医師）側から提供・保持される情報は、最小限の必要範囲に限定されています。他施設での利用申請や情報システム・医療安全審査における公式エビデンスとしてご参照いただけます。

### 1. 本システムが保持する情報の一覧
* **Googleアカウントに紐づくメールアドレス**:
  - フォームの「確認済み（Verified）」設定により自動記録されます。
  - 成果物（WordファイルやプロンプトURL）の返信用およびホワイトリスト照合用としてのみ使用されます。
* **医師の基本属性（ホワイトリスト事前登録情報）**:
  - 氏名（例: 服部 大地 先生）
  - 勤務先・所属施設名（例: 磐田市立総合病院）
  - 専門診療科（例: 耳鼻咽喉科、消化器外科、眼科 等）
* **フォームに入力された臨床仕様・要望内容（非PHI）**:
  - 作成を希望する術式・処置・検査名（例: 局所麻酔下頸部リンパ節に対するCNB）
  - 対象読者層（成人、高齢者、小児等）や分量（簡潔／詳細）
  - 貴院での運用・留意事項や強調したいリスク（任意記入欄）
  - 免責・PHI除外規約への同意チェック事実（タイムスタンプ）

### 2. 収集「されない」情報（安全性の担保）
* **患者の個人健康情報（PHI）**:
  - 特定の患者氏名、生年月日、カルテ番号、実際の手術予定日などは規約およびシステム上の自動フィルタにより除外・破棄されます。
* **Googleアカウントのパスワードや内部データへの権限**:
  - 認証にGoogleの標準認証を使用しているのみであり、アカウント内の他のデータ（カレンダー、個人メール、Drive内ファイルなど）へのアクセス権限は一切取得しません。
* **医師個人の連絡先**:
  - 個人の電話番号や私用住所などは収集項目自体が存在しません。

> **まとめ**:  
> 医師個人の特定につながる情報としては、**「登録されたメールアドレス、氏名、勤務先、診療科、およびフォームに入力した医学的希望条件」のみ**という最小限の構成となっています。

