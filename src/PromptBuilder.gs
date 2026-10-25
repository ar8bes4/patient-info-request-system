/**
 * 手術説明書リクエスト処理・純粋ロジックモジュール
 * （GAS実行およびNode.js単体テスト双方から呼出可能）
 */

/**
 * メールアドレスの正規化（小文字化・トリム）
 */
function normalizeEmail_(email) {
  if (!email || typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

/**
 * ホワイトリスト判定
 * @param {string} email - 判定対象メールアドレス
 * @param {Array<Object>} whitelistRows - [{email, doctorName, facility, enabled}, ...]
 * @returns {Object|null} 承認された医師情報、未承認・無効時は null
 */
function isWhitelistedUser_(email, whitelistRows) {
  const target = normalizeEmail_(email);
  if (!target) return null;

  for (let i = 0; i < whitelistRows.length; i++) {
    const row = whitelistRows[i];
    const rowEmail = normalizeEmail_(row.email);
    const isEnabled = (row.enabled === true || String(row.enabled).toUpperCase() === 'TRUE');
    if (rowEmail === target && isEnabled) {
      return {
        email: rowEmail,
        doctorName: row.doctorName || '先生',
        facility: row.facility || '貴施設',
        department: row.department || '耳鼻咽喉科',
        notes: row.notes || ''
      };
    }
  }
  return null;
}

/**
 * 個人情報（PHI）混入の検知フィルタ
 * @param {Array<string>|string} textFields - 検査対象のテキスト
 * @returns {Array<string>} 検出されたPHI疑いメッセージ（空配列なら安全）
 */
function detectPotentialPhi_(textFields) {
  const texts = Array.isArray(textFields) ? textFields : [textFields];
  const combined = texts.filter(Boolean).join('\n');
  const violations = [];

  // 1. 具体的な年月日・日付パターン（例: 2026年11月5日, 令和8年, 2026/11/05）
  const datePattern = /(?:(?:20\d{2}|令和\s*\d{1,2}|R\d{1,2})年\s*\d{1,2}月\s*\d{1,2}日|\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b)/;
  if (datePattern.test(combined)) {
    violations.push('特定の日付・生年月日・手術予定日と推測される記載が検出されました。定型マスターには具体日を入力しないでください。');
  }

  // 2. 患者敬称パターン（例: 〇〇様, 〇〇さん, 〇〇患者）
  const honorificPattern = /([一-龯ぁ-んァ-ヶ]{2,5})\s*(?:様|さん|殿|患者)/;
  if (honorificPattern.test(combined)) {
    violations.push('特定の個人名・患者氏名と推測される敬称付き記載が検出されました。');
  }

  // 3. カルテ番号・IDパターン（例: カルテNo: 1234567, ID: 9876543）
  const idPattern = /(?:カルテ|ID|番号|患者番号|Pt)\s*[:：#№]?\s*\d{5,10}/i;
  if (idPattern.test(combined)) {
    violations.push('カルテ番号・患者識別子（ID）と推測される番号パターンが検出されました。');
  }

  // 4. 電話番号パターン（ハイフン付きまたは10〜11桁の連続数値）
  const phonePattern = /(?:0\d{1,4}-\d{1,4}-\d{4}|\b0[789]0\d{8}\b)/;
  if (phonePattern.test(combined)) {
    violations.push('電話番号と推測される数列が検出されました。');
  }

  return violations;
}

/**
 * MedicalPromptMaker-ENT & 臨床執筆規約を統合したXML構造化プロンプトの生成
 * @param {Object} req - リクエストデータ
 * @returns {string} XMLプロンプトテキスト
 */
function buildXmlPrompt_(req) {
  const facility = req.facility || '貴院';
  const department = req.department || req.category || '耳鼻咽喉科';
  const procedure = req.procedureName || '手術・処置・治療';
  const audience = req.targetAudienceLabel || '成人向け（標準的）';
  const volume = req.volumeLabel || '詳細（A4用紙2〜4枚）';

  // 治療方針・運用仕様の集約（新形式 treatmentProtocol または旧形式のフォールバック）
  let protocolInfo = req.treatmentProtocol || '';
  if (!protocolInfo) {
    const legacyParts = [];
    if (req.anesthesia) legacyParts.push(`予定麻酔方式: ${req.anesthesia}`);
    if (req.stayDuration) legacyParts.push(`入院期間目安: ${req.stayDuration}`);
    if (req.woundCare) legacyParts.push(`創部・処置仕様: ${req.woundCare}`);
    if (req.bathingRule) legacyParts.push(`入浴・生活目安: ${req.bathingRule}`);
    if (req.postopPrecautions) legacyParts.push(`注意事項: ${req.postopPrecautions}`);
    protocolInfo = legacyParts.join('、') || '貴院の標準的運用プロトコルに準拠';
  }

  const complications = req.complications || '一般的な偶発症・合併症・副作用（出血、感染、アレルギー等）';
  const customNotes = req.customNotes ? `\n        - 依頼施設特有の補足指示：${req.customNotes}` : '';

  // 分量・読者層の判定（新旧ラベル両対応・後方互換性担保）
  const volumeRaw = req.volumeLabel || req.volume || '';
  const isCompact = volumeRaw.indexOf('簡潔') !== -1 || volumeRaw.indexOf('1枚') !== -1 || volumeRaw.indexOf('コンパクト') !== -1 || volumeRaw === 'a4_one' || volumeRaw === 'compact';
  
  const audienceRaw = req.targetAudienceLabel || req.audience || '';
  const isSenior = audienceRaw.indexOf('高齢者') !== -1 || audienceRaw === 'senior';

  const sectionRules = isCompact ? 
`6. 要点4セクション構成の遵守（Compact 4 Sections Mode）：
   本件は「簡潔（要点サマリー・外来処置向け）」が指定されています。紙面および短時間ICでの要点伝達を最優先とし、以下の4つの主要見出し（##）で構成してください。
   - ## 1. 病名と処置・治療の目的
     （病態と処置の必要性を平易に1〜2文で要約）
   - ## 2. 予定される処置の内容と手順
     （麻酔方式、所要時間、処置の流れを箇条書きで簡潔に解説）
   - ## 3. 起こりうる主なリスク・合併症
     （頻度の高いもの・重要なリスクを厳選し、箇条書きで平易に提示）
   - ## 4. 処置後の日常生活の注意点と緊急受診の目安
     （帰宅後の安静・入浴制限等の留意事項と、直ちに連絡・受診すべき具体的症状［Red Flags］を一体化して記載）

   ※【代替療法の省略】外来小処置や要点ICの即効性を高めるため、「手術・治療を行わない場合の選択肢（代替療法）」および「長期通院」はセクションとして設けず省略してください。
   ※【文字数目安】全体で約600〜900文字程度に凝縮し、短時間で要点が把握できる箇条書き主体のレイアウトにしてください。` :
`6. 標準8セクション構成の遵守（Standard 8 Sections Mode）：
   本件は「詳細（網羅的・標準入院手術向け）」が指定されています。患者が自己決定を行える十分かつ偏りのない情報を提供するため、以下の8つの主要見出し（##）を必ず含めてください。
   - ## 1. 病名と病態について
   - ## 2. 治療の目的と必要性
   - ## 3. 手術・治療を行わない場合の選択肢と自然経過（代替療法）
   - ## 4. 予定される手術・処置の内容と手順
   - ## 5. 起こりうる主なリスク・合併症
   - ## 6. 療養の経過と日常生活の注意点
   - ## 7. 緊急時の受診目安（Red Flags・連絡基準）
   - ## 8. 長期的な経過観察・通院について`;

  const seniorRules = isSenior ? `

8. 高齢者・一般向け（視覚配慮）特例優先ルール（Senior Readability Exemption）：
   対象読者層に「高齢者」が指定されています。
   - 視認性・可読性（大きい文字、ゆったりした行間、明確なコントラスト、平易な言葉遣い）を、紙の物理枚数や分量制限よりも【絶対最優先】とします。
   - 規定枚数に無理に収めようとして文字を小さくしたり、行間を詰めることは固く禁止します。
   - 複数ページ（2ページ以上）に跨ることを完全に許容し、大きな文字（Word組版時12〜14pt想定）でも読みやすいゆったりした段落構成で記述してください。` : '';

  return `<prompt_architecture>
    <role>
        あなたは${department}の熟練専門医であり、患者・家族へのインフォームド・コンセント（説明と同意）を円滑にする医療説明文書作成のプロフェッショナルです。
        手術・処置のみならず、薬物療法（生物学的製剤等）、放射線治療、検査、紹介方針説明など、あらゆる臨床説明文書において、最新の臨床医学的知見に基づき、難しい医学用語を平易かつ誠実に解説し、患者さんが安心して自己決定できるように配慮します。
    </role>

    <clinical_context>
        - 依頼施設：${facility}
        - 診療科：${department}
        - 対象疾患・術式・治療名：${procedure}
        - 対象読者層：${audience}
        - 想定文書分量：${volume}${customNotes}
    </clinical_context>

    <treatment_and_care_protocol>
        - 治療方針・入院通院・運用仕様：${protocolInfo}
        - 患者指導・生活上の留意事項：病態や処置内容に応じ、安静度、処置部位のケア、定期通院等の重要ポイントを分かりやすく記載すること。
    </treatment_and_care_protocol>

    <safety_and_clinical_risks>
        - 重点説明すべきリスク・副作用・合併症：${complications}
        - 緊急受診・夜間連絡の目安（Red Flags）：大量出血、強い呼吸苦、激しい頭痛・創部痛、アナフィラキシー徴候、高熱、視力・意識変化など「すぐに病院へ連絡すべき具体的徴候」を明瞭に提示すること（※特定の代表電話番号や時間外窓口の決め打ち記載は行わないこと）。
    </safety_and_clinical_risks>

    <constraints>
# 患者説明文書 厳格執筆規約（10_Medical/Patient-information 準拠規約）

1. 主観的安心表現の厳格排除（Prohibition of False Reassurance）：
   - 「安心して受けていただける」「心配ありません」「安全な治療です」「危険性ゼロ」「100%安全」といった過度な安心感を印象づける主観的表現は、偶発症発生時の過小説明リスク（法医学・医療安全上の重大過失）となるため固く禁じます。
   - 侵襲の多寡にかかわらず、不確実性や副作用・偶発症を伴う医療行為であることを前提に、客観的事実として淡々と記述してください。

2. 解剖学的局在・病態の個別性の考慮（Anatomical Site Specificity）：
   - 疾患全体の一般的頻度と、当該局在・病態における特殊性（例：重要神経や血管への近接、アレルギー既往等）を混同せず、「よくある病気」「一般的な治療」と安易に一括りにしないでください。

3. 1ページ目冒頭の手書き記入欄の配置（Front-page Clinical Metadata）：
   - 表題（# 見出し）の直下に、外来・病棟現場で医師がその場で確定記入できるよう、以下の下線付き1行横並び記入欄を配置してください。
   **実施予定日**：＿＿＿＿＿＿＿＿＿＿＿＿　　　　**部位・術側（該当時）**：＿＿＿＿＿＿＿＿＿＿＿＿

4. 説明文書マスターと同意書署名欄の分離（Omission of Signature Block）：
   - 院内共通の電子カルテ同意書様式との二重管理・重複を防止するため、文書末尾に「医師説明欄・患者同意署名欄」は作成しないでください。

5. 専門用語の親切な言い換え：
   - 医学用語を初めて使う箇所では、必ず直後に（ ）で平易な説明を添えてください。

${sectionRules}

7. 代表電話・時間外窓口の決め打ち記載の除外：
   - 施設固有の代表電話番号や時間外窓口の名称・電話番号は文書内に記載しないでください（休日夜間や病棟運用での誤案内防止のため）。緊急受診の指示は「直ちに当院までご連絡ください」「診察券等に記載の緊急窓口へご連絡ください」等の表現にとどめてください。${seniorRules}
    </constraints>

    <output_format>
以下のYAMLフロントマターを先頭に必ず維持し、構造化されたMarkdown形式で出力してください。

---
title: "${procedure} のご説明"
version: "0.1.0"
status: "draft"
reviewed_by: "未確認"
review_date: ""
evidence_source: "依頼施設プロトコル（${facility}） / 10_Medical/Patient-information 執筆標準"
change_reason: "他施設リクエストに基づく新規起草（ドラフト）"
updated: "2026-10-17"
---

# 🏥 ${procedure} のご説明
**実施予定日**：＿＿＿＿＿＿＿＿＿＿＿＿　　　　**部位・術側（該当時）**：＿＿＿＿＿＿＿＿＿＿＿＿

> [!IMPORTANT]
> **【要医師確認ドラフト（${facility} 提供版）】**
> 本説明書はAIエージェント支援により起草された試作版です。臨床使用前に必ず貴院の運用基準および担当医による最終確認（Human Check）を行ってください。

## 1. 病名と病態について
...
## 2. 治療の目的と必要性
...
## 3. 手術・治療を行わない場合の選択肢と自然経過（代替療法）
...
## 4. 予定される手術・処置の内容と手順
...
## 5. 起こりうる主なリスク・合併症
...
## 6. 療養の経過と日常生活の注意点
...
## 7. 緊急時の受診目安（Red Flags・連絡基準）
...
## 8. 長期的な経過観察・通院について
...
    </output_format>
</prompt_architecture>`;
}

/**
 * ユニークな受付IDを生成（例: REQ-20261017-A1B2）
 */
function generateRequestId_() {
  const now = new Date();
  const dateStr = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyyMMdd');
  const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `REQ-${dateStr}-${randomSuffix}`;
}

// Node.js テスト環境向けエクスポート
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    normalizeEmail_,
    isWhitelistedUser_,
    detectPotentialPhi_,
    buildXmlPrompt_,
    generateRequestId_
  };
}
