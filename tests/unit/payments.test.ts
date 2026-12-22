import { afterEach, describe, expect, it, vi } from "vitest";
import { growAdapter } from "@/modules/payments/adapters/grow";
import { icountAdapter } from "@/modules/payments/adapters/icount";
import { morningAdapter } from "@/modules/payments/adapters/morning";
import { sumitAdapter } from "@/modules/payments/adapters/sumit";
import { PROVIDERS, recommend } from "@/modules/payments/catalog";
import { openCredentials, sealCredentials } from "@/modules/payments/crypto";
import { paymentText, waLink } from "@/modules/payments/message";
import type { KnownPayment, Links } from "@/modules/payments/ports";
import { ConnectionInput } from "@/modules/payments/schema";
import { sendWhatsapp } from "@/modules/payments/whatsapp";

vi.mock("server-only", () => ({}));

// Mock-backed: these prove our side of each provider's documented protocol, not that a live account works (docs/runbooks/payments.md).
const links: Links = { successUrl: "https://t.example/pay/x/done", cancelUrl: "https://t.example/pay/x", notifyUrl: "https://t.example/api/webhooks/payments/x", documentUrl: "https://t.example/api/webhooks/payments/x/document" };
const ID = "6f0d9a2e-0000-4000-8000-000000000001";
const known = (over: Partial<KnownPayment> = {}): KnownPayment => ({ bookingId: ID, amountCents: 15000, createdAt: "2026-12-20T10:00:00.000Z", sessions: [{ ref: "p1", token: "t1", url: "https://x.example", createdAt: "2026-12-20T10:01:00.000Z" }], ...over });
const customer = { name: "דנה", phone: "+972501234567", email: "d@example.com" };

type Call = { url: string; init: RequestInit };
function server(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const hit = Object.entries(answers).find(([k]) => String(url).includes(k));
    if (!hit) throw new Error(`unexpected call ${url}`);
    return new Response(JSON.stringify(hit[1]), { status: 200 });
  });
  return calls;
}
const jsonOf = (c: Call) => JSON.parse(String(c.init.body));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("keys at rest", () => {
  it("round-trips, never contains the key, and is bound to its business and provider", () => {
    const s = sealCredentials("b1", "sumit", { apiKey: "SECRET-KEY" });
    expect(s).not.toContain("SECRET");
    expect(Buffer.from(s.split(".")[3], "base64url").toString()).not.toContain("SECRET");
    expect(openCredentials("b1", "sumit", s)).toEqual({ apiKey: "SECRET-KEY" });
    expect(() => openCredentials("b2", "sumit", s)).toThrow();
    expect(() => openCredentials("b1", "grow", s)).toThrow();
    expect(sealCredentials("b1", "sumit", { apiKey: "SECRET-KEY" })).not.toBe(s);
  });
  it("a changed ciphertext or tag does not open", () => {
    const p = sealCredentials("b1", "sumit", { apiKey: "k" }).split(".");
    const flip = (x: string) => (x[0] === "A" ? "B" : "A") + x.slice(1);
    expect(() => openCredentials("b1", "sumit", [p[0], p[1], flip(p[2]), p[3]].join("."))).toThrow();
    expect(() => openCredentials("b1", "sumit", [p[0], p[1], p[2], flip(p[3])].join("."))).toThrow();
    expect(() => openCredentials("b1", "sumit", [p[0], p[1], p[2].slice(0, 6), p[3]].join("."))).toThrow(); // a shortened tag
  });
  it("rotates: the previous key still opens, and production without a key refuses", () => {
    const a = Buffer.alloc(32, 1).toString("base64");
    vi.stubEnv("PAYMENTS_ENCRYPTION_KEY", a);
    const s = sealCredentials("b1", "sumit", { apiKey: "k" });
    vi.stubEnv("PAYMENTS_ENCRYPTION_KEY", Buffer.alloc(32, 2).toString("base64"));
    expect(() => openCredentials("b1", "sumit", s)).toThrow();
    vi.stubEnv("PAYMENTS_ENCRYPTION_KEY_PREVIOUS", a);
    expect(openCredentials("b1", "sumit", s)).toEqual({ apiKey: "k" });
    vi.stubEnv("PAYMENTS_ENCRYPTION_KEY", "");
    vi.stubEnv("APP_ENV", "production");
    expect(() => sealCredentials("b1", "sumit", {})).toThrow();
  });
});

