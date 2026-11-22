/**
 * システムセットアップ、トリガーハンドラー、および配信管理
 */


/**
 * 過去に生成されたフォーム・シート・フォルダの完全クリーンアップ
 * プロパティストアのIDだけでなく、名称完全一致でDrive上の既存ファイルを検索してゴミ箱へ移動（途中クラッシュ時の孤立重複も一掃）
 */
function cleanUpOldFiles_() {
  const prop = PropertiesService.getScriptProperties();
  const oldFormId = prop.getProperty('FORM_ID');
  const oldSsId = prop.getProperty('SPREADSHEET_ID');
  const oldFolderId = prop.getProperty('DRIVE_FOLDER_ID');
  if (oldFormId) {
    try { DriveApp.getFileById(oldFormId).setTrashed(true); } catch (e) {}
  }
  if (oldSsId) {
    try { DriveApp.getFileById(oldSsId).setTrashed(true); } catch (e) {}
  }
  if (oldFolderId) {
    try { DriveApp.getFolderById(oldFolderId).setTrashed(true); } catch (e) {}
  }

  // 名称照合による完全クリーンアップ（前回が途中で失敗しID未保存だった場合でも重複を確実に防止）
  trashAllFilesByName_(APP_CONFIG.FORM_TITLE);
  trashAllFilesByName_(APP_CONFIG.SPREADSHEET_TITLE);
  trashAllFoldersByName_(APP_CONFIG.DRIVE_FOLDER_NAME);
}

function trashAllFilesByName_(name) {
  try {
    const iter = DriveApp.getFilesByName(name);
    while (iter.hasNext()) {
      iter.next().setTrashed(true);
    }
  } catch (e) {
    Logger.log(`ファイル一括クリーンアップ警告 (${name}): ${e.toString()}`);
  }
}

function trashAllFoldersByName_(name) {
  try {
    const iter = DriveApp.getFoldersByName(name);
    while (iter.hasNext()) {
      iter.next().setTrashed(true);
    }
  } catch (e) {
    Logger.log(`フォルダ一括クリーンアップ警告 (${name}): ${e.toString()}`);
  }
}

/**
 * 【重複整理専用関数】
 * すでに重複作成されてしまったGoogle Drive上のフォーム・シート・フォルダを検索し、
 * 最新の1組だけを残して古い重複ファイルをすべてゴミ箱へ移動します。
 * （GASエディタの関数選択から本関数を選んで「実行」をクリックしてください）
 */
function cleanUpDuplicateFiles() {
  Logger.log('=== 重複ファイル整理（最新1組の保持＆旧版ゴミ箱移動）開始 ===');
  const prop = PropertiesService.getScriptProperties();

  // 1. フォームの重複整理
  const keptForm = keepLatestFileAndTrashOthers_(APP_CONFIG.FORM_TITLE);
  if (keptForm) {
    prop.setProperty('FORM_ID', keptForm.getId());
    Logger.log(`【保持】フォーム: ${keptForm.getName()} (ID: ${keptForm.getId()}, 更新日時: ${keptForm.getLastUpdated()})`);
  }

  // 2. スプレッドシートの重複整理
  const keptSs = keepLatestFileAndTrashOthers_(APP_CONFIG.SPREADSHEET_TITLE);
  if (keptSs) {
    prop.setProperty('SPREADSHEET_ID', keptSs.getId());
    Logger.log(`【保持】スプレッドシート: ${keptSs.getName()} (ID: ${keptSs.getId()}, 更新日時: ${keptSs.getLastUpdated()})`);
  }

  // 3. Driveフォルダの重複整理
  const keptFolder = keepLatestFolderAndTrashOthers_(APP_CONFIG.DRIVE_FOLDER_NAME);
  if (keptFolder) {
    prop.setProperty('DRIVE_FOLDER_ID', keptFolder.getId());
    prop.setProperty('DRIVE_FOLDER_URL', keptFolder.getUrl());
    Logger.log(`【保持】保管フォルダ: ${keptFolder.getName()} (ID: ${keptFolder.getId()}, 更新日時: ${keptFolder.getLastUpdated()})`);
  }

  Logger.log('=== 重複ファイルの整理が完了しました ===');
}

/**
 * 既存フォームのメールアドレス収集を「手動入力」から「Googleログイン認証済み（Verified）」に一発変更する
 * （フォームを再作成せずに、手動入力欄だけを消去したい場合に実行してください）
 */
function updateExistingFormToVerifiedEmail() {
  const prop = PropertiesService.getScriptProperties();
  let formId = prop.getProperty('FORM_ID');
  
  if (!formId) {
    const iter = DriveApp.getFilesByName(APP_CONFIG.FORM_TITLE);
    if (iter.hasNext()) {
      formId = iter.next().getId();
    }
  }
  
  if (!formId) {
    Logger.log('エラー: フォームが見つかりませんでした。');
    return;
  }
  
  const form = FormApp.openById(formId);
  form.setCollectEmail(true);
  try {
    if (FormApp.EmailCollectionType && FormApp.EmailCollectionType.VERIFIED) {
      form.setEmailCollectionType(FormApp.EmailCollectionType.VERIFIED);
      Logger.log(`【成功】フォーム(${form.getTitle()})のメール収集タイプを「確認済み(VERIFIED)」に更新しました！`);
      Logger.log('回答画面を手動で再読込すると、メールアドレスの入力欄が消滅しています。');
    } else {
      Logger.log('注意: フォーム編集画面の「設定」>「回答」>「メールアドレスを収集する」を「確認済み」に手動で変更してください。');
    }
  } catch (e) {
    Logger.log(`設定エラー: ${e.toString()}`);
  }
}

/**
 * 既存のGoogleフォームの設問7（同意チェック）を医療安全・免責・研究利用包括版に更新するマイグレーション関数
 */
