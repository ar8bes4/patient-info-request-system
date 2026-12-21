/**
 * 管理者用JSONビューアー・プロンプトビューアー・エラー画面HTML生成モジュール
 * SetupAndHandler.gs から副作用のない純粋HTML生成関数群を分離（GASグローバル空間共有）
 */

/**
 * 管理者用 スマホ完全対応 ワンタップ・JSONコピー画面 HTML生成
 */
function buildJsonViewerHtml_(payload) {
  const procedure = payload.procedureName || '手術説明書';
  const facility = payload.facility || '';
  const doctor = payload.doctorName || '';
  const reqId = payload.requestId || '';
  const jsonStr = JSON.stringify(payload);
  const prettyJsonStr = JSON.stringify(payload, null, 2);

  const cleanProc = procedure.replace(/[\/\\:*?"<>|]/g, '_').replace(/\s+/g, '_').trim();
  const cleanFac = (facility || '医療機関').replace(/[\/\\:*?"<>|]/g, '_').replace(/\s+/g, '_').trim();
  const targetDocxName = `${reqId}_${cleanFac}_${cleanProc}.docx`;
  const deliverablePath = payload.deliverablePath || `_deliverables/patient-info-request-system/${targetDocxName}`;

  const aiPromptText = 
`以下の手術説明書作成リクエストJSONに基づき、患者説明文書（Markdown正本およびA4組版Wordファイル）を作成してください。

【重要：成果物Wordファイルの保存先】
Google Drive自動同期およびGmail納品下書き連携のため、生成されたWordファイル（.docx）は必ず以下のパスに配置してください：
${deliverablePath}

（あわせて 40_Operation/patient-info-request-system/output/${targetDocxName} にも配置してください）

▼ リクエストJSON:
${prettyJsonStr}`;

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml_(reqId)} - 管理者コンソール</title>
  <style>
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body {
      margin: 0;
      padding: 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background-color: #0F172A;
      color: #F8FAFC;
      line-height: 1.5;
    }
    .container {
      max-width: 560px;
      margin: 0 auto;
    }
    .header-card {
      background: #1E293B;
      border: 1px solid #334155;
      border-radius: 14px;
      padding: 16px;
      margin-bottom: 14px;
      box-shadow: 0 4px 6px -1px rgba(0,0,0,0.2);
    }
    .badge {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      color: #38BDF8;
      background: rgba(56, 189, 248, 0.15);
      border: 1px solid rgba(56, 189, 248, 0.3);
      padding: 3px 8px;
      border-radius: 6px;
      margin-bottom: 6px;
    }
    .title {
      font-size: 18px;
      font-weight: 800;
      color: #FFFFFF;
      margin: 0 0 4px 0;
    }
    .meta {
      font-size: 12px;
      color: #94A3B8;
      margin: 0;
    }
    .copy-btn {
      width: 100%;
      background: #2563EB;
      color: #FFFFFF;
      font-size: 17px;
      font-weight: 700;
      border: none;
      border-radius: 14px;
      padding: 16px;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(37, 99, 235, 0.4);
      transition: all 0.2s ease;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .copy-btn:active {
      transform: scale(0.98);
      background: #1D4ED8;
    }
    .copy-btn.copied {
      background: #16A34A;
      box-shadow: 0 4px 14px rgba(22, 163, 74, 0.4);
    }
    .hint-box {
      background: rgba(22, 163, 74, 0.15);
      border: 1px solid rgba(22, 163, 74, 0.4);
      color: #4ADE80;
      font-size: 13px;
      font-weight: 600;
      border-radius: 10px;
      padding: 10px 14px;
      margin: 10px 0 16px 0;
      text-align: center;
      display: none;
    }
    .draft-card {
      background: #1E293B;
      border: 1px solid #334155;
      border-radius: 14px;
      padding: 16px;
      margin: 16px 0;
    }
    .card-heading {
      font-size: 14px;
      font-weight: 700;
      color: #F1F5F9;
      margin: 0 0 6px 0;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .card-desc {
      font-size: 12px;
      color: #94A3B8;
      margin: 0 0 12px 0;
      line-height: 1.4;
    }
    .btn-group {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .action-btn {
      width: 100%;
      padding: 14px 16px;
      font-size: 15px;
      font-weight: 700;
      border-radius: 12px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      transition: all 0.2s ease;
      border: none;
    }
    .action-btn:active {
      transform: scale(0.98);
    }
    .action-btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .btn-single {
      background: #0284C7;
      color: #FFFFFF;
      box-shadow: 0 4px 12px rgba(2, 132, 199, 0.3);
    }
    .btn-single:hover {
      background: #0369A1;
    }
    .btn-all {
      background: #334155;
      color: #F8FAFC;
      border: 1px solid #475569;
    }
    .btn-all:hover {
      background: #475569;
    }
    .spinner {
      display: none;
      width: 16px;
      height: 16px;
      border: 2px solid rgba(255,255,255,0.3);
      border-radius: 50%;
      border-top-color: #FFFFFF;
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin {
      to { transform: rotate(360deg); }
    }
    .result-panel {
      display: none;
      margin-top: 14px;
      padding: 14px;
      border-radius: 10px;
      font-size: 13px;
      line-height: 1.5;
    }
    .result-success {
      background: rgba(22, 163, 74, 0.15);
      border: 1px solid rgba(34, 197, 94, 0.4);
      color: #86EFAC;
    }
    .result-warning {
      background: rgba(234, 179, 8, 0.15);
      border: 1px solid rgba(234, 179, 8, 0.4);
      color: #FDE047;
    }
    .result-error {
      background: rgba(239, 68, 68, 0.15);
      border: 1px solid rgba(239, 68, 68, 0.4);
      color: #FCA5A5;
    }
    .result-title {
      font-weight: 800;
      font-size: 14px;
      margin-bottom: 6px;
    }
    .result-list {
      margin: 8px 0;
      padding-left: 20px;
      font-size: 12px;
    }
    .result-list li {
      margin-bottom: 4px;
    }
    .open-gmail-btn {
      display: inline-block;
      margin-top: 10px;
      background: #16A34A;
      color: #FFFFFF;
      text-decoration: none;
      padding: 8px 14px;
      border-radius: 8px;
      font-weight: 700;
      font-size: 12px;
      text-align: center;
    }
    .preview-card {
      background: #1E293B;
      border: 1px solid #334155;
      border-radius: 12px;
      padding: 14px;
      margin-top: 14px;
    }
    .preview-title {
      font-size: 12px;
      font-weight: 700;
      color: #94A3B8;
      margin-bottom: 8px;
      display: flex;
      justify-content: space-between;
    }
    pre {
      margin: 0;
      padding: 12px;
      background: #090D16;
      border-radius: 8px;
      border: 1px solid #1E293B;
      color: #38BDF8;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-all;
    }
    .footer {
      text-align: center;
      font-size: 11px;
      color: #64748B;
      margin-top: 24px;
      padding-bottom: 20px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header-card">
      <span class="badge">管理者専用：作成・納品コンソール</span>
      <h1 class="title">${escapeHtml_(procedure)}</h1>
      <p class="meta">${escapeHtml_(facility)} ${escapeHtml_(doctor)} 先生 （受付ID: ${escapeHtml_(reqId)}）</p>
    </div>

    <!-- ステップ1: AI作成指示プロンプト（保存先指定＆JSON付き）コピー -->
    <button id="copyAiBtn" class="copy-btn" onclick="copyAiPrompt()">
      <span id="btnIcon">📋</span>
      <span id="btnText">AI作成指示（保存先指定＆JSON）をコピー</span>
    </button>

    <div style="text-align:center;margin-top:8px;">
      <button onclick="copyRawJson()" style="background:transparent;border:none;color:#94A3B8;font-size:12px;cursor:pointer;text-decoration:underline;">
        { } 生JSONのみをコピーする場合はこちら
      </button>
    </div>

    <div id="hintBox" class="hint-box">
      ✅ コピー完了！別のAIチャット（Antigravity等）に貼り付けると、自動的に <code>_deliverables/</code> にWordが配置されます。
    </div>

    <!-- ステップ2: 納品用Gmail下書き作成 -->
    <div class="draft-card">
      <div class="card-heading">📬 納品用Gmail返信下書きを作成</div>
      <p class="card-desc">
        ローカルでWord生成（<code>_deliverables/</code> に自動同期）後、ボタンを押すとファイルを添付した返信下書きが自動作成されます。
      </p>

      <div class="btn-group">
        <button id="singleBtn" class="action-btn btn-single" onclick="executeDraft('single')">
          <span class="spinner" id="singleSpinner"></span>
          <span id="singleIcon">✉️</span>
          <span id="singleText">この依頼の下書きを作成（${escapeHtml_(reqId)}）</span>
        </button>

        <button id="allBtn" class="action-btn btn-all" onclick="executeDraft('all')">
          <span class="spinner" id="allSpinner"></span>
          <span id="allIcon">📦</span>
          <span id="allText">成果物がある全依頼を一括下書き作成</span>
        </button>
      </div>

      <!-- 処理結果フィードバック領域 -->
      <div id="resultPanel" class="result-panel">
        <div id="resultTitle" class="result-title"></div>
        <div id="resultMessage"></div>
        <ul id="resultList" class="result-list" style="display:none;"></ul>
        <div id="resultAction" style="display:none;">
          <a href="https://mail.google.com/mail/u/0/#drafts" target="_blank" class="open-gmail-btn">
            📬 Gmailの「下書き」トレイを開く
          </a>
        </div>
      </div>
    </div>

    <!-- データプレビュー -->
    <div class="preview-card">
      <div class="preview-title">
        <span>データプレビュー</span>
        <span>${escapeHtml_(reqId)}</span>
      </div>
      <pre><code>${escapeHtml_(prettyJsonStr)}</code></pre>
    </div>

    <div class="footer">
      説明文書作成システム 管理ツール<br>
      <span style="opacity:0.75;font-size:10px;">Version ${escapeHtml_(APP_CONFIG.APP_VERSION)} (${escapeHtml_(APP_CONFIG.DEPLOY_VERSION)}) | 最終更新: ${escapeHtml_(APP_CONFIG.UPDATED_AT)}</span>
    </div>
  </div>

  <textarea id="hiddenArea" style="position:absolute;left:-9999px;">${escapeHtml_(aiPromptText)}</textarea>
  <textarea id="hiddenJsonArea" style="position:absolute;left:-9999px;">${escapeHtml_(jsonStr)}</textarea>

  <script>
    const RAW_REQ_ID = ${JSON.stringify(reqId)};
    const RAW_JSON = ${JSON.stringify(jsonStr)};
    const AI_PROMPT = ${JSON.stringify(aiPromptText)};

    function copyAiPrompt() {
      const btn = document.getElementById('copyAiBtn');
      const btnText = document.getElementById('btnText');
      const btnIcon = document.getElementById('btnIcon');
      const hint = document.getElementById('hintBox');

      function onSuccess() {
        btn.classList.add('copied');
        btnIcon.textContent = '✅';
        btnText.textContent = 'コピー完了！別のAIに貼り付けてください';
        hint.style.display = 'block';
        hint.innerHTML = '✅ <strong>AI作成指示（保存先指定付き）をコピーしました！</strong><br>別のAIチャットに貼り付けると、自動的に <code>_deliverables/</code> へWordが生成・配置されます。';
        if (navigator.vibrate) navigator.vibrate(50);
      }

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(AI_PROMPT).then(onSuccess).catch(fallback);
      } else {
        fallback();
      }

      function fallback() {
        try {
          const area = document.getElementById('hiddenArea');
          area.select();
          area.setSelectionRange(0, 99999);
          if (document.execCommand('copy')) onSuccess();
        } catch (e) {
          alert('コピーに失敗しました。プレビューから手動で選択してください。');
        }
      }
    }

    function copyRawJson() {
      const hint = document.getElementById('hintBox');
      function onSuccess() {
        hint.style.display = 'block';
        hint.innerHTML = '✅ <strong>生JSONをコピーしました！</strong>';
        if (navigator.vibrate) navigator.vibrate(30);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(RAW_JSON).then(onSuccess).catch(fallback);
      } else {
        fallback();
      }
      function fallback() {
        try {
          const area = document.getElementById('hiddenJsonArea');
          area.select();
          area.setSelectionRange(0, 99999);
          if (document.execCommand('copy')) onSuccess();
        } catch (e) {}
      }
    }

    function executeDraft(scope) {
      const singleBtn = document.getElementById('singleBtn');
      const allBtn = document.getElementById('allBtn');
      const singleText = document.getElementById('singleText');
      const allText = document.getElementById('allText');
      const singleIcon = document.getElementById('singleIcon');
      const allIcon = document.getElementById('allIcon');
      const singleSpinner = document.getElementById('singleSpinner');
      const allSpinner = document.getElementById('allSpinner');
      const panel = document.getElementById('resultPanel');

      // UIを処理中状態に移行
      singleBtn.disabled = true;
      allBtn.disabled = true;
      panel.style.display = 'none';

      if (scope === 'single') {
        singleIcon.style.display = 'none';
        singleSpinner.style.display = 'inline-block';
        singleText.textContent = '下書きを作成中...';
      } else {
        allIcon.style.display = 'none';
        allSpinner.style.display = 'inline-block';
        allText.textContent = '全依頼を探索・一括作成中...';
      }

      function handleResponse(res) {
        resetButtons();
        panel.style.display = 'block';
        panel.className = 'result-panel ' + (res.success ? 'result-success' : 'result-warning');
        
        const titleEl = document.getElementById('resultTitle');
        const msgEl = document.getElementById('resultMessage');
        const listEl = document.getElementById('resultList');
        const actionEl = document.getElementById('resultAction');

        titleEl.textContent = res.success ? '✅ 下書き作成完了' : '⚠️ 下書き未作成';
        msgEl.textContent = res.message || '';

        listEl.innerHTML = '';
        if (res.items && res.items.length > 0) {
          listEl.style.display = 'block';
          res.items.forEach(function(item) {
            const li = document.createElement('li');
            li.innerHTML = '<strong>' + escapeHtmlClient(item.doctorName) + ' 先生</strong>（' + escapeHtmlClient(item.procedureName) + '）<br>' +
                           '<span style="color:#94A3B8;font-size:11px;">添付: ' + escapeHtmlClient(item.fileName) + '</span>';
            listEl.appendChild(li);
          });
        } else {
          listEl.style.display = 'none';
        }

        actionEl.style.display = res.success ? 'block' : 'none';

        if (navigator.vibrate) {
          navigator.vibrate(res.success ? [50, 50, 50] : [200]);
        }
      }

      function handleError(err) {
        resetButtons();
        panel.style.display = 'block';
        panel.className = 'result-panel result-error';
        document.getElementById('resultTitle').textContent = '❌ 通信エラー';
        document.getElementById('resultMessage').textContent = err.message || err.toString();
        document.getElementById('resultList').style.display = 'none';
        document.getElementById('resultAction').style.display = 'none';
      }

      function resetButtons() {
        singleBtn.disabled = false;
        allBtn.disabled = false;
        singleIcon.style.display = 'inline';
        allIcon.style.display = 'inline';
        singleSpinner.style.display = 'none';
        allSpinner.style.display = 'none';
        singleText.textContent = 'この依頼の下書きを作成（' + RAW_REQ_ID + '）';
        allText.textContent = '成果物がある全依頼を一括下書き作成';
      }

      // google.script.run または fetch でAPI呼び出し
      try {
        if (typeof google !== 'undefined' && google.script && google.script.run) {
          google.script.run
            .withSuccessHandler(handleResponse)
            .withFailureHandler(handleError)
            .handleCreateDraftApi(RAW_REQ_ID, scope);
        } else {
          const url = window.location.pathname + '?id=' + encodeURIComponent(RAW_REQ_ID) + '&action=create_draft&scope=' + encodeURIComponent(scope);
          fetch(url)
            .then(function(r) { return r.json(); })
            .then(handleResponse)
            .catch(handleError);
        }
      } catch (clientErr) {
        handleError(clientErr);
      }
    }

    function escapeHtmlClient(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  </script>
</body>
</html>`;
}

/**
 * スマホ完全対応 ワンタップ・コピー画面 HTML生成
 */
function buildPromptViewerHtml_(payload, xmlPrompt) {
  const procedure = payload.procedureName || '手術説明書';
  const facility = payload.facility || '';
  const department = payload.department || payload.category || '';
  const doctor = payload.doctorName || '';
  const reqId = payload.requestId || '';

  // JSONエンコードしてHTMLスクリプト内に安全に埋め込み
  const safePromptJson = JSON.stringify(xmlPrompt);

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml_(procedure)} - プロンプト取得</title>
  <style>
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body {
      margin: 0;
      padding: 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background-color: #F8FAFC;
      color: #1E293B;
      line-height: 1.5;
    }
    .container {
      max-width: 540px;
      margin: 0 auto;
    }
    .header-card {
      background: #FFFFFF;
      border: 1px solid #E2E8F0;
      border-radius: 14px;
      padding: 16px;
      margin-bottom: 14px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.05);
    }
    .badge {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      color: #0F766E;
      background: #CCFBF1;
      padding: 3px 8px;
      border-radius: 6px;
      margin-bottom: 6px;
    }
    .title {
      font-size: 18px;
      font-weight: 800;
      color: #0F172A;
      margin: 0 0 4px 0;
    }
    .meta {
      font-size: 12px;
      color: #64748B;
      margin: 0;
    }
    .copy-btn {
      width: 100%;
      background: #0F766E;
      color: #FFFFFF;
      font-size: 18px;
      font-weight: 700;
      border: none;
      border-radius: 14px;
      padding: 18px 16px;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(15, 118, 110, 0.35);
      transition: all 0.2s ease;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .copy-btn:active {
      transform: scale(0.98);
      background: #0D9488;
    }
    .copy-btn.copied {
      background: #16A34A;
      box-shadow: 0 4px 14px rgba(22, 163, 74, 0.35);
    }
    .hint-box {
      background: #F0FDF4;
      border: 1px solid #BBF7D0;
      color: #166534;
      font-size: 13px;
      font-weight: 600;
      border-radius: 10px;
      padding: 10px 14px;
      margin: 12px 0 16px 0;
      text-align: center;
      display: none;
    }
    .section-label {
      font-size: 13px;
      font-weight: 700;
      color: #475569;
      margin: 18px 0 8px 2px;
    }
    .ai-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 10px;
      margin-bottom: 20px;
    }
    .ai-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      background: #FFFFFF;
      border: 1px solid #CBD5E1;
      border-radius: 12px;
      padding: 14px;
      color: #1E293B;
      text-decoration: none;
      font-size: 15px;
      font-weight: 700;
      box-shadow: 0 1px 2px rgba(0,0,0,0.05);
      transition: all 0.15s ease;
    }
    .ai-btn:active {
      background: #F1F5F9;
      transform: scale(0.99);
    }
    .ai-btn.chatgpt { border-left: 5px solid #10A37F; }
    .ai-btn.gemini  { border-left: 5px solid #4285F4; }
    .ai-btn.claude  { border-left: 5px solid #D97706; }
    details {
      background: #FFFFFF;
      border: 1px solid #E2E8F0;
      border-radius: 12px;
      padding: 12px 14px;
      margin-top: 14px;
      font-size: 13px;
    }
    summary {
      font-weight: 700;
      color: #475569;
      cursor: pointer;
      user-select: none;
    }
    textarea {
      width: 100%;
      height: 240px;
      margin-top: 10px;
      padding: 10px;
      font-family: monospace;
      font-size: 12px;
      border: 1px solid #CBD5E1;
      border-radius: 8px;
      background: #F8FAFC;
      color: #334155;
      resize: vertical;
    }
    .footer {
      text-align: center;
      font-size: 11px;
      color: #94A3B8;
      margin-top: 24px;
      padding-bottom: 20px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header-card">
      <span class="badge">${escapeHtml_(department ? department + ' ' : '')}患者説明書作成支援</span>
      <h1 class="title">${escapeHtml_(procedure)}</h1>
      <p class="meta">${escapeHtml_(facility)} ${escapeHtml_(doctor)} 先生 （受付ID: ${escapeHtml_(reqId)}）</p>
    </div>

    <!-- 特大ワンタップコピーボタン -->
    <button id="copyBtn" class="copy-btn" onclick="copyPrompt()">
      <span id="btnIcon">📋</span>
      <span id="btnText">プロンプトをワンタップでコピー</span>
    </button>

    <div id="hintBox" class="hint-box">
      ✅ コピーしました！下のボタンからAIを開いてそのまま貼り付けてください。
    </div>

    <div class="section-label">コピー後にAIを開く（タップすると開きます）</div>
    <div class="ai-grid">
      <a href="https://chatgpt.com/" target="_blank" rel="noopener" class="ai-btn chatgpt">
        <span>🤖</span>
        <span>ChatGPT を開く</span>
      </a>
      <a href="https://gemini.google.com/app" target="_blank" rel="noopener" class="ai-btn gemini">
        <span>✨</span>
        <span>Gemini を開く</span>
      </a>
      <a href="https://claude.ai/new" target="_blank" rel="noopener" class="ai-btn claude">
        <span>🧠</span>
        <span>Claude を開く</span>
      </a>
    </div>

    <details>
      <summary>📄 プロンプト全文を確認する（タップで開閉）</summary>
      <textarea id="promptArea" readonly>${escapeHtml_(xmlPrompt)}</textarea>
    </details>

    <details style="margin-top:10px;">
      <summary>⚖️ 医療安全・免責事項および利用規約（要約）</summary>
      <div style="font-size:11px;color:#64748B;line-height:1.6;margin-top:8px;">
        ・本プロンプトおよび生成文書はAI支援による試作ドラフト（叩き台）です。医学的妥当性や特定施設への適合性を保証するものではありません。<br>
        ・患者様への臨床使用前に、必ず担当医ご自身の責任において医学的承認（Human Check）を行ってください。<br>
        ・生成された文書は貴院内において自由に加筆・修正・患者交付にご利用いただけます。<br>
        ・ご入力いただいた依頼データおよび利用実績は、個人・患者を特定しない統計的な学術研究・改善等に利用される場合があります。
      </div>
    </details>

    <details style="margin-top:10px;">
      <summary>🔒 本システムが取り扱う情報の範囲（データ保護方針）</summary>
      <div style="font-size:11px;color:#64748B;line-height:1.6;margin-top:8px;">
        <strong>【保持する情報】</strong><br>
        ・Googleアカウントのメールアドレス（成果物送付および事前照合用）<br>
        ・事前登録された医師属性（氏名、勤務先施設名、専門診療科）<br>
        ・フォームに入力された医学的希望条件（術式・読者層・運用仕様等の非PHI情報）<br><br>
        <strong>【収集・保持されない情報】</strong><br>
        ・患者の個人健康情報（特定の患者氏名、カルテ番号、生年月日、具体的な手術日等は規約および自動フィルタで排除）<br>
        ・Googleアカウントのパスワードや権限（カレンダーや個人メール等へのアクセス権限は一切取得しません）<br>
        ・個人の電話番号や私用住所等の個人的な連絡先
      </div>
    </details>

    <div class="footer">
      ${escapeHtml_(facility ? facility : '手術説明文書作成支援AIプロジェクト')}<br>
      <span style="opacity:0.75;font-size:10px;">Version ${escapeHtml_(APP_CONFIG.APP_VERSION)} (${escapeHtml_(APP_CONFIG.DEPLOY_VERSION)}) | 最終更新: ${escapeHtml_(APP_CONFIG.UPDATED_AT)}</span><br>
      ※本ツールはAI支援ドラフト作成補助システムです。臨床使用前に必ず担当医ご自身の責任において医学的承認（Human Check）を行ってください（免責・利用規約同意済）。
    </div>
  </div>

  <script>
    const PROMPT_TEXT = ${safePromptJson};

    function copyPrompt() {
      const btn = document.getElementById('copyBtn');
      const btnText = document.getElementById('btnText');
      const btnIcon = document.getElementById('btnIcon');
      const hint = document.getElementById('hintBox');

      function onSuccess() {
        btn.classList.add('copied');
        btnIcon.textContent = '✅';
        btnText.textContent = 'コピー完了！そのままAIに貼り付けてください';
        hint.style.display = 'block';
        if (navigator.vibrate) {
          navigator.vibrate(50);
        }
      }

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(PROMPT_TEXT).then(onSuccess).catch(fallbackCopy);
      } else {
        fallbackCopy();
      }

      function fallbackCopy() {
        try {
          const area = document.getElementById('promptArea');
          area.select();
          area.setSelectionRange(0, 99999);
          const ok = document.execCommand('copy');
          if (ok) onSuccess();
        } catch (e) {
          alert('コピーに失敗しました。下部のプロンプト全文を手動で選択してください。');
        }
      }
    }
  </script>
</body>
</html>`;
}

/**
 * エラー画面 HTML生成
 */
function buildPromptNotFoundHtml_(message) {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <title>エラー - 説明書プロンプト</title>
  <style>
    body { font-family: sans-serif; padding: 24px; text-align: center; color: #1E293B; background: #F8FAFC; }
    .card { background: #fff; padding: 24px; border-radius: 12px; border: 1px solid #E2E8F0; max-width: 480px; margin: 40px auto; }
    h2 { color: #DC2626; margin-top: 0; }
    p { font-size: 14px; color: #475569; }
  </style>
</head>
<body>
  <div class="card">
    <h2>⚠️ リクエストが見つかりません</h2>
    <p>${escapeHtml_(message)}</p>
    <p>送信完了メールのURLをご確認いただくか、事務局までお問い合わせください。</p>
  </div>
</body>
</html>`;
}

/**
 * 簡易HTMLエスケープ
 */
function escapeHtml_(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