describe("Grow", () => {
  const a = () => growAdapter({ userId: "u", pageCode: "pc", apiKey: "k" }, false);
  it("opens a page with the exact amount and keeps the process ids for later", async () => {
    const calls = server({ createPaymentProcess: { status: 1, err: "", data: { processId: 11, processToken: "tok", url: "https://pay.grow.example/1" } } });
    expect(await a().createPaymentLink({ bookingId: ID, amountCents: 15050, description: "תספורת · TR-1 (א)", customer, links })).toEqual({ paymentUrl: "https://pay.grow.example/1", ref: "11", token: "tok" });
    const f = calls[0].init.body as FormData;
    expect(f.get("sum")).toBe("150.50");
    expect(f.get("pageField[phone]")).toBe("0501234567");
    expect(String(f.get("pageField[fullName]")).split(" ").length).toBeGreaterThan(1);
    expect(f.get("description")).toBe("תספורת TR 1 א");
  });
  it("believes only what Grow answers, not what the callback says", async () => {
    server({ getPaymentProcessInfo: { status: 1, data: { transactions: [{ statusCode: "1", sum: "150", transactionId: "9" }] } } });
    expect(await a().handleWebhook({ status: "1", "data[statusCode]": "2", "data[sum]": "150" }, known())).toEqual({ bookingId: ID, paid: false });
  });
  it("reports a completed transaction; a failed acknowledgement does not undo it", async () => {
    server({ getPaymentProcessInfo: { status: 1, data: { transactions: [{ statusCode: "2", sum: "150", transactionId: "9" }] } }, approveTransaction: { status: 0, err: { message: "x" } } });
    expect(await a().handleWebhook({}, known())).toMatchObject({ paid: true, amountCents: 15000, transactionRef: "9" });
  });
  it("says plainly that it cannot issue a document for cash", async () => {
    await expect(a().triggerInvoice({ bookingId: ID, amountCents: 1, description: "x", paymentMethod: "cash", customer })).rejects.toMatchObject({ code: "unsupported" });
  });
});

describe("SUMIT", () => {
  const a = () => sumitAdapter({ companyId: "123", apiKey: "k" }, "receipt");
  it("a payment id from the return address counts only if it is valid AND carries our reference", async () => {
    server({ "payments/get": { Status: 0, Data: { Payment: { ID: 5, ValidPayment: true, Amount: 150, ExternalIdentifier: "someone-else" } } }, "payments/list": { Status: 0, Data: { Payments: [], HasNextPage: false } } });
    expect(await a().handleWebhook({ "OG-PaymentID": "5" }, known())).toEqual({ bookingId: ID, paid: false });
    server({ "payments/get": { Status: 0, Data: { Payment: { ID: 5, ValidPayment: false, Amount: 150, ExternalIdentifier: ID } } }, "payments/list": { Status: 0, Data: { Payments: [] } } });
    expect(await a().handleWebhook({ "OG-PaymentID": "5" }, known())).toEqual({ bookingId: ID, paid: false });
  });
  it("finds the payment without any notice, and carries the document link", async () => {
    server({ "payments/list": { Status: 0, Data: { Payments: [{ ID: 7, ValidPayment: true, Amount: 150, ExternalIdentifier: ID, DocumentID: 70 }] } }, getdetails: { Status: 0, Data: { Document: { Number: 1001 }, DocumentDownloadURL: "https://app.sumit.co.il/doc" } } });
    expect(await a().handleWebhook({}, known())).toEqual({ bookingId: ID, paid: true, amountCents: 15000, transactionRef: "7", invoiceNumber: "1001", invoiceUrl: "https://app.sumit.co.il/doc" });
  });
  it("wrong keys are reported as wrong keys", async () => {
    server({ "payments/list": { Status: 1, UserErrorMessage: "Invalid credentials" } });
    await expect(a().testConnection(links)).rejects.toMatchObject({ code: "auth" });
  });
  it("issues a receipt for cash with the exact sum", async () => {
    const calls = server({ "documents/create": { Status: 0, Data: { DocumentID: 1, DocumentNumber: 55, DocumentDownloadURL: "https://app.sumit.co.il/d" } } });
    expect(await a().triggerInvoice({ bookingId: ID, amountCents: 12345, description: "תספורת", paymentMethod: "cash", customer })).toEqual({ invoiceNumber: "55", invoiceUrl: "https://app.sumit.co.il/d" });
    expect(jsonOf(calls[0])).toMatchObject({ Details: { Type: 2 }, Payments: [{ Amount: 123.45, Details_Cash: {} }], VATIncluded: true });
  });
});

