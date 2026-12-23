import type { SupportTicket } from "@/modules/support/schema";

/**
 * Who answers first. Today: written answers to the known problems, chosen by words. A language-model agent is one more implementation of this port;
 * the ceiling on answers, the exit button and the handoff live outside it (in the database and the service), so no agent can talk its way past them.
 */
export interface SupportAgent {
  /** null = "I do not know": the ticket goes to a person. */
  answer(ticket: SupportTicket): Promise<string | null>;
}

const TOPICS: { id: string; words: RegExp; answers: string[] }[] = [
  {
    id: "key",
    words: /מפתח|api|token|טוקן|חיבור|מתחבר|בדוק חיבור/i,
    answers: [
      "נשמע כמו מפתח שלא הועתק במלואו. בהגדרות ← תשלומים: מחקו את תוכן השדה, העתיקו שוב את המפתח מהספק בלי רווחים בתחילתו או בסופו, ולחצו ״בדוק חיבור״. ב-SUMIT ודאו שגם מזהה החברה (מספר בלבד) הוזן.",
      "אם עדיין לא: ודאו שהמפתח פעיל אצל הספק ושמודול הסליקה הופעל שם, ולא רק החשבון. ב-Grow צריך להעתיק את שלושת הנתונים מאותו דף תשלום.",
    ],
  },
  {
    id: "paid",
    words: /שולם|לא התעדכן|webhook|וובהוק|לא מסומן|התשלום לא/i,
    answers: [
      "תשלומים נבדקים מול הספק גם בלי הודעה ממנו, כל כמה דקות. המתינו חמש דקות ורעננו את היומן. אם התשלום מופיע אצל הספק, אפשר לסמן ביומן ״התקבל, סימון כשולם״ והכול ייסגר.",
      "אם התשלום לא מופיע גם בלוח הבקרה של הספק, הוא לא הושלם ולא חויב. שלחו ללקוח את הקישור שוב: הוא נשאר תקף.",
    ],
  },
  {
    id: "whatsapp",
    words: /ווטסאפ|וואטסאפ|whatsapp|הודעה לא/i,
    answers: ["אם נפתח ווטסאפ בלי הלקוח הנכון, בדקו שמספר הטלפון בכרטיס הלקוח הוא נייד ישראלי מלא. אם שום דבר לא נפתח, השתמשו ב״העתקת הקישור״ והדביקו אותו בשיחה."],
  },
  {
    id: "document",
    words: /קבלה|חשבונית|מסמך|מע.?מ/,
    answers: ["מסמכים מופקים אצל הספק שלכם. בהגדרות ← תשלומים בדקו שהמתג ״הפקת מסמך אוטומטית״ דולק ושסוג העסק נכון. ביומן, בפרטי התשלום, יש כפתור ״ניסיון נוסף״ למסמך שלא הופק."],
  },
  {
    id: "slots",
    words: /שעות|זמינות|לא רואים תורים|אין שעות|פנוי/,
    answers: ["לקוח רואה רק שעות שפתוחות בשעות הפעילות, שיש בהן מקום לכל אורך השירות. בדקו בהגדרות ← שעות פעילות את היום המבוקש, ובהגדרות ← צוות שהשירות משויך לאדם שעובד באותו יום."],
  },
];

export const ruleAgent: SupportAgent = {
  async answer(ticket) {
    const said = ticket.messages.filter((m) => m.author === "auto").map((m) => m.body);
    const text = ticket.messages.filter((m) => m.author === "user").map((m) => m.body).join("\n");
    for (const topic of TOPICS) {
      if (!topic.words.test(text)) continue;
      const next = topic.answers.find((a) => !said.includes(a));
      if (next) return next;
    }
    return null;
  },
};