function updateConsentQuestionInExistingForm() {
  const prop = PropertiesService.getScriptProperties();
  let formId = prop.getProperty('FORM_ID');
  let form = null;

  if (formId) {
    try {
      form = FormApp.openById(formId);
    } catch (e) {
      Logger.log('FORM_ID によるフォーム取得失敗: ' + e.toString());
    }
  }

  // プロパティで見つからない場合は名称でDrive内を探索
  if (!form) {
    try {
      const iter = DriveApp.getFilesByName(APP_CONFIG.FORM_TITLE);
      while (iter.hasNext()) {
        const file = iter.next();
        if (!file.isTrashed()) {
          form = FormApp.openById(file.getId());
          prop.setProperty('FORM_ID', file.getId());
          break;
        }
      }
    } catch (e) {
      Logger.log('名称検索によるフォーム取得失敗: ' + e.toString());
    }
  }

  if (!form) {
    Logger.log('エラー: 対象のGoogleフォームが見つかりませんでした。');
    return;
  }

  const items = form.getItems(FormApp.ItemType.CHECKBOX);
  let updated = false;

  const newTitle = '【重要確認】医療安全・免責事項および個人健康情報（PHI）除外への同意';
  const newHelp = 
    '1. 【個人健康情報の除外】本フォームに特定の患者氏名、カルテ番号、生年月日、具体的な手術・受診予定日等の個人健康情報（PHI）を含めていないことを確認しました。\n' +
    '2. 【医師の最終確認責任・免責】提供されるプロンプトおよびWord文書はAI支援による試作ドラフト（叩き台）であり、医学的正確性や自施設適合性を保証するものではありません。臨床使用にあたっては必ず担当医ご自身の責任において確認・修正・承認を行うものとし、運営者は使用に伴う一切の責任を負いません。\n' +
    '3. 【提供体制（ベストエフォート）】Word文書の後送（トラックB）は試験的な無償提供であり、納期や全件対応を保証するものではありません。お急ぎの場合は即時提供のプロンプト（トラックA）をご活用ください。\n' +
    '4. 【データの取り扱い・研究利用】ご入力いただいた情報および利用実績は、本システムの運用・改善、および個人・患者を特定しない統計的な学術研究・学会発表等に利用される場合があります。生成文書は貴院内において自由に改変・使用いただけます。\n' +
    '5. 【取り扱う情報の範囲】保持する情報は「Googleアカウント」「事前登録された医師属性（氏名・施設・科）」「入力された一般的な臨床希望条件」のみです。患者個人情報（PHI）、パスワード、個人電話番号等は一切収集・保持いたしません。';
  const newChoices = ['上記のすべての事項（PHI除外、担当医による最終確認責任、免責事項、提供条件、データ取り扱い・プライバシー方針）を確認し、同意の上で作成を依頼します'];

  for (let i = 0; i < items.length; i++) {
    const cbItem = items[i].asCheckboxItem();
    const title = cbItem.getTitle();
    if (title.indexOf('重要確認') !== -1 || title.indexOf('PHI') !== -1 || title.indexOf('同意') !== -1) {
      cbItem.setTitle(newTitle);
      cbItem.setHelpText(newHelp);
      cbItem.setChoiceValues(newChoices);
      cbItem.setRequired(true);
      updated = true;
      Logger.log(`【成功】既存フォーム（${form.getTitle()}）の同意設問を包括版に更新しました！`);
      break;
    }
  }

  if (!updated) {
    const newItem = form.addCheckboxItem();
    newItem.setTitle(newTitle);
    newItem.setHelpText(newHelp);
    newItem.setChoiceValues(newChoices);
    newItem.setRequired(true);
    Logger.log(`【新規追加】フォーム末尾に包括的同意設問を追加しました！`);
  }
}

/**
 * 既存のGoogleフォームの設問4（分量・詳しさ）を「簡潔／詳細」へ更新するマイグレーション関数
 */
function updateVolumeQuestionInExistingForm() {
  const prop = PropertiesService.getScriptProperties();
  let formId = prop.getProperty('FORM_ID');
  let form = null;

  if (formId) {
    try { form = FormApp.openById(formId); } catch (e) {}
  }
  if (!form) {
    const iter = DriveApp.getFilesByName(APP_CONFIG.FORM_TITLE);
    while (iter.hasNext()) {
      const file = iter.next();
      if (!file.isTrashed()) {
        form = FormApp.openById(file.getId());
        prop.setProperty('FORM_ID', file.getId());
        break;
      }
    }
  }

  if (!form) {
    Logger.log('エラー: 対象のGoogleフォームが見つかりませんでした。');
    return;
  }

  const items = form.getItems(FormApp.ItemType.MULTIPLE_CHOICE);
  let updated = false;

  const newTitle = '文書の詳しさ・情報量（想定する説明深度）';
  const newHelp = '・簡潔：病態・手順・重要リスク・受診目安に絞ったコンパクト構成（代替療法等は省略）\n・詳細：代替療法や長期経過まで含め、しっかり自己決定を支援する完全網羅構成\n※高齢者向け（大きな文字想定）の場合は、視認性を最優先とするため紙面が複数枚に跨ることを許容します。';
  const newChoices = APP_CONFIG.VOLUMES.map(v => v.label);

  for (let i = 0; i < items.length; i++) {
    const mcItem = items[i].asMultipleChoiceItem();
    const title = mcItem.getTitle();
    if (title.indexOf('分量') !== -1 || title.indexOf('詳しさ') !== -1 || title.indexOf('情報量') !== -1) {
      mcItem.setTitle(newTitle);
      mcItem.setHelpText(newHelp);
      mcItem.setChoiceValues(newChoices);
      mcItem.setRequired(true);
      updated = true;
      Logger.log(`【成功】既存フォーム（${form.getTitle()}）の分量・詳しさ設問を「簡潔／詳細」に更新しました！`);
      break;
    }
  }

  if (!updated) {
    Logger.log('注意: 対象の設問が見つかりませんでした。');
  }
}

/**
 * 既存のホワイトリストシートの所属施設名右隣（D列）に「診療科名」列を自動挿入・初期化するマイグレーション関数
 * （スプレッドシートを作り直さずに、現在のシートのまま診療科列を追加したい場合に実行してください）
 */
function addDepartmentColumnToWhitelist() {
  const prop = PropertiesService.getScriptProperties();
  const ssId = prop.getProperty('SPREADSHEET_ID');
  if (!ssId) {
    Logger.log('エラー: スプレッドシートIDが見つかりません。');
    return;
  }
  const ss = SpreadsheetApp.openById(ssId);
  const wlSheet = ss.getSheetByName('ホワイトリスト');
  if (!wlSheet) {
    Logger.log('エラー: ホワイトリストシートが見つかりません。');
    return;
  }

  const header = wlSheet.getRange(1, 1, 1, Math.max(wlSheet.getLastColumn(), 5)).getValues()[0];
  if (header[3] === '診療科名') {
    Logger.log('【確認】既にD列は「診療科名」になっています。更新は不要です。');
    return;
  }

  // C列（ご所属施設名）の右隣に1列挿入（新しいD列）
  wlSheet.insertColumnAfter(3);
  wlSheet.getRange('D1').setValue('診療科名')
    .setFontWeight('bold').setBackground('#1A365D').setFontColor('#FFFFFF');
  
  // 既存データ行にデフォルトで「耳鼻咽喉科」を入力
  const lastRow = wlSheet.getLastRow();
  if (lastRow >= 2) {
    const defaultDeps = [];
    for (let r = 2; r <= lastRow; r++) {
      defaultDeps.push(['耳鼻咽喉科']);
    }
    wlSheet.getRange(2, 4, defaultDeps.length, 1).setValues(defaultDeps);
  }

  wlSheet.setColumnWidth(4, 140);
  Logger.log('【成功】ホワイトリストシートのD列に「診療科名」列を挿入し、耳鼻咽喉科を初期設定しました！');
}

/**
 * 同名ファイルのうち最新の1つを残して古いものをゴミ箱へ移動
 */
function keepLatestFileAndTrashOthers_(name) {
  const files = [];
  const iter = DriveApp.getFilesByName(name);
  while (iter.hasNext()) {
    files.push(iter.next());
  }

  if (files.length <= 1) {
    return files[0] || null;
  }

  // 更新日時降順でソート（先頭が最新）
  files.sort(function(a, b) {
    return b.getLastUpdated().getTime() - a.getLastUpdated().getTime();
  });
  const keep = files[0];

  for (let i = 1; i < files.length; i++) {
    Logger.log(`【ゴミ箱移動】重複ファイル: ${files[i].getName()} (ID: ${files[i].getId()}, 更新日時: ${files[i].getLastUpdated()})`);
    try {
      files[i].setTrashed(true);
    } catch (e) {
      Logger.log(`ゴミ箱移動エラー: ${e.toString()}`);
    }
  }
  return keep;
}

/**
 * 同名フォルダのうち最新の1つを残して古いものをゴミ箱へ移動
 */
