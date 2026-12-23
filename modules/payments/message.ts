// The exact wording of the approved WhatsApp utility template (spec §5.1). Used both for the automatic message and for the ready-made one the owner sends from their own phone.
export const nis = (cents: number) => new Intl.NumberFormat("he-IL", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(cents / 100);
const one = (s: string) => s.replace(/\s+/g, " ").trim(); // template parameters may not contain line breaks

export interface MessageParts {
  kind: "balance" | "deposit" | "package";
  customer: string;
  business: string;
  amountCents: number;
  url: string;
}
export const templateParams = (m: MessageParts) => [one(m.customer), one(m.business), nis(m.amountCents), m.url];
export function paymentText(m: MessageParts): string {
  const [name, business, sum, url] = templateParams(m);
  if (m.kind === "deposit") return `שלום ${name}, כדי לשריין את התור ב${business} יש להשלים מקדמה על סך ${sum} ₪: ${url} . התור נשמר עבורך לחצי שעה.`;
  if (m.kind === "package") return `שלום ${name}, לתשלום על החבילה ב${business} על סך ${sum} ₪: ${url} .`;
  return `שלום ${name}, תודה שביקרת ב${business}! לצפייה בפרטי התור והשלמת התשלום על סך ${sum} ₪: ${url} . נשמח לראותך שוב!`;
}
export const waLink = (phone: string, text: string) => `https://wa.me/${phone.replace(/\D/g, "").replace(/^0/, "972")}?text=${encodeURIComponent(text)}`;