describe("Morning", () => {
  const a = () => morningAdapter({ apiKeyId: "id", secret: "s" }, "invoice_receipt");
  const token = { "oauth/token": { accessToken: "T" } };
  it("the document must carry our mark; another document of the same sum is not this payment", async () => {
    server({ ...token, "/documents/search": { items: [] }, "/documents/": { id: "doc-12345678", type: 320, amount: 150, remarks: "tori:other" } });
    expect(await a().handleWebhook({ id: "doc-12345678" }, known())).toEqual({ bookingId: ID, paid: false });
    server({ ...token, "download/links": { he: "https://m.example/he" }, "/documents/": { id: "doc-12345678", type: 320, amount: 150, number: 9, remarks: `tori:${ID}` } });
    expect(await a().handleWebhook({ id: "doc-12345678" }, known())).toEqual({ bookingId: ID, paid: true, amountCents: 15000, transactionRef: "doc-12345678", invoiceNumber: "9", invoiceUrl: "https://m.example/he" });
  });
});

describe("iCount", () => {
  const a = () => icountAdapter({ token: "t", paypageId: "3" }, "receipt");
  it("the document must contain our reference", async () => {
    server({ "/doc/info": { status: true, doc: { total: 150, items: [{ description: "אחר" }] } } });
    expect(await a().handleWebhook({ docnum: "8", doctype: "invrec" }, known())).toEqual({ bookingId: ID, paid: false });
    server({ "/doc/info": { status: true, pdf_url: "https://i.example/p", doc: { total: 150, items: [{ description: "תספורת (T-6f0d9a2e00004000)" }] } } });
    expect(await a().handleWebhook({ docnum: "8", doctype: "invrec" }, known())).toMatchObject({ paid: true, amountCents: 15000, transactionRef: "invrec:8" });
  });
});

describe("what a provider may hand back", () => {
  it("a page address that is not https is refused", async () => {
    server({ createPaymentProcess: { status: 1, data: { processId: 1, processToken: "t", url: "javascript:alert(1)" } } });
    await expect(growAdapter({ userId: "u", pageCode: "p" }, false).createPaymentLink({ bookingId: ID, amountCents: 100, description: "x", customer, links })).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("the owner's choices", () => {
  it("a fixed link must be https and without credentials", () => {
    for (const url of ["http://bit.ly/x", "javascript:alert(1)", "https://u:p@x.co", "bit"]) expect(ConnectionInput.safeParse({ provider: "link", url }).success).toBe(false);
    expect(ConnectionInput.safeParse({ provider: "link", url: "https://www.bitpay.co.il/app/me/ABC" }).success).toBe(true);
  });
  it("two questions lead to one recommendation (spec §7.3)", () => {
    expect([recommend(true, true), recommend(false, true), recommend(true, false), recommend(false, false)]).toEqual(["grow", "sumit", "link", "link"]);
  });
  it("each of the three main options has a 30–45 second explainer in the fixed three-part structure (spec §7.3–7.4)", () => {
    for (const id of ["link", "sumit", "grow"]) {
      const v = PROVIDERS.find((p) => p.id === id)!.video!;
      expect(v.seconds).toBeGreaterThanOrEqual(30);
      expect(v.seconds).toBeLessThanOrEqual(45);
      expect(v.scenes.map((s) => s.at)).toEqual([0, 10, 25]);
    }
  });
});

describe("WhatsApp", () => {
  const m = { kind: "balance" as const, customer: "דנה\nכהן", business: "מספרת יעל", amountCents: 15050, url: "https://t.example/pay/x" };
  it("uses the approved wording (spec §5.1)", () => {
    expect(paymentText(m)).toBe("שלום דנה כהן, תודה שביקרת במספרת יעל! לצפייה בפרטי התור והשלמת התשלום על סך 150.50 ₪: https://t.example/pay/x . נשמח לראותך שוב!");
    expect(waLink("+972501234567", "שלום")).toBe("https://wa.me/972501234567?text=%D7%A9%D7%9C%D7%95%D7%9D");
  });
  it("sends nothing without the settings, and sends the four template parameters with them", async () => {
    const calls = server({ "graph.facebook.com": { messages: [{ id: "w" }] } });
    expect(await sendWhatsapp("+972501234567", m)).toBe(false);
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "1");
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "t");
    vi.stubEnv("WHATSAPP_TEMPLATE_PAYMENT", "tori_payment");
    expect(await sendWhatsapp("+972501234567", m)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(jsonOf(calls[0]).template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual(["דנה כהן", "מספרת יעל", "150.50", "https://t.example/pay/x"]);
  });
});
