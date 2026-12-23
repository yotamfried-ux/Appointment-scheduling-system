# Subscriptions look wrong / a payment webhook failed

Subscription state is changed in exactly one place: `billing_apply_event`, fed by a verified webhook (or by a platform admin). Returning from a payment page changes nothing.

1. **What did we receive?**
   ```sql
   select received_at, provider, type, outcome, occurred_at from billing_events where business_id = '<id>' order by received_at desc limit 20;
   select status, plan_id, current_period_end, grace_until, last_event_at, provider from subscriptions where business_id = '<id>';
   ```
   Outcomes: `applied`; `duplicate` (same event twice, harmless); `stale` (an older event arriving after a newer one, ignored on purpose); `unknown_business`; `invalid_plan` / `invalid_status` (the provider sent something we do not know: fix the plan mapping).
2. **No events at all** after a payment → the provider cannot reach the webhook, or the signature fails. Check the provider dashboard's delivery log; in our logs look for `billing webhook rejected` (reason `signature` = wrong secret, `invalid` = malformed payload). Re-send from the provider after fixing.
3. **Fix a business by hand** (a platform admin with MFA; recorded in the audit log, visible to the business):
   `POST /api/admin/billing/subscription` `{ businessId, planId, status, periodEnd, reason }`, or an entitlement override with an expiry: `POST /api/admin/billing/override`. Admins are added by SQL: `insert into platform_admins (user_id) values ('<auth user id>')` (the user must have MFA enrolled).
4. **Customer says "I paid and nothing changed"** → look at step 1. Tell them their bookings keep working during a grace period; never ask them to pay twice.
5. **Everything degraded at once** → check `select count(*) from subscriptions where status = 'trialing' and trial_ends_at < now()`: a batch of trials ended. That is the policy working, not a fault.

**Done when:** `subscription_state` is what the provider says, and the business sees it on `/settings/billing`.


# The paid subscription through SUMIT (`BILLING_PROVIDER=sumit`)

**Switch on:** set `SUMIT_COMPANY_ID`, `SUMIT_API_KEY` and `BILLING_PROVIDER=sumit`; the `payments` job must run every 5 minutes. Prices are the rows of `plans` (`price_cents`, VAT included; today's 79 / 149 are placeholders). **Not tested with a live account**: first pay with your own test business, check that the invoice is right, then set that business's `current_period_end` to now and see one renewal and one invoice.

How it works: the first month is paid on SUMIT's page, which keeps the card. Each charge is a row in `billing_charges`, written **before** SUMIT is asked, and its id travels as `ExternalIdentifier`.

```sql
select id, kind, status, amount_cents, attempts, attempted_at, transaction_ref, document_number, period_start, period_end from billing_charges where business_id = '<id>' order by created_at desc;
```
| status | Meaning | What to do |
|---|---|---|
| `open` | page opened, nobody paid | nothing |
| `paid` | confirmed, subscription extended | nothing |
| `failed` | the card was refused | nothing: 7 days of grace, one try a day, the owner sees it and can pay with another card |
| `uncertain` | no clear answer, or another sum. You got an e-mail. **It is never charged again by itself**; every run looks it up at SUMIT | find the id in SUMIT. Paid → it settles by itself within 5 minutes; if not: `select private.billing_charge_settle('<id>','paid',<agorot>,'<SUMIT payment id>',null,'<document no>',null)`. Not paid → `select private.billing_charge_settle('<id>','failed',null,null,null,null,null)`, and the next run tries again |

A refund is made in SUMIT (with a credit document). To end the subscription at once as well, use step 3 above.
