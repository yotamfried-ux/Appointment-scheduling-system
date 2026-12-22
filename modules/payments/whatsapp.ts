import "server-only";
import { templateParams, type MessageParts } from "@/modules/payments/message";

// Meta WhatsApp Cloud API: one approved UTILITY template, sent from Tori's own WhatsApp Business number. Without the settings nothing is sent and the owner gets the
// same text ready in their own WhatsApp.
const cfg = () => ({ id: process.env.WHATSAPP_PHONE_NUMBER_ID, token: process.env.WHATSAPP_ACCESS_TOKEN, version: process.env.WHATSAPP_API_VERSION || "v27.0", language: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "he" });
const templateFor = (kind: MessageParts["kind"]) => (kind === "balance" ? process.env.WHATSAPP_TEMPLATE_PAYMENT : kind === "deposit" ? process.env.WHATSAPP_TEMPLATE_DEPOSIT : undefined);

export const whatsappReady = (kind: MessageParts["kind"]) => Boolean(cfg().id && cfg().token && templateFor(kind));

/** True when WhatsApp accepted the message. Never throws: a message that did not leave must not undo a payment request. */
export async function sendWhatsapp(phone: string, m: MessageParts): Promise<boolean> {
  const c = cfg();
  const template = templateFor(m.kind);
  if (!c.id || !c.token || !template) return false;
  try {
    const res = await fetch(`https://graph.facebook.com/${c.version}/${encodeURIComponent(c.id)}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.token}` },
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: phone.replace(/\D/g, ""), type: "template", template: { name: template, language: { code: c.language }, components: [{ type: "body", parameters: templateParams(m).map((text) => ({ type: "text", text })) }] } }),
    });
    if (!res.ok) {
      const code = ((await res.json().catch(() => null)) as { error?: { code?: number } } | null)?.error?.code;
      console.warn(JSON.stringify({ level: "warn", msg: "whatsapp send refused", status: res.status, code })); // no phone, no text
    }
    return res.ok;
  } catch {
    console.warn(JSON.stringify({ level: "warn", msg: "whatsapp unreachable" }));
    return false;
  }
}
