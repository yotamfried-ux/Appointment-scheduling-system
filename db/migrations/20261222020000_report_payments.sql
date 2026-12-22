-- PAY-09: what came in and what is still unpaid, for the reports page. Read only, through the caller's own row level security.
--   received = money recorded as paid, by the local day it was paid: visits, deposits, tips and packages sold. A package punch is not money and is not counted.
--   unpaid   = visits that ended in the range (not cancelled, not a no-show) and still owe money: the same rule as `moneyOf` in modules/booking/owner/service.ts.
-- A business that never recorded a payment has no figures (`since` is null), and visits from before the first recorded payment are not called debts.
create function public.owner_payment_report(p_business uuid, p_from date, p_to date) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare b public.businesses; v_since date; v_from timestamptz; v_to timestamptz; v_received bigint; v_out jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'invalid_range' using errcode = '23514'; end if;
  select * into b from public.businesses where id = p_business;
  if not found then return null; end if;
  select (min(p.created_at) at time zone b.timezone)::date into v_since from public.appointment_payments p where p.business_id = p_business and p.status <> 'void';
  if v_since is null then return jsonb_build_object('since', null, 'receivedCents', 0, 'unpaidCents', 0, 'unpaidVisits', 0, 'unpaidCustomers', 0, 'customers', '[]'::jsonb); end if;
  v_from := p_from::timestamp at time zone b.timezone;
  v_to := (p_to + 1)::timestamp at time zone b.timezone;
  select coalesce(sum(p.amount_cents), 0) into v_received from public.appointment_payments p
  where p.business_id = p_business and p.status = 'paid' and p.method <> 'package' and p.paid_at >= v_from and p.paid_at < v_to;

  with owed as (
    select a.id, a.customer_id, a.starts_at, a.service_snapshot->>'name' as service, m.sent,
           greatest(coalesce(a.price_cents, 0) - m.paid, 0) as cents
    from public.appointments a
    cross join lateral (
      select coalesce(sum(p.amount_cents) filter (where p.status = 'paid'), 0) as paid,
             coalesce(bool_or(p.kind = 'balance' and p.status = 'paid'), false) as settled,
             coalesce(bool_or(p.kind = 'balance' and p.status = 'pending' and p.sent_at is not null), false) as sent
      from public.appointment_payments p where p.appointment_id = a.id) m
    where a.business_id = p_business and a.status in ('confirmed', 'cancellation_requested', 'completed') and a.ends_at <= now() and not m.settled
      and a.starts_at >= greatest(v_from, v_since::timestamp at time zone b.timezone) and a.starts_at < v_to
  ), per_customer as (
    select o.customer_id, sum(o.cents) as cents, count(*) as visits, min(o.starts_at) as oldest,
           jsonb_agg(jsonb_build_object('id', o.id, 'date', (o.starts_at at time zone b.timezone)::date, 'service', o.service, 'cents', o.cents, 'sent', o.sent) order by o.starts_at) as items
    from owed o where o.cents > 0 group by o.customer_id
  )
  select jsonb_build_object('unpaidCents', coalesce(sum(x.cents), 0), 'unpaidVisits', coalesce(sum(x.visits), 0), 'unpaidCustomers', count(*),
    -- the 50 largest; the totals above always cover everyone
    'customers', coalesce((select jsonb_agg(jsonb_build_object('id', t.customer_id, 'name', c.full_name, 'cents', t.cents, 'visits', t.items) order by t.cents desc, t.oldest, t.customer_id)
                           from (select * from per_customer order by cents desc, oldest, customer_id limit 50) t join public.customers c on c.id = t.customer_id), '[]'::jsonb)) into v_out
  from per_customer x;
  return v_out || jsonb_build_object('since', v_since, 'receivedCents', v_received);
end $$;

do $$ begin
  revoke all on function public.owner_payment_report(uuid, date, date) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.owner_payment_report(uuid, date, date) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on function public.owner_payment_report(uuid, date, date) from authenticated; end if;
  grant execute on function public.owner_payment_report(uuid, date, date) to tori_app;
end $$;
