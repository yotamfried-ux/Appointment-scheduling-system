-- Stage 17, BIL-13/14: a paid subscription collected by us from the business (the platform's own SUMIT account).
-- billing_apply_event stays the only writer of the subscription's state; this table remembers what was asked, taken and invoiced.
create table public.billing_charges (
  id uuid primary key default gen_random_uuid(),                    -- also the reference we give the provider, so an answer can always be looked up again
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('checkout', 'renewal', 'upgrade')),
  plan_id text not null references public.plans (id),
  amount_cents int not null check (amount_cents > 0),
  period_start timestamptz not null,
  period_end timestamptz not null,
  status text not null default 'open' check (status in ('open', 'charging', 'paid', 'failed', 'uncertain')),
  attempts int not null default 0,
  attempted_at timestamptz,
  transaction_ref text unique,
  document_number text,
  document_url text check (document_url is null or document_url like 'https://%'),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  check (period_end > period_start)
);
create unique index billing_charges_one_renewal on public.billing_charges (business_id, period_start) where kind = 'renewal';  -- BIL-13: a period is collected once
create index billing_charges_business_idx on public.billing_charges (business_id, created_at desc);
create index billing_charges_open_idx on public.billing_charges (status, created_at) where status in ('open', 'charging', 'uncertain');
create index billing_charges_plan_idx on public.billing_charges (plan_id);
alter table public.subscriptions add column next_plan_id text references public.plans (id);   -- a cheaper plan waits for the end of the period already paid
grant select (next_plan_id) on public.subscriptions to tori_app;
create index subscriptions_next_plan_idx on public.subscriptions (next_plan_id);

alter table public.billing_charges enable row level security;
alter table public.billing_charges force row level security;
revoke all on public.billing_charges from public;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'tori_app', 'tori_service', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.billing_charges from %I', r); end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'tori_user') then execute 'create policy billing_charges_owner_all on public.billing_charges for all to tori_user using (true) with check (true)'; end if;
end $$;
create policy billing_charges_service_all on public.billing_charges for all to tori_service using (true) with check (true);
create policy billing_charges_postgres_all on public.billing_charges for all to postgres using (true) with check (true);
create policy billing_charges_select on public.billing_charges for select to tori_app using (private.is_member(business_id, 'admin'));
grant select (id, business_id, kind, plan_id, amount_cents, period_start, period_end, status, document_number, document_url, paid_at, created_at) on public.billing_charges to tori_app;