function keepLatestFolderAndTrashOthers_(name) {
  const folders = [];
  const iter = DriveApp.getFoldersByName(name);
  while (iter.hasNext()) {
    folders.push(iter.next());
  }

  if (folders.length <= 1) {
    return folders[0] || null;
  }

  folders.sort(function(a, b) {
    return b.getLastUpdated().getTime() - a.getLastUpdated().getTime();
  });
  const keep = folders[0];

  for (let i = 1; i < folders.length; i++) {
    Logger.log(`【ゴミ箱移動】重複フォルダ: ${folders[i].getName()} (ID: ${folders[i].getId()}, 更新日時: ${folders[i].getLastUpdated()})`);
    try {
      folders[i].setTrashed(true);
    } catch (e) {
      Logger.log(`ゴミ箱移動エラー: ${e.toString()}`);
    }
  }
  return keep;
}

/**
 * フォーム・スプレッドシート・Driveフォルダ・トリガーを一括自動生成するセットアップ関数
 */
function setupRequestSystem() {
  Logger.log('=== 手術説明書リクエスト受付システム セットアップ開始 ===');
  
  // 前回実行時の旧ファイルをゴミ箱へ移動して重複を防止（名前検索で確実に一掃）
  cleanUpOldFiles_();

  const prop = PropertiesService.getScriptProperties();

  // 1. Googleフォームの新規作成
  const form = FormApp.create(APP_CONFIG.FORM_TITLE);
  prop.setProperty('FORM_ID', form.getId());
  form.setDescription(
    '本フォームは、耳鼻咽喉科・頭頸部外科の手術・処置説明文書（患者・ご家族向けインフォームド・コンセント支援資料）の作成依頼フォームです。\n\n' +
    '【利用対象】事前に登録された共同研究・パイロット協力医師限定（Googleログイン必須）\n' +
    '【提供形態（デュアルトラック）】\n' +
    '　① 即時返却：送信後、精緻なXML構造化プロンプトを自動返信（ご自身のAIで即座に試行可能）\n' +
    '　② 後日返送：当方の検証スクリプト・A4印刷自動組版パイプラインを通したWord（.docx）ファイルを後送\n\n' +
    '⚠️【医療安全・重要注意事項】\n' +
    '特定の患者氏名、カルテ番号、生年月日、具体的な手術予定日などの個人健康情報（PHI）は絶対に入力しないでください。本システムは施設標準の定型説明文書（レディメイド資料）の作成専用です。'
  );
  
  // Googleアカウントによるログインおよび認証済みメールアドレス収集（手動入力不要のVerified設定）
  form.setCollectEmail(true);
  try {
    if (FormApp.EmailCollectionType && FormApp.EmailCollectionType.VERIFIED) {
      form.setEmailCollectionType(FormApp.EmailCollectionType.VERIFIED);
    }
  } catch (e) {
    Logger.log('setEmailCollectionType setting: ' + e.toString());
  }
  form.setShowLinkToRespondAgain(false);

  // 設問1: 作成を希望する説明文書の内容・対象（必須・自由記述）
  form.addParagraphTextItem()
    .setTitle('作成を希望する説明文書の内容・対象')
    .setHelpText(
      '作成したい手術・処置・検査・治療説明書を自由にご記入ください。麻酔方式や入院期間等の付帯条件も含めて構いません。\n' +
      '（記入例：局所麻酔で鼓膜再生療法、全身麻酔で扁桃摘出術［入院期間6泊7日］、末梢性顔面神経麻痺の病状説明書、難治性副鼻腔炎へのデュピクセント自己注射導入説明書 など）'
    )
    .setRequired(true);

  // 設問3: 対象読者層
  const audItem = form.addMultipleChoiceItem();
  audItem.setTitle('対象読者層（想定する説明レベル）')
    .setChoiceValues(APP_CONFIG.AUDIENCES.map(a => a.label))
    .setRequired(true);

  // 設問4: 文書の詳しさ・情報量
  const volItem = form.addMultipleChoiceItem();
  volItem.setTitle('文書の詳しさ・情報量（想定する説明深度）')
    .setHelpText('・簡潔：病態・手順・重要リスク・受診目安に絞ったコンパクト構成（代替療法等は省略）\n・詳細：代替療法や長期経過まで含め、しっかり自己決定を支援する完全網羅構成\n※高齢者向け（大きな文字想定）の場合は、視認性を最優先とするため紙面が複数枚に跨ることを許容します。')
    .setChoiceValues(APP_CONFIG.VOLUMES.map(v => v.label))
    .setRequired(true);

  // 設問5: 貴院での治療方針・入院通院・運用上の仕様（任意）
  form.addParagraphTextItem()
    .setTitle('貴院での治療方針・入院通院・運用上の留意事項（任意）')
    .setHelpText('例：外来通院での投与、3泊4日の入院、局所麻酔/全身麻酔、処置後の安静や生活制限、貴院独自プロトコルなど、反映したい仕様があればご記入ください（空欄の場合は標準的内容で作成します）。')
    .setRequired(false);

  // 設問6: 特に重点説明したいリスク・副作用・合併症（任意）
  form.addParagraphTextItem()
    .setTitle('特に重点説明したいリスク・副作用・合併症（任意）')
    .setHelpText('例：アナフィラキシー、皮疹、出血、神経麻痺、感染、再発、後遺症など、患者さんへ特に強調して伝えたいリスクがあればご記入ください。')
    .setRequired(false);

  // 設問7: 医療安全・免責・PHI除外・研究利用の包括的同意チェック
  form.addCheckboxItem()
    .setTitle('【重要確認】医療安全・免責事項および個人健康情報（PHI）除外への同意')
    .setHelpText(
      '1. 【個人健康情報の除外】本フォームに特定の患者氏名、カルテ番号、生年月日、具体的な手術・受診予定日等の個人健康情報（PHI）を含めていないことを確認しました。\n' +
      '2. 【医師の最終確認責任・免責】提供されるプロンプトおよびWord文書はAI支援による試作ドラフト（叩き台）であり、医学的正確性や自施設適合性を保証するものではありません。臨床使用にあたっては必ず担当医ご自身の責任において確認・修正・承認を行うものとし、運営者は使用に伴う一切の責任を負いません。\n' +
      '3. 【提供体制（ベストエフォート）】Word文書の後送（トラックB）は試験的な無償提供であり、納期や全件対応を保証するものではありません。お急ぎの場合は即時提供のプロンプト（トラックA）をご活用ください。\n' +
      '4. 【データの取り扱い・研究利用】ご入力いただいた情報および利用実績は、本システムの運用・改善、および個人・患者を特定しない統計的な学術研究・学会発表等に利用される場合があります。生成文書は貴院内において自由に改変・使用いただけます。\n' +
      '5. 【取り扱う情報の範囲】保持する情報は「Googleアカウント」「事前登録された医師属性（氏名・施設・科）」「入力された一般的な臨床希望条件」のみです。患者個人情報（PHI）、パスワード、個人電話番号等は一切収集・保持いたしません。'
    )
    .setChoiceValues(['上記のすべての事項（PHI除外、担当医による最終確認責任、免責事項、提供条件、データ取り扱い・プライバシー方針）を確認し、同意の上で作成を依頼します'])
    .setRequired(true);

  // 2. 回答集計用スプレッドシートの新規作成
  const ss = SpreadsheetApp.create(APP_CONFIG.SPREADSHEET_TITLE);
  prop.setProperty('SPREADSHEET_ID', ss.getId());
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());

  // 3. Google Drive 生成Word保管フォルダの作成
  const folder = DriveApp.createFolder(APP_CONFIG.DRIVE_FOLDER_NAME);
  prop.setProperty('DRIVE_FOLDER_ID', folder.getId());
  prop.setProperty('DRIVE_FOLDER_URL', folder.getUrl());

  // 4. スプレッドシート内の管理シート構築
  setupManagementSheets_(ss, folder.getUrl());
  prop.setProperty(APP_CONFIG.ADMIN_EMAIL_PROPERTY, Session.getEffectiveUser().getEmail());

  // 5. トリガーの登録（二重登録防止）
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(t => {
    if (t.getHandlerFunction() === 'onFormSubmit' || t.getHandlerFunction() === 'onOpen') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('onFormSubmit')
    .forForm(form)
    .onFormSubmit()
    .create();

  ScriptApp.newTrigger('onOpen')
    .forSpreadsheet(ss)
    .onOpen()
    .create();

  Logger.log('=== セットアップ完了 ===');
  Logger.log('【参加者用 フォームURL】:\n' + form.getPublishedUrl());
  Logger.log('【管理者用 フォーム編集URL】:\n' + form.getEditUrl());
  Logger.log('【管理者用 スプレッドシートURL】:\n' + ss.getUrl());
  Logger.log('【生成Word保管 DriveフォルダURL】:\n' + folder.getUrl());
}

/**
 * スプレッドシート内の管理シートを構築
 */
function setupManagementSheets_(ss, folderUrl) {
  // ホワイトリストシート
  let wlSheet = ss.getSheetByName('ホワイトリスト');
  if (!wlSheet) {
    wlSheet = ss.insertSheet('ホワイトリスト', 0);
  }
  wlSheet.getRange('A1:F1').setValues([['メールアドレス', '医師氏名', 'ご所属施設名', '診療科名', '有効フラグ', '備考']])
    .setFontWeight('bold').setBackground('#1A365D').setFontColor('#FFFFFF');
  
  // 初期行として現在の実行管理者とサンプル行を登録
  const adminEmail = Session.getEffectiveUser().getEmail();
  wlSheet.getRange('A2:F4').setValues([
    [adminEmail, '新村 大地', '磐田市立総合病院', '耳鼻咽喉科', 'TRUE', 'システム管理者'],
    ['doctor.sample1@hospital-a.jp', '山田 太郎', '県立総合病院', '耳鼻咽喉科', 'TRUE', '副鼻腔炎パイロット検証'],
    ['ent.suzuki@clinic-b.or.jp', '鈴木 一郎', 'すずき耳鼻咽喉科クリニック', '耳鼻咽喉科', 'TRUE', '日帰り手術パス検証']
  ]);
  wlSheet.setColumnWidth(1, 240);
  wlSheet.setColumnWidth(2, 130);
  wlSheet.setColumnWidth(3, 200);
  wlSheet.setColumnWidth(4, 140);
  wlSheet.setColumnWidth(5, 90);
  wlSheet.setColumnWidth(6, 200);

  // 依頼管理キューシート
  let queueSheet = ss.getSheetByName('依頼管理キュー');
  if (!queueSheet) {
    queueSheet = ss.insertSheet('依頼管理キュー', 1);
  }
  queueSheet.getRange('A1:J1').setValues([[
    '受付ID', '受付日時', 'ステータス', '依頼医氏名', '所属施設', 'メールアドレス', '対象術式', 'ローカル実行用JSON', '生成WordファイルDriveURL', '下書き作成日時'
  ]]).setFontWeight('bold').setBackground('#2B6CB0').setFontColor('#FFFFFF');
  queueSheet.setColumnWidth(1, 150);
  queueSheet.setColumnWidth(2, 140);
  queueSheet.setColumnWidth(3, 160);
  queueSheet.setColumnWidth(4, 110);
  queueSheet.setColumnWidth(5, 180);
  queueSheet.setColumnWidth(6, 200);
  queueSheet.setColumnWidth(7, 220);
  queueSheet.setColumnWidth(8, 250);
  queueSheet.setColumnWidth(9, 250);
  queueSheet.setColumnWidth(10, 140);

  // 集計ダッシュボードシート
  let dashSheet = ss.getSheetByName('集計ダッシュボード');
  if (!dashSheet) {
    dashSheet = ss.insertSheet('集計ダッシュボード', 2);
  }
  dashSheet.getRange('A1:D1').merge().setValue('【リアルタイム集計】手術説明書リクエスト受付状況')
    .setFontWeight('bold').setFontSize(14).setBackground('#2D3748').setFontColor('#FFFFFF');
  dashSheet.getRange('A3:B6').setValues([
    ['総リクエスト件数', '=COUNTA(\'依頼管理キュー\'!A2:A)'],
    ['XMLプロンプト返送済（Word生成待）', '=COUNTIF(\'依頼管理キュー\'!C2:C, "*Word生成待*")'],
    ['Word下書き作成・送付完了', '=COUNTIF(\'依頼管理キュー\'!C2:C, "*完了*")'],
    ['未登録・却下件数', '=COUNTIF(\'依頼管理キュー\'!C2:C, "*却下*")']
  ]).setFontWeight('bold');
  dashSheet.getRange('A8:B8').setValues([['生成Wordファイル保管場所', folderUrl]]);
  dashSheet.setColumnWidth(1, 260);
  dashSheet.setColumnWidth(2, 350);
}

/**
 * フォーム送信トリガーハンドラー
 */
function onFormSubmit(e) {
  try {
    const respondentEmail = normalizeEmail_(e.response.getRespondentEmail());
    const prop = PropertiesService.getScriptProperties();
    const ssId = prop.getProperty('SPREADSHEET_ID');
    const ss = SpreadsheetApp.openById(ssId);

    // 1. ホワイトリスト判定（ログイン済みメールアドレス照合）
    const wlSheet = ss.getSheetByName('ホワイトリスト');
    const wlData = wlSheet.getDataRange().getValues();
    const wlRows = [];
    const headerRow = wlData[0] || [];
    const hasDeptCol = (headerRow.length >= 6 && headerRow[3] === '診療科名');

    for (let r = 1; r < wlData.length; r++) {
      if (hasDeptCol) {
        wlRows.push({
          email: wlData[r][0],
          doctorName: wlData[r][1],
          facility: wlData[r][2],
          department: wlData[r][3] || '耳鼻咽喉科',
          enabled: wlData[r][4],
          notes: wlData[r][5]
        });
      } else {
        wlRows.push({
          email: wlData[r][0],
          doctorName: wlData[r][1],
          facility: wlData[r][2],
          department: '耳鼻咽喉科',
          enabled: wlData[r][3],
          notes: wlData[r][4]
        });
      }
    }

    const authUser = isWhitelistedUser_(respondentEmail, wlRows);
    const queueSheet = ss.getSheetByName('依頼管理キュー');
    const nowIso = Utilities.formatDate(new Date(), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX");
    const requestId = generateRequestId_();
    const doctorName = authUser ? authUser.doctorName : '先生';
    const facility = authUser ? authUser.facility : '未登録施設';
    const department = authUser ? (authUser.department || '耳鼻咽喉科') : '耳鼻咽喉科';

    const itemResponses = e.response.getItemResponses();
    let procedureSelection = '';
    let customProcedure = '';
    let audience = '';
    let volume = '';
    let treatmentProtocol = '';
    let complications = '';

    for (let i = 0; i < itemResponses.length; i++) {
      const title = itemResponses[i].getItem().getTitle();
      const val = itemResponses[i].getResponse();

      if (title.indexOf('作成を希望する説明文書') !== -1 || title.indexOf('対象術式') !== -1) procedureSelection = val;
      else if (title.indexOf('具体的な術式・疾患') !== -1) customProcedure = val;
      else if (title.indexOf('対象読者層') !== -1) audience = val;
      else if (title.indexOf('想定文書分量') !== -1) volume = val;
      else if (title.indexOf('治療方針・入院通院') !== -1) treatmentProtocol = val;
      else if (title.indexOf('重点説明したいリスク') !== -1 || title.indexOf('重点説明したい合併症') !== -1) complications = val;
    }

    const procedureName = (procedureSelection.indexOf('その他') !== -1 && customProcedure)
      ? customProcedure
      : (procedureSelection || customProcedure);

    if (!authUser) {
      Logger.log(`未登録アカウントからのリクエスト拒否: ${respondentEmail}`);
      queueSheet.appendRow([
        requestId, nowIso, '却下(未登録アカウント)', sanitizeSheetCell_(doctorName), sanitizeSheetCell_(facility), respondentEmail, sanitizeSheetCell_(procedureName), '', '', ''
      ]);

      GmailApp.sendEmail(
        respondentEmail,
        '【ご案内】説明文書作成システム 利用権限について',
        `${doctorName || '先生'}

お世話になっております。説明文書作成システム事務局です。

このたびは作成リクエストをお送りいただき誠にありがとうございます。
大変恐縮ながら、現在本システムは「事前登録いただいた共同研究・パイロット協力施設」に限定して稼働しております。
ご入力いただいたGoogleアカウント（${respondentEmail}）はホワイトリストに登録されておりません。

ご利用をご希望の場合は、当事務局（${getAdminEmail_()}）まで利用申請をお願い申し上げます。

--------------------------------------------------
説明文書作成システム 事務局
--------------------------------------------------`
      );
      return;
    }

    // 2. PHIフィルタ検査
    const phiErrors = detectPotentialPhi_([
      facility, doctorName, customProcedure, treatmentProtocol, complications
    ]);

    if (phiErrors.length > 0) {
      Logger.log(`PHI検知による保留: ${respondentEmail}`);
      queueSheet.appendRow([
        requestId, nowIso, '保留(PHI疑義検出)', sanitizeSheetCell_(doctorName), sanitizeSheetCell_(facility), respondentEmail, sanitizeSheetCell_(procedureName),
        JSON.stringify({ phiErrors: phiErrors }), '', ''
      ]);

      GmailApp.sendEmail(
        respondentEmail,
        `【要確認】説明書リクエスト受付保留のご連絡（${requestId}）`,
        `${authUser.doctorName} 先生
（${authUser.facility}）

お世話になっております。説明書作成システム事務局です。

リクエスト（受付ID: ${requestId}）を受領いたしましたが、ご入力内容の中に「個人健康情報（特定の日付、氏名、ID等）」と推測される記載が検知されたため、医療安全ルールに基づき自動処理を一時保留といたしました。

検知理由：
${phiErrors.map(e => '・' + e).join('\n')}

恐れ入りますが、患者固有情報を除外した一般的な定型説明文書として、再度フォームよりご送信いただきますようお願い申し上げます。

--------------------------------------------------
説明文書作成システム 事務局
--------------------------------------------------`
      );
      return;
    }

    // 3. リクエストデータの構築
    const resolvedFacility = authUser.facility || facility;
    const cleanFac = (resolvedFacility || '医療機関').replace(/[\/\\:*?"<>|]/g, '_').replace(/\s+/g, '_').trim();
    const cleanProc = (procedureName || '手術説明書').replace(/[\/\\:*?"<>|]/g, '_').replace(/\s+/g, '_').trim();
    const targetDocxName = `${requestId}_${cleanFac}_${cleanProc}.docx`;

    const requestPayload = {
      requestId: requestId,
      requestedAt: nowIso,
      doctorEmail: respondentEmail,
      doctorName: authUser.doctorName || doctorName,
      facility: resolvedFacility,
      department: department,
      category: department,
      procedureName: procedureName,
      targetAudienceLabel: audience,
      volumeLabel: volume,
      treatmentProtocol: treatmentProtocol,
      complications: complications,
      phiConsent: true,
      deliverablePath: `_deliverables/patient-info-request-system/${targetDocxName}`
    };

    // 4. トラックA: XMLプロンプト生成
    const xmlPrompt = buildXmlPrompt_(requestPayload);
    const facilityWithDept = (department && requestPayload.facility.indexOf(department) === -1)
      ? `${requestPayload.facility} ${department}`
      : requestPayload.facility;

    // キューシートへ記録
    queueSheet.appendRow([
      requestId,
      nowIso,
      'XML返送済(Word生成待)',
      sanitizeSheetCell_(requestPayload.doctorName),
      sanitizeSheetCell_(facilityWithDept),
      requestPayload.doctorEmail,
      sanitizeSheetCell_(requestPayload.procedureName),
      JSON.stringify(requestPayload),
      '',
      ''
    ]);

    // 5. 依頼医師へトラックAメール（ワンタップURL案内）送信
    const webAppUrl = getWebAppUrl_(requestId);
    const mailSubject = `【即時利用URL】${procedureName} 説明書プロンプトのお届け（受付ID: ${requestId}）`;
    const mailBody = 
`${webAppUrl ? `🔗 プロンプト取得ページ（スマホ対応・ワンタップコピー）：\n${webAppUrl}\n\n` : ''}--------------------------------------------------
${requestPayload.doctorName} 先生
（${facilityWithDept}）

お疲れ様です。説明文書作成システム事務局です。
「${procedureName}」の患者説明文書作成リクエストを受け付けました。
（受付ID: ${requestId}）

ご希望に合わせて、以下の2通りの方法でご利用いただけます。

■ 1. すぐにご自身で成果物を作成したい場合（トラックA）
${webAppUrl ? `冒頭の専用URLを開き、` : ''}画面の「📋 プロンプトをワンタップでコピー」ボタンを押して、ChatGPT・Gemini・Claude等にそのまま貼り付けてご作成ください。

■ 2. お急ぎでない場合（トラックB）
後日、当方でA4印刷用に組版・検品したWord（.docx）ファイルを本メールアドレス宛てにお送りいたします。今すぐ必要ない方は、そのままWordファイルの到着をお待ちいただいても構いません。

━━━━━━━━━━━━━━━━━━━━━━━━━━
■ 医療安全・免責事項およびご利用について
━━━━━━━━━━━━━━━━━━━━━━━━━━
・本資料およびプロンプトはAI支援による「試作ドラフト（叩き台）」です。医学的妥当性や特定施設への適合性を保証するものではありません。
・患者様への臨床使用前に、必ず貴院のクリニカルパス・運用基準および先生ご自身の責任において医学的承認（Human Check）を行ってください。
・トラックB（Word後送）は試験的な無償提供（ベストエフォート）のため、納期や全件対応を確約するものではございません。お急ぎの際はトラックA（専用URLからのプロンプト取得）をご活用ください。
・生成された文書は貴院内にて自由に加筆・修正・再利用いただけます。

--------------------------------------------------
手術説明文書作成システム 事務局
--------------------------------------------------`;

    GmailApp.sendEmail(requestPayload.doctorEmail, mailSubject, mailBody);
    Logger.log(`トラックA XMLプロンプト送信完了: ${requestPayload.doctorEmail}`);

    // 管理者への通知（スプレッドシートを開かずに済むようURLとJSONを記載）
    const adminEmail = getAdminEmail_();
    const adminJsonUrl = getWebAppUrl_(requestId, 'json');
    const adminBody = 
`新しい手術説明書リクエストがありました。

受付ID: ${requestId}
施設: ${requestPayload.facility}
医師: ${requestPayload.doctorName} 先生
術式: ${procedureName}

${adminJsonUrl ? `🔗 ワンタップでJSONをコピーする専用画面を開く：\n${adminJsonUrl}\n\n` : ''}━━━━━━━━━━━━━━━━━━━━━━━━━━
▼ ローカル処理用 JSON（メール本文から直接コピーする場合）
━━━━━━━━━━━━━━━━━━━━━━━━━━
${JSON.stringify(requestPayload)}

--------------------------------------------------
※スプレッドシート管理台帳：
${ss.getUrl()}`;

    GmailApp.sendEmail(
      adminEmail,
      `【新規依頼】${requestPayload.facility} ${requestPayload.doctorName}先生（${requestId}）`,
      adminBody
    );

  } catch (err) {
    Logger.log(`onFormSubmit エラー: ${err.toString()}`);
  }
}

/**
 * 成果物フォルダ（agy_deliverables > patient-info-request-system）を取得
 */
function getDeliverablesFolder_() {
  const prop = PropertiesService.getScriptProperties();
  const cachedId = prop.getProperty('DELIVERABLES_FOLDER_ID');
  
  if (cachedId) {
    try {
      const folder = DriveApp.getFolderById(cachedId);
      if (!folder.isTrashed()) {
        return folder;
      }
    } catch (e) {
      Logger.log('キャッシュされたDELIVERABLES_FOLDER_IDの取得失敗: ' + e.toString());
    }
  }

  // 1. "agy_deliverables" フォルダ配下の "patient-info-request-system" を探索
  try {
    const parentIter = DriveApp.getFoldersByName('agy_deliverables');
    while (parentIter.hasNext()) {
      const parent = parentIter.next();
      if (parent.isTrashed()) continue;
      const childIter = parent.getFoldersByName('patient-info-request-system');
      while (childIter.hasNext()) {
        const child = childIter.next();
        if (!child.isTrashed()) {
          prop.setProperty('DELIVERABLES_FOLDER_ID', child.getId());
          prop.setProperty('DELIVERABLES_FOLDER_URL', child.getUrl());
          Logger.log(`agy_deliverables配下のpatient-info-request-systemを検出: ${child.getId()}`);
          return child;
        }
      }
    }
  } catch (e) {
    Logger.log('agy_deliverables探索エラー: ' + e.toString());
  }

  // 2. Drive全体から "patient-info-request-system" フォルダを探索
  try {
    const directIter = DriveApp.getFoldersByName('patient-info-request-system');
    while (directIter.hasNext()) {
      const folder = directIter.next();
      if (!folder.isTrashed()) {
        prop.setProperty('DELIVERABLES_FOLDER_ID', folder.getId());
        prop.setProperty('DELIVERABLES_FOLDER_URL', folder.getUrl());
        Logger.log(`Drive上のpatient-info-request-systemを直接検出: ${folder.getId()}`);
        return folder;
      }
    }
  } catch (e) {
    Logger.log('patient-info-request-system探索エラー: ' + e.toString());
  }

  // 3. 旧 DRIVE_FOLDER_ID（【生成Word保管】）をフォールバックとして確認
  const oldFolderId = prop.getProperty('DRIVE_FOLDER_ID');
  if (oldFolderId) {
    try {
      const oldFolder = DriveApp.getFolderById(oldFolderId);
      if (!oldFolder.isTrashed()) {
        return oldFolder;
      }
    } catch (e) {}
  }

  return null;
}

/**
 * スプレッドシートのフォルダ表示およびプロパティを成果物フォルダに同期
 */
function syncDeliverablesFolderUrl_() {
  try {
    const prop = PropertiesService.getScriptProperties();
    const folder = getDeliverablesFolder_();
    if (folder) {
      const url = folder.getUrl();
      prop.setProperty('DRIVE_FOLDER_URL', url);
      prop.setProperty('DELIVERABLES_FOLDER_ID', folder.getId());
      
      const ssId = prop.getProperty('SPREADSHEET_ID');
      if (ssId) {
        const ss = SpreadsheetApp.openById(ssId);
        const dashSheet = ss.getSheetByName('集計ダッシュボード');
        if (dashSheet) {
          dashSheet.getRange('A8:B8').setValues([['成果物フォルダ（自動同期先）', url]]);
        }
      }
      return url;
    }
  } catch (e) {
    Logger.log('syncDeliverablesFolderUrl_ エラー: ' + e.toString());
  }
  return '';
}

/**
 * 納品用Gmail返信メール本文を生成
 */
function buildDeliveryEmailBody_(procedure, docName, facility, reqId, fileName, department) {
  const deptStr = (department && facility && facility.indexOf(department) === -1) ? ` ${department}` : '';
  const senderFacility = facility ? `${facility}${deptStr}` : '手術説明書作成支援AIプロジェクト';

  return `${docName} 先生
（${facility}${deptStr}）

お疲れ様です。手術説明文書作成システム事務局です。

ご依頼いただいておりました「${procedure}」の患者説明文書について、当方のローカルPCエージェントによる機械的検品およびA4組版が完了いたしましたので、Wordファイル（.docx）を添付にてお送りいたします。
（受付ID: ${reqId}）

━━━━━━━━━━━━━━━━━━━━━━━━━━
■ 添付ファイル
━━━━━━━━━━━━━━━━━━━━━━━━━━
・${fileName}

━━━━━━━━━━━━━━━━━━━━━━━━━━
■ 医療安全・臨床使用にあたってのお願い（Human Checkおよび免責事項）
━━━━━━━━━━━━━━━━━━━━━━━━━━
1. 本説明書はAI支援により起草された「試作ドラフト（叩き台）」です。医学的妥当性や特定施設への適合性を保証するものではありません。
2. 貴院のクリニカルパス、担当医名などの空欄・下線部をご確認・ご調整の上、必ず担当医ご自身の責任において医学的承認（Human Check）を経てから患者様へご説明・ご交付ください。
3. 表題直下の「手術日・術側」は、外来・病棟現場で手書き記入してそのままお使いいただけます。生成された文書は貴院内にて自由に加筆・修正・再利用いただけます。

ご不明な点や修正要望がございましたら、いつでもお気軽にお知らせください。
先生の日常診療の負担軽減に少しでもお役に立てれば幸いです。

--------------------------------------------------
${senderFacility}
手術説明文書作成システム 事務局
--------------------------------------------------`;
}

/**
 * 下書き作成を実行するコアAPI（Webアプリおよびスプレッドシート共通）
 * ※google.script.run から呼び出すため、末尾アンダースコア（プライベート規約）を付けない
 * @param {string} requestId - 特定の依頼のみ作成する場合の受付ID（scope='single'時）
 * @param {string} scope - 'single'（指定IDのみ）または 'all'（Word生成待ち全件）
 * @return {Object} 処理結果オブジェクト
 */
function handleCreateDraftApi(requestId, scope) {
  try {
    const prop = PropertiesService.getScriptProperties();
    const ssId = prop.getProperty('SPREADSHEET_ID');
    if (!ssId) {
      return { success: false, message: 'システムエラー: SPREADSHEET_ID が未設定です。' };
    }

    const ss = SpreadsheetApp.openById(ssId);
    const queueSheet = ss.getSheetByName('依頼管理キュー');
    if (!queueSheet) {
      return { success: false, message: 'システムエラー: 「依頼管理キュー」シートが見つかりません。' };
    }

    // フォルダ同期＆ファイルキャッシュ構築
    syncDeliverablesFolderUrl_();
    const folder = getDeliverablesFolder_();
    const fileMap = {};
    if (folder) {
      const files = folder.getFiles();
      while (files.hasNext()) {
        const f = files.next();
        if (f.isTrashed()) continue;
        const match = f.getName().match(/REQ-\d{8}-[A-Za-z0-9]+/);
        if (match) {
          fileMap[match[0]] = f;
        }
      }
    }

    const data = queueSheet.getDataRange().getValues();
    const items = [];
    let createdCount = 0;
    let skippedCount = 0;
    const nowStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');

    for (let r = 1; r < data.length; r++) {
      const rowReqId = String(data[r][0]).trim();
      const status = String(data[r][2]).trim();
      const docName = data[r][3];
      const facility = data[r][4];
      const email = data[r][5];
      const procedure = data[r][6];
      const rawJson = data[r][7];
      let department = '';
      try {
        if (rawJson) {
          const parsed = JSON.parse(rawJson);
          department = parsed.department || parsed.category || '';
        }
      } catch (e) {}

      // スコープに応じた判定
      const isTarget = (scope === 'single')
        ? (rowReqId === requestId)
        : (status.indexOf('Word生成待') !== -1);

      if (!isTarget) continue;

      // 1. 成果物フォルダから探す
      let targetFile = fileMap[rowReqId];

      // 2. なければDrive全体検索フォールバック
      if (!targetFile && rowReqId) {
        const globalSearch = DriveApp.searchFiles(`title contains '${rowReqId}' and trashed = false`);
        if (globalSearch.hasNext()) {
          targetFile = globalSearch.next();
          Logger.log(`Drive全体検索でファイルを発見: ${targetFile.getName()}`);
        }
      }

      if (targetFile) {
        const subject = `【完成Word納品】${procedure} 手術説明書ドラフト（受付ID: ${rowReqId}）`;
        const body = buildDeliveryEmailBody_(procedure, docName, facility, rowReqId, targetFile.getName(), department);

        GmailApp.createDraft(email, subject, body, {
          attachments: [targetFile.getAs(MimeType.MICROSOFT_WORD)]
        });

        // シート更新
        queueSheet.getRange(r + 1, 3).setValue('下書き作成済(確認後送信)');
        queueSheet.getRange(r + 1, 9).setValue(targetFile.getUrl());
        queueSheet.getRange(r + 1, 10).setValue(nowStr);

        items.push({
          requestId: rowReqId,
          doctorName: docName,
          facility: facility,
          procedureName: procedure,
          fileName: targetFile.getName(),
          fileUrl: targetFile.getUrl()
        });
        createdCount++;
      } else {
        skippedCount++;
      }
    }

    if (createdCount === 0) {
      if (scope === 'single') {
        return {
          success: false,
          scope: scope,
          createdCount: 0,
          message: `受付ID「${requestId}」のWordファイルが成果物フォルダ（agy_deliverables > patient-info-request-system）に見つかりませんでした。ローカルPCで生成され、Google Driveに同期されているかご確認ください。`
        };
      } else {
        return {
          success: false,
          scope: scope,
          createdCount: 0,
          skippedCount: skippedCount,
          message: `Word生成待ちの依頼（${skippedCount} 件）に対応するWordファイルが成果物フォルダに見つかりませんでした。`
        };
      }
    }

    const message = (scope === 'single')
      ? `【下書き作成完了】${items[0].procedureName}（${items[0].doctorName} 先生）のGmail下書きを作成しました！（添付: ${items[0].fileName}）`
      : `【一括作成完了】計 ${createdCount} 件のGmail下書きを作成しました！${skippedCount > 0 ? `（Word未検出の ${skippedCount} 件はスキップ）` : ''}`;

    return {
      success: true,
      scope: scope,
      createdCount: createdCount,
      skippedCount: skippedCount,
      message: message,
      items: items
    };

  } catch (err) {
    Logger.log('handleCreateDraftApi エラー: ' + err.toString());
    return {
      success: false,
      message: '下書き作成処理中にエラーが発生しました: ' + err.toString()
    };
  }
}

/**
 * 成果物フォルダから生成済みWordファイルを紐付けてGmail返信下書きを一括作成（スプレッドシート用）
 */
function createDeliveryDraftsForReadyRows() {
  const result = handleCreateDraftApi('', 'all');
  showUiAlertSafe_(result.message);
}

/**
 * 選択行を「送付完了」に更新
 */
function markSelectedRowsCompleted() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  if (sheet.getName() !== '依頼管理キュー') {
    showUiAlertSafe_('「依頼管理キュー」シートを選択した状態で実行してください。');
    return;
  }
  const selection = sheet.getSelection().getActiveRange();
  const startRow = selection.getRow();
  const numRows = selection.getNumRows();

  for (let i = 0; i < numRows; i++) {
    const row = startRow + i;
    if (row > 1) {
      sheet.getRange(row, 3).setValue('確認済・送付完了');
    }
  }
  showUiAlertSafe_(`${numRows} 行のステータスを「確認済・送付完了」に更新しました。`);
}

/**
 * システム状態と成果物フォルダの確認
 */
function checkSystemStatus() {
  const folder = getDeliverablesFolder_();
  const folderUrl = folder ? folder.getUrl() : '未検出（Drive全体フォールバック動作中）';
  const folderName = folder ? folder.getName() : '未設定';
  showUiAlertSafe_(
    `【システム正常】\n` +
    `バージョン: ${APP_CONFIG.APP_VERSION}\n` +
    `成果物優先フォルダ名: ${folderName}\n` +
    `フォルダURL:\n${folderUrl}`
  );
}

/**
 * スタンドアロン実行・エディタ直接実行でもエラーにならない安全なUIアラート
 */
function showUiAlertSafe_(message) {
  Logger.log(message);
  try {
    SpreadsheetApp.getUi().alert(message);
  } catch (e) {
    // UIコンテキストが存在しない環境（GASエディタ実行等）ではログ出力のみで安全に継続
  }
}

/**
 * スプレッドシート起動時のカスタムメニュー追加
 */
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('🚀 説明書システム')
    .addItem('📥 納品用Gmail下書きを一括作成', 'createDeliveryDraftsForReadyRows')
    .addItem('📁 生成Word保管フォルダを確認', 'checkSystemStatus')
    .addSeparator()
    .addItem('✅ 選択した行を「送付完了」に更新', 'markSelectedRowsCompleted')
    .addSeparator()
    .addItem('🌐 Webアプリ公開URLを設定・確認', 'setWebAppUrlManually')
    .addItem('⚙️ ホワイトリストに診療科名列を追加', 'addDepartmentColumnToWhitelist')
    .addItem('⚙️ フォームのメール収集を「確認済み」に更新', 'updateExistingFormToVerifiedEmail')
    .addItem('⚙️ フォームの同意設問を包括版に更新', 'updateConsentQuestionInExistingForm')
    .addItem('⚙️ フォームの分量設問を「簡潔／詳細」に更新', 'updateVolumeQuestionInExistingForm')
    .addToUi();
}

/**
 * スプレッドシート数式インジェクション防止サニタイズ
 */
function sanitizeSheetCell_(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * WebアプリのベースURLを取得し、受付ID付きのURLを生成（mode指定可能）
 */
function getWebAppUrl_(requestId, mode) {
  const prop = PropertiesService.getScriptProperties();
  let base = prop.getProperty('WEBAPP_URL') || (typeof APP_CONFIG !== 'undefined' ? APP_CONFIG.DEFAULT_WEBAPP_URL : '');
  if (!base) {
    try {
      base = ScriptApp.getService().getUrl();
    } catch (e) {
      Logger.log('getService().getUrl()取得失敗: ' + e.toString());
    }
  }
  if (!base) return '';
  let url = `${base}?id=${encodeURIComponent(requestId || '')}`;
  if (mode) {
    url += `&mode=${encodeURIComponent(mode)}`;
  }
  return url;
}

/**
 * 管理者がWebアプリ公開URLを手動登録・確認するための関数
 */
function setWebAppUrlManually() {
  const prop = PropertiesService.getScriptProperties();
  const current = prop.getProperty('WEBAPP_URL') || '';
  const ui = SpreadsheetApp.getUi();
  const response = ui.prompt(
    'Webアプリ公開URLの設定',
    `現在のURL:\n${current || '（未設定・自動取得モード）'}\n\n新しいWebアプリURL（https://script.google.com/macros/s/.../exec）を入力してください（空欄で自動取得に戻す）：`,
    ui.ButtonSet.OK_CANCEL
  );
  if (response.getSelectedButton() === ui.Button.OK) {
    const val = response.getResponseText().trim();
    if (val) {
      prop.setProperty('WEBAPP_URL', val);
      ui.alert(`WebアプリURLを登録しました:\n${val}`);
    } else {
      prop.deleteProperty('WEBAPP_URL');
      ui.alert('手動URLをクリアしました。自動取得モードで動作します。');
    }
  }
}

/**
 * Webアプリケーション公開エンドポイント（doGet）
 * スマホに最適化したワンタップ・コピー画面を提供
 */
function doGet(e) {
  const requestId = (e && e.parameter && e.parameter.id) ? e.parameter.id.trim() : '';
  const mode = (e && e.parameter && e.parameter.mode) ? e.parameter.mode.trim().toLowerCase() : '';
  const action = (e && e.parameter && e.parameter.action) ? e.parameter.action.trim().toLowerCase() : '';
  const scope = (e && e.parameter && e.parameter.scope) ? e.parameter.scope.trim().toLowerCase() : 'single';

  // 下書き作成APIエンドポイント（Webアプリからの非同期呼び出し対応）
  if (action === 'create_draft') {
    const apiResult = handleCreateDraftApi(requestId, scope);
    return ContentService.createTextOutput(JSON.stringify(apiResult))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // フォーム同意設問更新APIエンドポイント
  if (action === 'update_consent_question') {
    try {
      updateConsentQuestionInExistingForm();
      return ContentService.createTextOutput(JSON.stringify({ success: true, message: 'フォームの同意設問を包括版に正常更新しました。' }))
        .setMimeType(ContentService.MimeType.JSON);
    } catch (err) {
      return ContentService.createTextOutput(JSON.stringify({ success: false, message: err.toString() }))
        .setMimeType(ContentService.MimeType.JSON);
    }
  }

  // フォーム分量設問更新APIエンドポイント
  if (action === 'update_volume_question') {
    try {
      updateVolumeQuestionInExistingForm();
      return ContentService.createTextOutput(JSON.stringify({ success: true, message: 'フォームの分量・詳しさ設問を「簡潔／詳細」に正常更新しました。' }))
        .setMimeType(ContentService.MimeType.JSON);
    } catch (err) {
      return ContentService.createTextOutput(JSON.stringify({ success: false, message: err.toString() }))
        .setMimeType(ContentService.MimeType.JSON);
    }
  }

  // フォーム公開URL取得APIエンドポイント
  if (action === 'get_form_url') {
    try {
      const prop = PropertiesService.getScriptProperties();
      let formId = prop.getProperty('FORM_ID');
      let form = null;
      if (formId) {
        try { form = FormApp.openById(formId); } catch (e) {}
      }
      if (!form) {
        const iter = DriveApp.getFilesByName(APP_CONFIG.FORM_TITLE);
        while (iter.hasNext()) {
          const file = iter.next();
          if (!file.isTrashed()) {
            form = FormApp.openById(file.getId());
            break;
          }
        }
      }
      if (form) {
        return ContentService.createTextOutput(JSON.stringify({ success: true, url: form.getPublishedUrl() }))
          .setMimeType(ContentService.MimeType.JSON);
      }
      return ContentService.createTextOutput(JSON.stringify({ success: false, message: 'フォームが見つかりません' }))
        .setMimeType(ContentService.MimeType.JSON);
    } catch (e) {
      return ContentService.createTextOutput(JSON.stringify({ success: false, message: e.toString() }))
        .setMimeType(ContentService.MimeType.JSON);
    }
  }

  if (!requestId) {
    return HtmlService.createHtmlOutput(buildPromptNotFoundHtml_('受付IDが指定されていません。'))
      .setTitle('エラー - 説明書プロンプト')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
  }

  // スプレッドシートから該当リクエストを検索
  const prop = PropertiesService.getScriptProperties();
  const ssId = prop.getProperty('SPREADSHEET_ID');
  if (!ssId) {
    return HtmlService.createHtmlOutput(buildPromptNotFoundHtml_('システム構成エラー: スプレッドシートIDが見つかりません。'))
      .setTitle('エラー - 説明書プロンプト');
  }

  try {
    const ss = SpreadsheetApp.openById(ssId);
    const queueSheet = ss.getSheetByName('依頼管理キュー');
    if (!queueSheet) {
      return HtmlService.createHtmlOutput(buildPromptNotFoundHtml_('依頼管理キューが見つかりません。'))
        .setTitle('エラー - 説明書プロンプト');
    }

    const data = queueSheet.getDataRange().getValues();
    let targetPayload = null;

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === requestId) {
        const rawJson = data[i][7]; // H列
        if (rawJson) {
          try {
            targetPayload = JSON.parse(rawJson);
          } catch (jsonErr) {
            Logger.log('JSON parse error: ' + jsonErr);
          }
        }
        break;
      }
    }

    if (!targetPayload) {
      return HtmlService.createHtmlOutput(buildPromptNotFoundHtml_(`受付ID「${requestId}」の依頼情報が見つかりませんでした。`))
        .setTitle('未検出 - 説明書プロンプト')
        .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
    }

    // 管理者用JSONビュー
    if (mode === 'json') {
      const jsonHtml = buildJsonViewerHtml_(targetPayload);
      return HtmlService.createHtmlOutput(jsonHtml)
        .setTitle(`${targetPayload.procedureName || '依頼'} - JSON取得`)
        .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
    }

    // 通常の依頼医師用XMLプロンプトビュー
    const xmlPrompt = buildXmlPrompt_(targetPayload);
    const htmlContent = buildPromptViewerHtml_(targetPayload, xmlPrompt);

    return HtmlService.createHtmlOutput(htmlContent)
      .setTitle(`${targetPayload.procedureName || '手術説明書'} プロンプト`)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');

  } catch (err) {
    return HtmlService.createHtmlOutput(buildPromptNotFoundHtml_(`システムエラー: ${err.toString()}`))
      .setTitle('エラー - 説明書プロンプト')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
  }
}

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
