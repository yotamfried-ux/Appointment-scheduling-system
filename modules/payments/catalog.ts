// What the business owner chooses from (spec §3, §7). Safe for the browser: names, fields, costs and the explainer scripts; no keys and no server code.
// Prices are the providers' published ones as given in the specification (checked 2026); each card links to the provider's own price list.
export type PublicProvider = "link" | "sumit" | "grow" | "morning" | "icount";
export interface Field {
  key: string;
  label: string;
  secret: boolean;
  optional?: boolean;
  help: string;
  placeholder?: string;
}
export interface Scene {
  /** seconds from the start */
  at: number;
  title: string;
  text: string;
}
export interface ProviderInfo {
  id: PublicProvider;
  name: string;
  tagline: string;
  monthly: string;
  fee: string;
  estimate: string;
  smallPrint: string;
  pros: string[];
  cons: string[];
  wallets: boolean;
  documents: boolean;
  automatic: boolean;
  priceUrl?: string;
  keyWhere: string;
  fields: Field[];
  video?: { seconds: number; scenes: Scene[] };
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: "link",
    name: "קישור תשלום קבוע",
    tagline: "רק מתחילים ובודקים",
    monthly: "0\u00a0₪",
    fee: "לפי האפליקציה שלכם",
    estimate: "0\u00a0₪",
    smallPrint: "אישור התשלום והפקת הקבלה נעשים ידנית על ידכם.",
    pros: ["מוכן תוך חצי דקה", "בלי עלות קבועה ובלי חוזה"],
    cons: ["אין זיהוי אוטומטי של תשלום", "אין קבלה אוטומטית"],
    wallets: true,
    documents: false,
    automatic: false,
    keyWhere: "באפליקציה של Bit לעסקים, PayBox או בדף התשלום הקבוע שלכם: העתיקו את הקישור לשיתוף.",
    fields: [{ key: "url", label: "הקישור הקבוע שלכם", secret: false, help: "כתובת שמתחילה ב-https", placeholder: "https://" }],
    video: {
      seconds: 35,
      scenes: [
        { at: 0, title: "למי זה מתאים", text: "מתחילים עכשיו ורק רוצים לבדוק את המערכת? האפשרות הזו מיועדת לעוסקים פטורים ולעסקים בתחילת הדרך שלא מעוניינים בשום עלות קבועה או בירוקרטיה." },
        { at: 10, title: "היתרון מול החיסרון", text: "היתרון הגדול: 0 ₪ עלות חודשית ואפס התחייבות. החיסרון שחשוב לדעת: אין זיהוי אוטומטי של תשלומים ואין הפקת קבלות אוטומטית – בסיום הטיפול תצטרכו לוודא את קבלת הכסף ולסמן את התור כ'שולם' ידנית." },
        { at: 25, title: "איך מגדירים", text: "מדביקים כאן את הקישור הקבוע שלכם מ-Bit לעסקים, PayBox או דף תשלום קיים, לוחצים על 'שמור' – והקישור יישלח בהודעות הווטסאפ ללקוח." },
      ],
    },
  },
  {
    id: "sumit",
    name: "SUMIT + uPay",
    tagline: "אוטומציה וחשבוניות במינימום עלות קבועה",
    monthly: "25\u00a0₪ + מע״מ (19\u00a0₪ במסלול שנתי)",
    fee: "1.1% + מע״מ, כרטיסי אשראי",
    estimate: "כ-88\u00a0₪ כולל מע״מ",
    smallPrint: "Bit ו-Apple Pay בתוספת 99\u00a0₪ + מע״מ לחודש. בלי דמי הקמה.",
    pros: ["העלות החודשית הנמוכה ביותר עם API מלא", "קבלה או חשבונית נשלחת אוטומטית"],
    cons: ["במסלול הבסיסי כרטיסי אשראי בלבד, בלי Bit ו-Apple Pay"],
    wallets: false,
    documents: true,
    automatic: true,
    priceUrl: "https://sumit.co.il/pricing",
    keyWhere: "ב-SUMIT: הגדרות החשבון, מפתחות API. מעתיקים את מזהה החברה ואת המפתח.",
    fields: [
      { key: "companyId", label: "מזהה החברה (Company ID)", secret: false, help: "מספר בלבד" },
      { key: "apiKey", label: "מפתח API", secret: true, help: "המפתח הפרטי מהגדרות החשבון" },
    ],
    video: {
      seconds: 40,
      scenes: [
        { at: 0, title: "למי זה מתאים", text: "רוצים אוטומציה מלאה וחשבוניות בלי לשלם ביוקר? מסלול SUMIT הוא הפתרון הזול והמשתלם ביותר לעסקים קטנים שמחפשים שקט נפשי וסדר חשבונאי." },
        { at: 10, title: "היתרון מול החיסרון", text: "היתרון: רק 25 ₪ לחודש ללא התחייבות שנתית, עמלת סליקה נמוכה של 1.1% בלבד, וקבלות או חשבוניות מס שנשלחות ללקוח אוטומטית. החיסרון: במסלול הבסיסי הסליקה היא בכרטיסי אשראי בלבד ללא Bit או Apple Pay." },
        { at: 25, title: "איך מגדירים", text: "פותחים חשבון ב-SUMIT, מעתיקים מהגדרות החשבון את מזהה החברה (Company ID) ומפתח ה-API, מדביקים אותם בשדות שלפניכם, לוחצים על 'בדוק חיבור' – וסיימתם!" },
      ],
    },
  },
  {
    id: "grow",
    name: "Grow (משולם)",
    tagline: "מקסימום נוחות ללקוח, עם Bit ו-Apple Pay",
    monthly: "69\u00a0₪ ללא התחייבות (29\u00a0₪ או 59\u00a0₪ במסלולים שנתיים)",
    fee: "0.75%, כולל Bit, Apple Pay, Google Pay ואשראי",
    estimate: "כ-103\u00a0₪",
    smallPrint: "מינימום 0.5\u00a0₪ לעסקה, זיכוי 6.90\u00a0₪, אימות 3DS ‏2.5\u00a0₪. חמש העברות בנקאיות בחודש ללא עלות.",
    pros: ["Bit, Apple Pay ו-Google Pay בתוך דף התשלום", "קבלה או חשבונית אוטומטית"],
    cons: ["עמלת זיכוי של 6.90\u00a0₪", "מסמך על מזומן מפיקים בלוח הבקרה של Grow"],
    wallets: true,
    documents: true,
    automatic: true,
    priceUrl: "https://grow.business/fees",
    keyWhere: "בלוח הבקרה של Grow, באזור המפתחים: מזהה משתמש, קוד דף התשלום ומפתח API.",
    fields: [
      { key: "userId", label: "מזהה משתמש (User ID)", secret: false, help: "מתקבל מ-Grow עם פתיחת ה-API" },
      { key: "pageCode", label: "קוד דף תשלום (Page Code)", secret: false, help: "הקוד של דף התשלום שיוצג ללקוחות" },
      { key: "apiKey", label: "מפתח API", secret: true, optional: true, help: "נדרש כשיש לכם כמה עסקים באותו חשבון" },
    ],
    video: {
      seconds: 45,
      scenes: [
        { at: 0, title: "למי זה מתאים", text: "רוצים לתת ללקוחות שלכם את חוויית התשלום הנוחה ביותר? מסלול Grow מיועד לעסקים שרוצים תשלום בקליק ב-Bit וב-Apple Pay לצד הפקת חשבוניות אוטומטית." },
        { at: 10, title: "היתרון מול החיסרון", text: "היתרון: מסלול גמיש ללא התחייבות שנתית, עמלת סליקה של 0.75%, תמיכה מלאה ב-Bit, Apple Pay ו-Google Pay, והפקת חשבוניות אוטומטית. האותיות הקטנות: עמלת זיכוי של 6.90 ₪, מינימום 0.5 ₪ לעסקה, ותוספת 2.5 ₪ לבדיקת 3DS." },
        { at: 25, title: "איך מגדירים", text: "נרשמים ל-Grow, מעתיקים את מפתחות ה-API מלוח הבקרה, מדביקים בתורי ולוחצים על 'בדוק חיבור'. המערכת שלכם מוכנה לקבל תשלומים ב-Bit תוך דקה!" },
      ],
    },
  },
  {
    id: "morning",
    name: "Morning (חשבונית ירוקה)",
    tagline: "למי שכבר מנהל שם את החשבונות",
    monthly: "54\u00a0₪ + מע״מ (מסלול Best)",
    fee: "1.4% + 1.20\u00a0₪ לעסקה",
    estimate: "כ-180\u00a0₪ כולל מע״מ",
    smallPrint: "העברה לבנק 16.90\u00a0₪ במשיכות מתחת ל-5,000\u00a0₪.",
    pros: ["אין צורך להחליף ספק", "המסמכים נשארים במקום אחד"],
    cons: ["יקר יותר במחזורים קטנים", "נדרש חיבור סליקה פעיל בחשבון"],
    wallets: true,
    documents: true,
    automatic: true,
    priceUrl: "https://www.greeninvoice.co.il",
    keyWhere: "ב-Morning: הגדרות, כלים למפתחים, מפתחות API. יוצרים מפתח ומעתיקים את המזהה ואת הסוד.",
    fields: [
      { key: "apiKeyId", label: "מזהה המפתח (API Key ID)", secret: false, help: "המזהה שמופיע ליד המפתח" },
      { key: "secret", label: "הסוד (Secret)", secret: true, help: "מוצג פעם אחת, בעת יצירת המפתח" },
      { key: "pluginId", label: "מזהה חיבור הסליקה", secret: false, optional: true, help: "רק אם מחוברות כמה סליקות" },
    ],
  },
  {
    id: "icount",
    name: "iCount",
    tagline: "למי שכבר עובד עם iCount",
    monthly: "לפי המסלול שלכם ב-iCount",
    fee: "לפי הסכם הסליקה שלכם",
    estimate: "תלוי במסלול",
    smallPrint: "נדרש דף תשלום פעיל בחשבון.",
    pros: ["אין צורך להחליף ספק", "קבלה או חשבונית אוטומטית"],
    cons: ["צריך להקים דף תשלום ב-iCount מראש"],
    wallets: true,
    documents: true,
    automatic: true,
    priceUrl: "https://www.icount.co.il",
    keyWhere: "ב-iCount: הגדרות, API, יצירת אסימון (Token). מספר דף התשלום מופיע ברשימת דפי התשלום.",
    fields: [
      { key: "token", label: "אסימון API (Token)", secret: true, help: "אסימון קבוע, לא סיסמת הכניסה" },
      { key: "paypageId", label: "מספר דף התשלום", secret: false, help: "מספר בלבד" },
    ],
  },
];

export const providerInfo = (id: string) => PROVIDERS.find((p) => p.id === id);

/** The two-question guide (spec §7.3): Bit / Apple Pay? automatic receipts? */
export function recommend(wallets: boolean, documents: boolean): PublicProvider {
  if (!documents) return "link"; // a fixed Bit link already answers "wallets, no receipts"
  return wallets ? "grow" : "sumit";
}
