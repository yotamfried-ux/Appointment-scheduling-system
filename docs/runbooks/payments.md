# Payments of customers to a business (stage 17)

The business's own provider takes the money; Tori holds a status, a reference and a link. Refunds, chargebacks and tax documents are handled at the provider.

## 1. First release (order matters)
1. Back up `tori_db`. Apply `supabase/migrations/20261222000000_merchant_payments.sql`, then `20261222010000_subscription_charges.sql`, then `20261222020000_report_payments.sql` (the reports page reads it), with the schema job (`tori-schema-sync` / `pg-migrator`). **Before** the new revision: the new code reads the new tables.
2. Check: `psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f supabase/tests/database/360_payments_isolation.sql` prints `PASS` and leaves nothing behind.
3. Secret Manager → Cloud Run: `PAYMENTS_ENCRYPTION_KEY` = `openssl rand -base64 32`. Keep a copy in a safe place: without it every business has to enter its keys again.
4. Deploy. `APP_ENV=production npm run check:env` must pass.
5. Create the `payments` scheduler job (`docs/runbooks/jobs.md` §2). Without it unpaid deposit holds are not released and subscriptions are not renewed; the monitor reports it as stale.

Rollback of the code alone is safe: the old code ignores the new tables.

## 2. Verify each provider with a real account (NOT done yet for any of them)
With a business you own: connect → "בדוק חיבור" → a link for ₪1 → pay with a real card → the visit turns "שולם" → the document opens → refund at the provider.
Written from official documentation and published clients; confirm these points first:

| Provider | To confirm |
|---|---|
| SUMIT | `ExternalIdentifier` comes back in `/billing/payments/list/` and `/get/` (without it no payment is ever confirmed); `Details_Cash` when documenting cash |
| Grow | the three values of the payment page; `approveTransaction`; the document notice arrives at `/document` |
| Morning | the body of the documents search; the clearing plug-in is active |
| iCount | `unitprice_incvat`; the name of the total in the document answer |

## 3. "The customer paid and the calendar does not show it"
A notice from a provider is only a hint: we ask the provider with the business's keys, every 5 minutes for unanswered payments.
```sql
select id, status, provider, amount_cents, transaction_ref, document_status, created_at, paid_at from appointment_payments where business_id = '<id>' order by created_at desc limit 20;
select action, meta, created_at from audit_log where business_id = '<id>' and action like 'payment.%' order by created_at desc limit 20;
```
- `payment.amount_mismatch`: the provider confirmed another sum. It is not marked paid on purpose; the business checks at the provider and marks it by hand.
- Connection `failed`: a key was revoked. The business reconnects.
- Never change `status` with SQL: the owner has "התקבל, סימון כשולם", which is recorded.

## 4. Automatic WhatsApp
Needs a WhatsApp Business account, a number and two approved **utility** templates in Hebrew with four body parameters (customer, business, amount, link):
- `WHATSAPP_TEMPLATE_PAYMENT`: `שלום {{1}}, תודה שביקרת ב{{2}}! לצפייה בפרטי התור והשלמת התשלום על סך {{3}} ₪: {{4}} . נשמח לראותך שוב!`
- `WHATSAPP_TEMPLATE_DEPOSIT`: `שלום {{1}}, כדי לשריין את התור ב{{2}} יש להשלים מקדמה על סך {{3}} ₪: {{4}} . התור נשמר עבורך לחצי שעה.`

Then set `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` (permanent system-user token) and the names. Without them nothing breaks: the owner's own WhatsApp opens with the same text.

## 5. Rotate the encryption key
Move the current value to `PAYMENTS_ENCRYPTION_KEY_PREVIOUS`, set a new `PAYMENTS_ENCRYPTION_KEY`, deploy. Saved connections keep opening with the old key and are written with the new one when a business saves again. Remove the old key only when every business has. If the key leaked: every business must revoke its API key at its provider.