/* The owner chose a plan and is about to pay on the hosted page. What is already paid for (or free) is never lost: the new month starts when it ends. */
create function private.billing_checkout_open(p_business uuid, p_plan text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; p public.plans; v_start timestamptz; v_id uuid;
begin
  select * into s from public.subscriptions where business_id = p_business for update;
  select * into p from public.plans where id = p_plan and active and price_cents > 0;
  if s.business_id is null or p.id is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  v_start := case when s.status = 'trialing' then greatest(now(), coalesce(s.trial_ends_at, now()))
                  when s.status = 'past_due' and s.provider = 'sumit' and s.grace_until > now() then coalesce(s.current_period_end, now())   -- the days of grace were used
                  when s.provider = 'sumit' then greatest(now(), coalesce(s.current_period_end, now()))
                  else now() end;
  select id into v_id from public.billing_charges where business_id = p_business and kind = 'checkout' and status = 'open' and plan_id = p.id and amount_cents = p.price_cents and created_at > now() - interval '30 minutes' order by created_at desc limit 1;
  if v_id is null then
    insert into public.billing_charges (business_id, kind, plan_id, amount_cents, period_start, period_end) values (p_business, 'checkout', p.id, p.price_cents, v_start, v_start + interval '1 month') returning id into v_id;
  end if;
  return private.billing_charge_json(v_id);
end $$;

create function private.billing_charge_json(p_id uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'businessId', c.business_id, 'businessName', b.name, 'kind', c.kind, 'status', c.status, 'planId', c.plan_id, 'planName', p.name, 'amountCents', c.amount_cents, 'createdAt', c.created_at,
    'attempts', c.attempts, 'customerId', s.external_customer_id, 'periodEnd', c.period_end)
  from public.billing_charges c join public.businesses b on b.id = c.business_id join public.plans p on p.id = c.plan_id join public.subscriptions s on s.business_id = c.business_id where c.id = p_id
$$;

/* Reserves the renewal of a period. The row is written before the card is charged, so two runners, or a crash in the middle, can never take the money twice. */
create function private.billing_renewal_reserve(p_now timestamptz) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; p public.plans; v_id uuid;
begin
  select su.* into s from public.subscriptions su join public.businesses b on b.id = su.business_id
  where su.provider = 'sumit' and su.external_customer_id is not null and not su.cancel_at_period_end and su.current_period_end <= p_now
    and (su.status = 'active' or (su.status = 'past_due' and su.grace_until > p_now))
    and b.deletion_requested_at is null and b.suspended_at is null
    and not exists (select 1 from public.billing_charges c where c.business_id = su.business_id and c.kind = 'renewal' and c.period_start = su.current_period_end
                    and (c.status <> 'failed' or c.attempted_at > p_now - interval '20 hours'))                -- a refusal is tried again once a day; an unknown answer never
  order by su.current_period_end limit 1 for update of su skip locked;
  if s.business_id is null then return null; end if;
  select * into p from public.plans where id = coalesce(s.next_plan_id, s.plan_id);
  if p.id is null or p.price_cents <= 0 then return null; end if;
  insert into public.billing_charges as c (business_id, kind, plan_id, amount_cents, period_start, period_end, status, attempts, attempted_at)
  values (s.business_id, 'renewal', p.id, p.price_cents, s.current_period_end, s.current_period_end + interval '1 month', 'charging', 1, p_now)
  on conflict (business_id, period_start) where kind = 'renewal' do update set status = 'charging', attempts = c.attempts + 1, attempted_at = p_now, plan_id = excluded.plan_id, amount_cents = excluded.amount_cents where c.status = 'failed'
  returning id into v_id;
  return case when v_id is null then null else private.billing_charge_json(v_id) end;
end $$;

/* Moving to a dearer plan in the middle of a paid month: only the difference for the days that are left. A cheaper one waits for the renewal. */
create function private.billing_plan_change(p_business uuid, p_plan text, p_now timestamptz) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; p public.plans; cur public.plans; v_cents int; v_id uuid;
begin
  select * into s from public.subscriptions where business_id = p_business for update;
  select * into p from public.plans where id = p_plan and active and price_cents > 0;
  select * into cur from public.plans where id = s.plan_id;
  if p.id is null or s.status <> 'active' or s.provider <> 'sumit' or s.external_customer_id is null or s.current_period_end <= p_now then raise exception 'invalid_transition' using errcode = 'P0001'; end if;
  if exists (select 1 from public.billing_charges where business_id = p_business and kind = 'upgrade' and status in ('charging', 'uncertain')) then raise exception 'in_progress' using errcode = 'P0001'; end if;
  if p.price_cents <= cur.price_cents then
    update public.subscriptions set next_plan_id = nullif(p.id, s.plan_id), updated_at = now() where business_id = p_business;
    perform private.audit_write(p_business, 'billing.plan_scheduled', 'subscription', p_business::text, jsonb_build_object('plan', p.id));
    return jsonb_build_object('scheduled', true);
  end if;
  v_cents := greatest(100, ceil((p.price_cents - cur.price_cents) * least(1.0, extract(epoch from s.current_period_end - p_now) / extract(epoch from interval '30 days')))::int);
  insert into public.billing_charges (business_id, kind, plan_id, amount_cents, period_start, period_end, status, attempts, attempted_at) values (p_business, 'upgrade', p.id, v_cents, p_now, s.current_period_end, 'charging', 1, p_now) returning id into v_id;
  return private.billing_charge_json(v_id);
end $$;

/* The answer of the provider, once. 'paid' needs the exact amount and an unused reference. */
create function private.billing_charge_settle(p_id uuid, p_outcome text, p_cents int, p_ref text, p_customer text, p_document_number text, p_document_url text) returns text language plpgsql security definer set search_path = '' as $$
declare c public.billing_charges; s public.subscriptions; v jsonb;
begin
  select * into c from public.billing_charges where id = p_id for update;
  if not found then return 'missing'; end if;
  if c.status = 'paid' then return 'paid'; end if;
  if p_outcome = 'uncertain' then update public.billing_charges set status = 'uncertain' where id = c.id; return 'uncertain'; end if;
  if p_outcome = 'failed' then
    update public.billing_charges set status = 'failed' where id = c.id;
    if c.kind = 'renewal' then perform private.billing_apply_event('sumit', 'charge:' || c.id || ':failed:' || c.attempts, 'payment.failed', now(), c.business_id, '{}'::jsonb); end if;
    return 'failed';
  end if;
  if p_outcome <> 'paid' then raise exception 'invalid_input' using errcode = '23514'; end if;
  if p_ref is null or p_cents is distinct from c.amount_cents or exists (select 1 from public.billing_charges where transaction_ref = p_ref) then
    update public.billing_charges set status = 'uncertain' where id = c.id;
    return 'mismatch';
  end if;
  select * into s from public.subscriptions where business_id = c.business_id for update;
  -- two pages can be open and both paid: the second month is added after the first, not swallowed
  if c.kind = 'checkout' and s.provider = 'sumit' and s.status = 'active' and s.current_period_end > c.period_start then
    c.period_start := s.current_period_end; c.period_end := s.current_period_end + interval '1 month';
  end if;
  update public.billing_charges set status = 'paid', transaction_ref = p_ref, document_number = p_document_number, document_url = case when p_document_url like 'https://%' then p_document_url end, paid_at = now(), period_start = c.period_start, period_end = c.period_end where id = c.id;
  v := private.billing_apply_event('sumit', 'charge:' || c.id, 'payment.succeeded', now(), c.business_id,
    jsonb_build_object('planId', c.plan_id, 'currentPeriodEnd', c.period_end, 'cancelAtPeriodEnd', false, 'externalCustomerId', coalesce(p_customer, '')));
  update public.subscriptions set next_plan_id = null where business_id = c.business_id;
  return 'paid';
end $$;

/* Asked but not answered: hosted pages of the last two days, and charges whose answer never arrived. The job reads them from the provider. */
create function private.billing_charges_to_check(p_now timestamptz) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.billing_charge_json(x.id)), '[]'::jsonb) from (
    select id from public.billing_charges
    where (status = 'open' and created_at between p_now - interval '2 days' and p_now - interval '3 minutes')
       or (status = 'charging' and attempted_at < p_now - interval '10 minutes')
       or (status = 'uncertain' and created_at > p_now - interval '40 days')
    order by created_at limit 30) x
