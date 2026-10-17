/**
 * システム全体の設定定数および初期化データ
 */
const APP_CONFIG = {
  APP_NAME: '他施設展開 手術説明書リクエスト＆デュアルトラック提供システム',
  APP_VERSION: 'v1.0.0',
  UPDATED_AT: '2026-10-17',
  
  // フォーム・シート設定
  FORM_TITLE: '【耳鼻咽喉科】手術・処置説明文書 作成リクエストフォーム（登録医限定）',
  SPREADSHEET_TITLE: '【管理台帳】手術説明書作成リクエスト＆配信キュー',
  DRIVE_FOLDER_NAME: '【生成Word保管】手術説明書リクエスト',
  
  // 領域・主要術式（MedicalPromptMaker-ENT & Patient-information 14術式を統合）
  CATEGORIES: [
    {
      name: '耳科・聴覚',
      procedures: [
        '弛緩部型真珠腫に対する鼓室形成術',
        '鼓膜穿孔に対するリティンパ・鼓膜形成術',
        '高度難聴に対する人工内耳植込術',
        '滲出性中耳炎に対する鼓膜換気チューブ挿入術',
        '耳介下部膿瘍に対する切開排膿術',
        'その他（自由記述）'
      ]
    },
    {
      name: '鼻科・副鼻腔',
      procedures: [
        '好酸球性副鼻腔炎に対する内視鏡下副鼻腔手術(ESS)',
        '難治性副鼻腔炎に対するデュピクセント導入説明',
        '肥厚性鼻炎・鼻中隔弯曲症に対する下鼻甲介手術・鼻中隔矯正術',
        'その他（自由記述）'
      ]
    },
    {
      name: '咽頭・口腔・一般外科',
      procedures: [
        '小児OSASに対する口蓋扁桃摘出・アデノイド切除術',
        '後頸部脂肪腫に対する全身麻酔下摘出術',
        '軟口蓋腫瘍に対する経口腔的切除術',
        '声帯ポリープに対するラリンゴマイクロサージェリー',
        'その他（自由記述）'
      ]
    },
    {
      name: '頭頸部腫瘍・悪性腫瘍',
      procedures: [
        '下咽頭癌 検査結果および治療方針説明書',
        '上咽頭癌 状態および紹介説明書',
        '中咽頭癌 化学放射線療法説明書',
        '声門上部癌 治療方針・放射線治療説明書',
        '甲状腺腫瘍に対する甲状腺半切除術',
        'その他（自由記述）'
      ]
    }
  ],

  // 読者層
  AUDIENCES: [
    { value: 'adult', label: '成人向け（標準的・わかりやすい表現）' },
    { value: 'senior', label: '高齢者・一般向け（非常に平易・大きな文字想定）' },
    { value: 'child', label: '小児・保護者向け（やさしく安心感のある言葉遣い）' },
    { value: 'expert', label: '医療従事者・紹介先医師向け（学術的・専門的）' }
  ],

  // 分量オプション
  VOLUMES: [
    { value: 'standard', label: '標準的（A4用紙2〜3枚・詳細）' },
    { value: 'a4_one', label: 'A4用紙1枚（要点コンパクト）' }
  ],

  // 麻酔法
  ANESTHESIA_TYPES: ['全身麻酔', '局所麻酔', '静脈麻酔併用局所麻酔', '要相談・未定'],

  // 管理者通知設定
  ADMIN_EMAIL_PROPERTY: 'ADMIN_NOTIFY_EMAIL'
};

/**
 * スクリプトプロパティから管理者メールアドレスを取得
 */
function getAdminEmail_() {
  const prop = PropertiesService.getScriptProperties().getProperty(APP_CONFIG.ADMIN_EMAIL_PROPERTY);
  return prop || Session.getEffectiveUser().getEmail();
}
