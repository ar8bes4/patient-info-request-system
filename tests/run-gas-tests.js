#!/usr/bin/env node
/**
 * GAS純粋ロジック単体テストスイート (Node.js)
 * PromptBuilder.gs のホワイトリスト照合、PHI検知、XMLプロンプト生成を検証する
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// GAS環境のUtilities.formatDateダミー実装
global.Utilities = {
  formatDate: function(date, tz, fmt) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    if (fmt === 'yyyyMMdd') return `${y}${m}${d}`;
    return `${y}-${m}-${d}`;
  }
};

const promptBuilderPath = path.resolve(__dirname, '../src/PromptBuilder.gs');
const promptBuilder = require(promptBuilderPath);

console.log('\x1b[36m=== 1. ホワイトリスト判定テスト ===\x1b[0m');
const mockWhitelist = [
  { email: 'doctor1' + '@' + 'mock-test.internal', doctorName: '山田 太郎', facility: '県立総合病院', department: '耳鼻咽喉科', enabled: true },
  { email: 'doctor2' + '@' + 'mock-test.internal', doctorName: '佐藤 花子', facility: '佐藤クリニック', department: '小児耳鼻科', enabled: 'TRUE' },
  { email: 'inactive' + '@' + 'mock-test.internal', doctorName: '無効 医師', facility: '休止病院', department: '耳鼻科', enabled: false },
  { email: 'inactive2' + '@' + 'mock-test.internal', doctorName: '無効 医師2', facility: '休止病院2', department: '耳鼻科', enabled: 'FALSE' }
];

// テスト1-1: 正常許可
const res1 = promptBuilder.isWhitelistedUser_('doctor1' + '@' + 'mock-test.internal', mockWhitelist);
assert(res1 !== null, 'doctor1 は許可されるべき');
assert.strictEqual(res1.doctorName, '山田 太郎');
assert.strictEqual(res1.department, '耳鼻咽喉科');
console.log('  ✔ 登録メールアドレスの一致・診療科情報取得確認: PASS');

// テスト1-2: 大文字混じり・前後に空白
const res2 = promptBuilder.isWhitelistedUser_('  Doctor2' + '@' + 'Mock-Test.INTERNAL  ', mockWhitelist);
assert(res2 !== null, '大文字・空白付きでも正規化されて許可されるべき');
assert.strictEqual(res2.facility, '佐藤クリニック');
assert.strictEqual(res2.department, '小児耳鼻科');
console.log('  ✔ メールアドレスの大文字・空白正規化: PASS');

// テスト1-3: 未登録アドレス
const res3 = promptBuilder.isWhitelistedUser_('unknown' + '@' + 'random-test.internal', mockWhitelist);
assert.strictEqual(res3, null, '未登録アドレスは拒否されるべき');
console.log('  ✔ 未登録メールアドレスの拒否: PASS');

// テスト1-4: 無効化アドレス (enabled: false / 'FALSE')
const res4 = promptBuilder.isWhitelistedUser_('inactive' + '@' + 'mock-test.internal', mockWhitelist);
const res5 = promptBuilder.isWhitelistedUser_('inactive2' + '@' + 'mock-test.internal', mockWhitelist);
assert.strictEqual(res4, null, 'enabled: false は拒否されるべき');
assert.strictEqual(res5, null, 'enabled: FALSE は拒否されるべき');
console.log('  ✔ 無効化アカウント（enabled=false）の拒否: PASS');

console.log('\n\x1b[36m=== 2. PHI（個人健康情報）フィルタ検査テスト ===\x1b[0m');

// テスト2-1: 正常な術式・臨床指示（PHIなし）
const cleanText = [
  '好酸球性副鼻腔炎に対する内視鏡下副鼻腔手術(ESS)',
  '術後1ヶ月間は強く鼻をかまないこと',
  '洗髪は術後翌日から可能、抜糸は不要'
];
const phiClean = promptBuilder.detectPotentialPhi_(cleanText);
assert.strictEqual(phiClean.length, 0, 'PHIが含まれない場合は違反0件');
console.log('  ✔ 正常な臨床テキストの通過: PASS');

// テスト2-2: 具体的な手術日・生年月日パターンの検知
const phiDateText = ['手術日: 2026年11月5日にお願いします'];
const phiDateViolations = promptBuilder.detectPotentialPhi_(phiDateText);
assert(phiDateViolations.length > 0, '日付パターンが検知されるべき');
console.log('  ✔ 具体的手術日パターンの検知・遮断: PASS');

// テスト2-3: 患者敬称パターンの検知
const phiNameText = ['田中花子様の手術説明書です'];
const phiNameViolations = promptBuilder.detectPotentialPhi_(phiNameText);
assert(phiNameViolations.length > 0, '患者敬称が検知されるべき');
console.log('  ✔ 患者氏名・敬称パターンの検知・遮断: PASS');

// テスト2-4: カルテIDパターンの検知
const phiIdText = ['カルテ番号: 12345678 の患者'];
const phiIdViolations = promptBuilder.detectPotentialPhi_(phiIdText);
assert(phiIdViolations.length > 0, 'カルテ番号が検知されるべき');
console.log('  ✔ カルテ番号パターンの検知・遮断: PASS');

// テスト2-5: 電話番号パターンの検知
const phiPhoneText = ['連絡先: ' + '090' + '-1234' + '-5678'];
const phiPhoneViolations = promptBuilder.detectPotentialPhi_(phiPhoneText);
assert(phiPhoneViolations.length > 0, '電話番号が検知されるべき');
console.log('  ✔ 電話番号パターンの検知・遮断: PASS');

console.log('\n\x1b[36m=== 3. XML構造化プロンプト生成テスト ===\x1b[0m');
const sampleRequest = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../config/sample_request.json'), 'utf8')
);

const xmlPrompt = promptBuilder.buildXmlPrompt_(sampleRequest);

// 必須タグの存在確認
assert(xmlPrompt.includes('<prompt_architecture>'), '<prompt_architecture> が存在する');
assert(xmlPrompt.includes('<role>'), '<role> が存在する');
assert(xmlPrompt.includes('<clinical_context>'), '<clinical_context> が存在する');
assert(xmlPrompt.includes('<treatment_and_care_protocol>'), '<treatment_and_care_protocol> が存在する');
assert(xmlPrompt.includes('<safety_and_clinical_risks>'), '<safety_and_clinical_risks> が存在する');
assert(xmlPrompt.includes('<constraints>'), '<constraints> が存在する');
assert(xmlPrompt.includes('<output_format>'), '<output_format> が存在する');

// 臨床規約項目の含有確認
assert(xmlPrompt.includes('主観的安心表現の厳格排除'), '安心表現の禁止規約が含まれている');
assert(xmlPrompt.includes('解剖学的局在・病態の個別性の考慮'), '解剖学的局在の個別性規約が含まれている');
assert(xmlPrompt.includes('**実施予定日**：＿＿＿＿＿＿＿＿＿＿＿＿'), '1ページ目手書き記入欄の規約が含まれている');
assert(xmlPrompt.includes('同意書署名欄の分離'), '署名欄分離の規約が含まれている');

// 入力データの反映確認
assert(xmlPrompt.includes('県立総合病院'), '施設名が反映されている');
assert(xmlPrompt.includes('診療科：耳鼻咽喉科'), '診療科が反映されている');
assert(xmlPrompt.includes('好酸球性副鼻腔炎に対する内視鏡下副鼻腔手術(ESS)'), '術式名が反映されている');
assert(xmlPrompt.includes('ハナクリーン'), 'カスタム補足指示が反映されている');
assert(xmlPrompt.includes('標準8セクション構成の遵守'), '詳細モードでは標準8セクション構成が展開される');
console.log('  ✔ XML構造化プロンプト（詳細モード）の整合性・必須タグ・規約展開: PASS');

// テスト3-2: 簡潔（要点サマリー・外来処置向け）モードの検証
const compactRequest = Object.assign({}, sampleRequest, {
  volumeLabel: '簡潔（要点サマリー・外来処置向け）',
  targetAudienceLabel: '高齢者・一般向け（非常に平易・大きな文字想定）'
});
const compactXml = promptBuilder.buildXmlPrompt_(compactRequest);
assert(compactXml.includes('要点4セクション構成の遵守'), '簡潔モードでは要点4セクション構成が展開される');
assert(compactXml.includes('代替療法の省略'), '簡潔モードでは代替療法の省略規約が含まれる');
assert(compactXml.includes('高齢者・一般向け（視覚配慮）特例優先ルール'), '高齢者向け特例優先ルールが含まれる');
assert(compactXml.includes('複数ページ（2ページ以上）に跨ることを完全に許容'), '枚数超過許容ルールが含まれる');
console.log('  ✔ XML構造化プロンプト（簡潔モード＆高齢者特例）の動的切り替え検証: PASS');

// テスト3-3: 他科展開（消化器外科・眼科等）の専門医ロール動的切替検証
const surgeryRequest = Object.assign({}, sampleRequest, {
  department: '消化器外科',
  procedureName: '腹腔鏡下胆嚢摘出術'
});
const surgeryXml = promptBuilder.buildXmlPrompt_(surgeryRequest);
assert(surgeryXml.includes('あなたは消化器外科の熟練専門医であり'), '消化器外科専門医ロールへ動的に切り替わる');
assert(surgeryXml.includes('診療科：消化器外科'), '診療科に消化器外科が反映される');
assert(surgeryXml.includes('腹腔鏡下胆嚢摘出術'), '対象術式が反映される');
console.log('  ✔ XML構造化プロンプト（他科展開・専門医動的切替）の検証: PASS');

console.log('\n\x1b[36m=== 4. 純粋ロジック・HTMLビューアー回帰テスト (SetupAndHandler.gs + ViewerHtml.gs) ===\x1b[0m');
const vm = require('vm');
const gasCtx = vm.createContext({
  console,
  Utilities: global.Utilities
});
for (const rel of ['../src/Config.gs', '../src/PromptBuilder.gs', '../src/SetupAndHandler.gs', '../src/ViewerHtml.gs']) {
  const fullPath = path.resolve(__dirname, rel);
  vm.runInContext(fs.readFileSync(fullPath, 'utf8'), gasCtx, { filename: rel });
}

// 4-1: escapeHtml_
assert.strictEqual(gasCtx.escapeHtml_(''), '');
assert.strictEqual(gasCtx.escapeHtml_(null), '');
assert.strictEqual(
  gasCtx.escapeHtml_(`<script>"&'</script>`),
  '&lt;script&gt;&quot;&amp;&#039;&lt;/script&gt;',
  'escapeHtml_ はHTML特殊文字をすべてエスケープする'
);
console.log('  ✔ escapeHtml_ 特殊文字エスケープ検証: PASS');

// 4-2: sanitizeSheetCell_
assert.strictEqual(gasCtx.sanitizeSheetCell_(null), '');
assert.strictEqual(gasCtx.sanitizeSheetCell_('=CMD()'), "'=CMD()");
assert.strictEqual(gasCtx.sanitizeSheetCell_('+123'), "'+123");
assert.strictEqual(gasCtx.sanitizeSheetCell_('-123'), "'-123");
assert.strictEqual(gasCtx.sanitizeSheetCell_('@SUM(A1)'), "'@SUM(A1)");
assert.strictEqual(gasCtx.sanitizeSheetCell_('\tTAB'), "'\tTAB");
assert.strictEqual(gasCtx.sanitizeSheetCell_('通常の日本語テキスト'), '通常の日本語テキスト');
console.log('  ✔ sanitizeSheetCell_ 数式インジェクション防止検証: PASS');

// 4-3: buildDeliveryEmailBody_
const bodyDedup = gasCtx.buildDeliveryEmailBody_(
  '鼓室形成術',
  '山田 太郎',
  '県立総合病院 耳鼻咽喉科',
  'REQ-20261221-TEST',
  'REQ-20261221-TEST_doc.docx',
  '耳鼻咽喉科'
);
assert(bodyDedup.includes('（県立総合病院 耳鼻咽喉科）'), '施設名に診療科が含まれる場合は重複付与しない');
assert(bodyDedup.includes('受付ID: REQ-20261221-TEST'), '受付IDが含まれる');
assert(bodyDedup.includes('Human Check'), 'Human Check免責文言が含まれる');
const bodyWithDept = gasCtx.buildDeliveryEmailBody_(
  '鼓室形成術',
  '山田 太郎',
  '県立総合病院',
  'REQ-20261221-TEST',
  'REQ-20261221-TEST_doc.docx',
  '耳鼻咽喉科'
);
assert(bodyWithDept.includes('（県立総合病院 耳鼻咽喉科）'), '施設名に診療科が含まれない場合は診療科を補完する');
console.log('  ✔ buildDeliveryEmailBody_ 本文・診療科重複抑止・免責検証: PASS');

// 4-4: buildPromptNotFoundHtml_
const notFoundHtml = gasCtx.buildPromptNotFoundHtml_('未検出<script>alert(1)</script>');
assert(notFoundHtml.includes('<!DOCTYPE html>'), 'エラーHTMLが出力される');
assert(notFoundHtml.includes('未検出&lt;script&gt;alert(1)&lt;/script&gt;'), 'エラーメッセージがエスケープされる');
assert(!notFoundHtml.includes('<script>alert(1)</script>'), '生のscriptタグが埋め込まれない');
console.log('  ✔ buildPromptNotFoundHtml_ XSS防御・HTML検証: PASS');

// 4-5: buildJsonViewerHtml_ & buildPromptViewerHtml_
const jsonViewerHtml = gasCtx.buildJsonViewerHtml_(sampleRequest);
assert(jsonViewerHtml.includes('<!DOCTYPE html>'));
assert(jsonViewerHtml.includes(sampleRequest.requestId), 'JSONビューアーにrequestIdが含まれる');
assert(jsonViewerHtml.includes(sampleRequest.procedureName), 'JSONビューアーに術式名が含まれる');
assert(jsonViewerHtml.includes('_deliverables/patient-info-request-system/'), 'deliverablePath案内が含まれる');
assert(jsonViewerHtml.includes('google.script.run'), 'GAS下書き作成呼び出し配線が含まれる');

const promptViewerHtml = gasCtx.buildPromptViewerHtml_(sampleRequest, xmlPrompt);
assert(promptViewerHtml.includes('<!DOCTYPE html>'));
assert(promptViewerHtml.includes(sampleRequest.requestId), 'プロンプトビューアーにrequestIdが含まれる');
assert(promptViewerHtml.includes('copyPrompt'), 'コピー機能が含まれる');
assert(promptViewerHtml.includes('PROMPT_TEXT'), 'PROMPT_TEXT埋め込みが含まれる');
assert(promptViewerHtml.includes(vm.runInContext('APP_CONFIG.APP_VERSION', gasCtx)), 'アプリバージョンが含まれる');

const xssRequest = Object.assign({}, sampleRequest, {
  requestId: 'REQ-XSS-TEST',
  procedureName: '<img src=x onerror=alert(1)>'
});
const xssJsonHtml = gasCtx.buildJsonViewerHtml_(xssRequest);
const xssBodyOnly = xssJsonHtml.replace(/<script>[\s\S]*?<\/script>/g, '');
assert(!xssBodyOnly.includes('<img src=x onerror=alert(1)>'), '術式名XSSがHTML本文に生出力されない');
assert(xssBodyOnly.includes('&lt;img src=x onerror=alert(1)&gt;'), '術式名XSSがHTML本文でエスケープされる');
console.log('  ✔ buildJsonViewerHtml_ / buildPromptViewerHtml_ 出力・XSS検証: PASS');

console.log('\n\x1b[32m=== すべてのGAS純粋ロジック単体テストに合格しました！ ===\x1b[0m');