$$;

create function private.billing_owner_change(p_business uuid, p_cancel boolean) returns void language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions;
begin
  select * into s from public.subscriptions where business_id = p_business for update;
  if s.provider is distinct from 'sumit' or (p_cancel and s.status not in ('active', 'past_due')) or (not p_cancel and not (s.status = 'canceled' and s.current_period_end > now())) then raise exception 'invalid_transition' using errcode = 'P0001'; end if;
  perform private.billing_apply_event('sumit', 'owner:' || gen_random_uuid(), case when p_cancel then 'subscription.canceled' else 'subscription.updated' end, now(), p_business,
    case when p_cancel then '{"cancelAtPeriodEnd": true}'::jsonb else '{"status": "active", "cancelAtPeriodEnd": false}'::jsonb end);
end $$;

create function public.billing_checkout_open(p_business uuid, p_plan text) returns jsonb language sql security invoker set search_path = '' as $$ select private.billing_checkout_open(p_business, p_plan) $$;
create function public.billing_charge_json(p_id uuid) returns jsonb language sql stable security invoker set search_path = '' as $$ select private.billing_charge_json(p_id) $$;
create function public.billing_renewal_reserve(p_now timestamptz) returns jsonb language sql security invoker set search_path = '' as $$ select private.billing_renewal_reserve(p_now) $$;
create function public.billing_plan_change(p_business uuid, p_plan text, p_now timestamptz) returns jsonb language sql security invoker set search_path = '' as $$ select private.billing_plan_change(p_business, p_plan, p_now) $$;
create function public.billing_charge_settle(p_id uuid, p_outcome text, p_cents int, p_ref text, p_customer text, p_document_number text, p_document_url text) returns text language sql security invoker set search_path = '' as $$ select private.billing_charge_settle(p_id, p_outcome, p_cents, p_ref, p_customer, p_document_number, p_document_url) $$;
create function public.billing_charges_to_check(p_now timestamptz) returns jsonb language sql stable security invoker set search_path = '' as $$ select private.billing_charges_to_check(p_now) $$;
create function public.billing_owner_change(p_business uuid, p_cancel boolean) returns void language sql security invoker set search_path = '' as $$ select private.billing_owner_change(p_business, p_cancel) $$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private') and p.proname in ('billing_checkout_open', 'billing_charge_json', 'billing_renewal_reserve', 'billing_plan_change', 'billing_charge_settle', 'billing_charges_to_check', 'billing_owner_change') loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'tori_app'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    execute format('grant execute on function %s to tori_service', f.sig);  -- only the server moves money; the owner's request is checked before it gets here
  end loop;
end $$;
