// The one interface every payment provider of a BUSINESS implements (spec §4). Tori never clears money: it opens a hosted page, asks the provider what happened, and asks for a document.
export type ProviderId = "link" | "sumit" | "grow" | "morning" | "icount" | "fake";
export type CounterMethod = "cash" | "bank_transfer" | "pos";

export interface Payer {
  name: string;
  phone: string;
  email?: string | null;
}
export interface PaymentSession {
  ref: string | null;
  token: string | null;
  url: string;
  createdAt: string;
}
/** What we already know about the payment an incoming call claims to be about. The call itself proves nothing. */
export interface KnownPayment {
  bookingId: string;
  amountCents: number;
  createdAt: string;
  sessions: PaymentSession[];
}
export interface Links {
  successUrl: string;
  cancelUrl: string;
  notifyUrl: string;
  documentUrl: string;
}
export type WebhookResult = { bookingId: string; paid: false } | { bookingId: string; paid: true; amountCents: number; transactionRef: string; invoiceNumber?: string; invoiceUrl?: string };

export interface PaymentProviderAdapter {
  readonly id: ProviderId;
  /** A harmless call that proves the keys work. Throws ProviderError. */
  testConnection(links: Links): Promise<void>;
  createPaymentLink(p: { bookingId: string; amountCents: number; description: string; customer: Payer; links: Links }): Promise<{ paymentUrl: string; ref?: string; token?: string }>;
  /** `payload` only says where to look. The answer always comes from the provider itself, asked with the business' own keys. */
  handleWebhook(payload: Record<string, unknown>, known: KnownPayment): Promise<WebhookResult>;
  /** A receipt / tax invoice for money taken at the counter. */
  triggerInvoice(p: { bookingId: string; amountCents: number; description: string; paymentMethod: CounterMethod; customer: Payer }): Promise<{ invoiceNumber?: string; invoiceUrl?: string }>;
}

export type ProviderErrorCode = "auth" | "rejected" | "unavailable" | "unsupported";
/** `message` may carry the provider's own words: shown to the business owner only, never logged. */
export class ProviderError extends Error {
  constructor(
    public code: ProviderErrorCode,
    message: string,
  ) {
    super(message.slice(0, 200));
  }
}
