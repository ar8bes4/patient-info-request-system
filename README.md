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

### 3. ローカルPCでのWord生成（トラックB）
* 管理者（Mac mini環境）にて、キューシートの「ローカル実行用JSON」列の内容を取得（または `config/sample_request.json` のように保存）します。
* 以下のコマンドを実行して、検品済みのWord（`.docx`）をビルドします。

```bash
# ドラフトMarkdownの準備
python3 local_agent/process_request.py --prepare config/sample_request.json

# 検品とWord自動組版
python3 local_agent/process_request.py --compile output/REQ-xxxx_draft.md --request config/sample_request.json
```

### 4. Drive保管とワンクリックGmail下書き作成
* 生成された `.docx` ファイルを、Google Driveの **「【生成Word保管】手術説明書リクエスト」** フォルダにアップロードします。
* スプレッドシートを開き、上部メニューの **「📄 説明書システム管理」 > 「1. 保管フォルダからWordファイルを紐付けてGmail下書き作成」** をクリックします。
* システムが受付IDを自動照合し、Wordファイルを添付した返信メールの**Gmail下書き**を自動作成します。
* 管理者がGmailの「下書き」トレイで内容を確認し、送信ボタンを押せば完了です。

---

## 🛡️ 医療安全・コンプライアンス（設計ポリシー）

1. **個人情報（PHI）の厳格遮断**:
   - フォーム入力は定型説明書（レディメイド資料）専用とし、具体的な患者氏名、カルテ番号、生年月日、手術日などの入力はフォーム規約およびGASの正規表現フィルタ（`detectPotentialPhi_`）で自動検知・保留します。
2. **主観的安心表現の禁止（Academic and Clinical Tone Policy）**:
   - 「安心してください」「心配ありません」「100%安全」といった過度な保証表現を、プロンプト指示およびローカルPythonバリデーションの両段階で機械的に排除します。
3. **Human Check（医師承認）の必須化**:
   - 返却するWord文書冒頭に「【要医師確認ドラフト】」のバナーを自動挿入し、各施設での最終確認を経てから使用することを強制します。
