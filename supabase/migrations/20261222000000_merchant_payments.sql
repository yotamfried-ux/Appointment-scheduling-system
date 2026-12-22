-- Stage 17: payments from customers to the business through the BUSINESS' OWN provider (BYOG), prepaid packages and support tickets.
-- Tori never holds money, card data or documents: only an amount, a status, a reference and a link. See docs/plans/stage-17-byog-payments.md.

-- ------------------------------------------------------------------ tables
create table public.payment_connections (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  provider text not null check (provider in ('link', 'sumit', 'grow', 'morning', 'icount', 'fake')),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 2000),  -- nothing secret: the fixed link, the document kind
  status text not null default 'untested' check (status in ('untested', 'ok', 'failed')),
  tested_at timestamptz,
  send_link_on_complete boolean not null default true,
  deposit_enabled boolean not null default false,
  deposit_cents int not null default 5000 check (deposit_cents between 100 and 1000000),
  auto_document boolean not null default true,
  updated_at timestamptz not null default now()
);
-- The merchant's keys, encrypted by the application (AES-256-GCM). No policy and no grant for tori_app: a signed-in user can never read this table, whatever the query.
create table public.payment_credentials (
  business_id uuid primary key references public.payment_connections (business_id) on delete cascade,
  provider text not null,
  ciphertext text not null check (ciphertext like 'v1.%' and char_length(ciphertext) <= 4000),
  updated_at timestamptz not null default now()
);
create table public.customer_packages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  total_uses int not null check (total_uses between 1 and 200),
  used int not null default 0 check (used >= 0 and used <= total_uses),   -- PAY-07: never below zero left
  price_cents int not null check (price_cents between 0 and 10000000),
  active boolean not null default false,                                    -- usable only once it is paid for
  created_at timestamptz not null default now()
);
create table public.appointment_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  appointment_id uuid references public.appointments (id) on delete cascade,
  package_id uuid references public.customer_packages (id) on delete cascade,
  kind text not null check (kind in ('balance', 'deposit', 'package')),
  method text not null check (method in ('link', 'cash', 'bank_transfer', 'pos', 'package')),
  provider text,
  amount_cents int not null check (amount_cents between 0 and 10000000),
  description text not null check (char_length(description) between 1 and 200),
  status text not null default 'pending' check (status in ('pending', 'paid', 'void')),
  public_token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  sent_at timestamptz,
  sent_via text check (sent_via in ('whatsapp', 'manual')),
  transaction_ref text,
  document_number text,
  document_url text,
  document_status text not null default 'none' check (document_status in ('none', 'issued', 'failed')),
  paid_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'package') = (appointment_id is null)),
  check ((kind = 'package' or method = 'package') = (package_id is not null))
);
-- One row per hosted page opened at the provider. A customer may open the link twice and pay in the first tab, so every page stays checkable.
create table public.payment_sessions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  payment_id uuid not null references public.appointment_payments (id) on delete cascade,
  external_ref text,
  external_token text,                                                      -- the provider asks not to show this to customers: no access for tori_app
  url text not null,
  created_at timestamptz not null default now()
);
create index payment_sessions_payment_idx on public.payment_sessions (payment_id, created_at desc);
create index payment_sessions_business_idx on public.payment_sessions (business_id, created_at desc);
create index appointment_payments_business_idx on public.appointment_payments (business_id, created_at desc);
create index appointment_payments_appointment_idx on public.appointment_payments (appointment_id);
create index appointment_payments_package_idx on public.appointment_payments (package_id);
create unique index appointment_payments_transaction_key on public.appointment_payments (business_id, provider, transaction_ref) where transaction_ref is not null;  -- PAY-03: one provider payment settles one thing
create unique index appointment_payments_one_punch on public.appointment_payments (appointment_id) where method = 'package' and status = 'paid';                      -- PAY-07: one punch per visit
create index customer_packages_customer_idx on public.customer_packages (business_id, customer_id);
create index customer_packages_customer_fk_idx on public.customer_packages (customer_id);

create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null,
  kind text not null check (kind in ('bug', 'support', 'feature_request', 'feedback')),
  message text not null check (char_length(btrim(message)) between 5 and 2000),
  context jsonb not null default '{}'::jsonb check (octet_length(context::text) <= 2000),
  status text not null default 'open' check (status in ('open', 'handed_off', 'solved', 'closed')),
  auto_replies int not null default 0 check (auto_replies between 0 and 3),     -- the hard ceiling on automatic answers, held by the database
  created_at timestamptz not null default now()
);
create table public.support_messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  ticket_id uuid not null references public.support_tickets (id) on delete cascade,
  author text not null check (author in ('user', 'auto', 'team')),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index support_messages_ticket_idx on public.support_messages (ticket_id, created_at);
create index support_messages_business_idx on public.support_messages (business_id);
create index support_tickets_business_idx on public.support_tickets (business_id, created_at desc);

-- a booking that waits for its deposit
alter table public.appointments
  add column deposit_cents int check (deposit_cents is null or deposit_cents > 0),
  add column deposit_due_at timestamptz,
  add column deposit_paid_at timestamptz,
  add column deposit_then text check (deposit_then in ('confirmed', 'pending'));
create index appointments_deposit_due_idx on public.appointments (deposit_due_at) where deposit_due_at is not null and deposit_paid_at is null and status = 'pending';

-- ------------------------------------------------------------------ row level security (same shape as 20261217000000)
do $$
declare t text;
begin
  foreach t in array array['payment_connections', 'payment_credentials', 'customer_packages', 'appointment_payments', 'payment_sessions', 'support_tickets', 'support_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('create policy %I on public.%I for all to tori_service using (true) with check (true)', t || '_service_all', t);
    execute format('create policy %I on public.%I for all to postgres using (true) with check (true)', t || '_postgres_all', t);
    if exists (select 1 from pg_roles where rolname = 'tori_user') then
      execute format('create policy %I on public.%I for all to tori_user using (true) with check (true)', t || '_owner_all', t);
    end if;
    execute format('revoke all on public.%I from public, tori_app', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on public.%I from anon', t); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on public.%I from authenticated', t); end if;
    execute format('grant select, insert, update, delete on public.%I to tori_service', t);
  end loop;
end $$;
create policy payment_connections_select on public.payment_connections for select to tori_app using (private.is_member(business_id, 'staff'));
create policy customer_packages_select on public.customer_packages for select to tori_app using (private.is_member(business_id, 'staff'));
create policy appointment_payments_select on public.appointment_payments for select to tori_app using (private.is_member(business_id, 'staff'));
create policy support_tickets_select on public.support_tickets for select to tori_app using (private.is_member(business_id, 'admin') or (user_id = (select auth.uid()) and private.is_member(business_id, 'staff')));
create policy support_messages_select on public.support_messages for select to tori_app using (exists (select 1 from public.support_tickets t where t.id = ticket_id));
grant select on public.payment_connections, public.customer_packages, public.support_tickets, public.support_messages to tori_app;
grant select (id, business_id, appointment_id, package_id, kind, method, provider, amount_cents, description, status, public_token, sent_at, sent_via, transaction_ref,
              document_number, document_url, document_status, paid_at, created_at) on public.appointment_payments to tori_app;

-- ------------------------------------------------------------------ the owner's side: every change goes through a checked, audited function
create function private.payment_connection_save_impl(p_business uuid, p_provider text, p_settings jsonb, p_ciphertext text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_old text;
begin
  if not private.is_member(p_business, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  select provider into v_old from public.payment_connections where business_id = p_business for update;
  if p_provider <> 'link' and p_ciphertext is null and (v_old is distinct from p_provider or not exists (select 1 from public.payment_credentials where business_id = p_business and provider = p_provider)) then
    raise exception 'credentials_required' using errcode = '23514';
  end if;
  insert into public.payment_connections (business_id, provider, settings, status) values (p_business, p_provider, coalesce(p_settings, '{}'::jsonb), case when p_provider = 'link' then 'ok' else 'untested' end)
  on conflict (business_id) do update set provider = excluded.provider, settings = excluded.settings, status = excluded.status, tested_at = null, updated_at = now(),
    deposit_enabled = case when excluded.provider = 'link' then false else public.payment_connections.deposit_enabled end;      -- a fixed link cannot tell us that it was paid
  if p_ciphertext is not null then
    insert into public.payment_credentials (business_id, provider, ciphertext) values (p_business, p_provider, p_ciphertext)
    on conflict (business_id) do update set provider = excluded.provider, ciphertext = excluded.ciphertext, updated_at = now();
  elsif v_old is distinct from p_provider then
    delete from public.payment_credentials where business_id = p_business;                                                      -- keys of a provider no longer used are not kept
  end if;
  perform private.audit_write(p_business, 'payments.connection_saved', 'business', p_business::text, jsonb_build_object('from', v_old, 'to', p_provider, 'newKeys', p_ciphertext is not null));
end $$;

create function private.payment_options_save_impl(p_business uuid, p_send_link boolean, p_deposit boolean, p_deposit_cents int, p_auto_document boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.payment_connections;
begin
  if not private.is_member(p_business, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into c from public.payment_connections where business_id = p_business for update;
  if not found then raise exception 'not_connected' using errcode = 'P0001'; end if;
  if p_deposit and (c.provider = 'link' or c.status <> 'ok') then raise exception 'deposit_needs_provider' using errcode = 'P0001'; end if;
  update public.payment_connections set send_link_on_complete = p_send_link, deposit_enabled = p_deposit, deposit_cents = p_deposit_cents, auto_document = p_auto_document, updated_at = now() where business_id = p_business;
  perform private.audit_write(p_business, 'payments.options_saved', 'business', p_business::text, jsonb_build_object('sendLink', p_send_link, 'deposit', p_deposit, 'depositCents', p_deposit_cents, 'autoDocument', p_auto_document));
end $$;

create function private.payment_connection_remove_impl(p_business uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member(p_business, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.payment_connections where business_id = p_business;                                                         -- the keys go with it (cascade)
  perform private.audit_write(p_business, 'payments.connection_removed', 'business', p_business::text, '{}'::jsonb);
end $$;

/* What is still owed for a visit: its price less everything paid. A punch covers the visit. */
create function private.appointment_balance(p_appointment uuid) returns int language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.appointment_payments p where p.appointment_id = a.id and p.status = 'paid' and p.kind = 'balance') then 0
    else greatest(a.price_cents - coalesce((select sum(p.amount_cents) from public.appointment_payments p where p.appointment_id = a.id and p.status = 'paid'), 0), 0)::int end
  from public.appointments a where a.id = p_appointment
$$;

/* Ask for the balance by link, or record that it was paid on the spot. The caller may change the amount (products, a tip). One open request per visit: a new one replaces it. */
create function private.payment_request_core(p_appointment uuid, p_method text, p_amount_cents int, p_actor uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.appointments; c public.payment_connections; v public.appointment_payments;
begin
  select * into a from public.appointments where id = p_appointment for update;
  if p_method not in ('link', 'cash', 'bank_transfer', 'pos') or p_amount_cents <= 0 then raise exception 'invalid_input' using errcode = '23514'; end if;
  if a.status not in ('confirmed', 'completed', 'no_show') then raise exception 'invalid_transition' using errcode = 'P0001'; end if;
  if exists (select 1 from public.appointment_payments where appointment_id = a.id and kind = 'balance' and status = 'paid') then raise exception 'already_paid' using errcode = 'P0001'; end if;
  select * into c from public.payment_connections where business_id = a.business_id;
  if p_method = 'link' and (not found or c.status <> 'ok') then raise exception 'not_connected' using errcode = 'P0001'; end if;
  if p_method = 'link' then
    select * into v from public.appointment_payments where appointment_id = a.id and kind = 'balance' and method = 'link' and status = 'pending' and amount_cents = p_amount_cents and provider = c.provider;
    if found then return jsonb_build_object('id', v.id, 'token', v.public_token, 'status', v.status); end if;                    -- asking twice for the same amount is the same request
  end if;
  update public.appointment_payments set status = 'void', updated_at = now() where appointment_id = a.id and kind = 'balance' and status = 'pending';
  insert into public.appointment_payments (business_id, appointment_id, kind, method, provider, amount_cents, description, status, paid_at, created_by)
  values (a.business_id, a.id, 'balance', p_method, c.provider, p_amount_cents, left(coalesce(a.service_snapshot->>'name', 'תור'), 120) || ' · ' || a.reference,
          case when p_method = 'link' then 'pending' else 'paid' end, case when p_method = 'link' then null else now() end, p_actor)
  returning * into v;
  perform private.audit_write(a.business_id, 'payment.' || case when p_method = 'link' then 'requested' else 'recorded' end, 'appointment', a.id::text, jsonb_build_object('method', p_method, 'amountCents', p_amount_cents, 'automatic', p_actor is null));
  return jsonb_build_object('id', v.id, 'token', v.public_token, 'status', v.status);
end $$;
create function private.payment_request_impl(p_appointment uuid, p_method text, p_amount_cents int) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.appointments a where a.id = p_appointment and private.is_member(a.business_id, 'staff')) then raise exception 'forbidden' using errcode = '42501'; end if;
  return private.payment_request_core(p_appointment, p_method, p_amount_cents, (select auth.uid()));
end $$;
/* Toggle 1: a finished visit that is still unpaid gets its payment request without anyone pressing a button. Once per visit; only visits that ended in the last day. */
create function private.payment_requests_due(p_now timestamptz default now()) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a record; v jsonb := '[]'::jsonb;
begin
  for a in select x.id, private.appointment_balance(x.id) as owed from public.appointments x join public.payment_connections k on k.business_id = x.business_id and k.status = 'ok' and k.send_link_on_complete
           where x.status = 'completed' and x.price_cents > 0 and x.ends_at between p_now - interval '24 hours' and p_now
             and not exists (select 1 from public.appointment_payments p where p.appointment_id = x.id and p.kind = 'balance')
             and not exists (select 1 from public.customer_packages g where g.business_id = x.business_id and g.customer_id = x.customer_id and g.active and g.used < g.total_uses)  -- a package holder is a punch, not a bill: the owner decides
           order by x.ends_at limit 50 loop
    if a.owed > 0 then v := v || jsonb_build_array(private.payment_request_core(a.id, 'link', a.owed, null)->'id'); end if;
  end loop;
  return v;
end $$;

/* The owner says it was paid (fixed link, or a provider payment they saw themselves), or takes back a mistake. A payment confirmed by a provider cannot be taken back here: refunds are made at the provider. */
create function private.payment_mark_impl(p_payment uuid, p_paid boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.appointment_payments;
begin
  select * into v from public.appointment_payments where id = p_payment for update;
  if not found or not private.is_member(v.business_id, 'staff') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_paid then
    if v.status <> 'pending' then raise exception 'invalid_transition' using errcode = 'P0001'; end if;
    update public.appointment_payments set status = 'paid', paid_at = now(), updated_at = now() where id = v.id;
    perform private.payment_effects(v.id);
  else
    if v.status = 'void' or v.transaction_ref is not null or v.document_number is not null or v.method = 'package' or (v.kind <> 'balance' and v.status = 'paid') then raise exception 'invalid_transition' using errcode = 'P0001'; end if;
    update public.appointment_payments set status = 'void', paid_at = null, updated_at = now() where id = v.id;
  end if;
  perform private.audit_write(v.business_id, case when p_paid then 'payment.marked_paid' else 'payment.voided' end, 'payment', v.id::text, jsonb_build_object('kind', v.kind, 'amountCents', v.amount_cents));
  return jsonb_build_object('id', v.id, 'status', case when p_paid then 'paid' else 'void' end);
end $$;

-- ------------------------------------------------------------------ the state guard, unchanged except for two narrow doors: a deposit that was paid after its hold ended, and joining two customer cards (which this guard used to refuse whenever the card had an appointment)
CREATE OR REPLACE FUNCTION private.appointments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_anon boolean := coalesce(current_setting('app.anonymizing', true), '') = 'on';
        v_move boolean := coalesce(current_setting('app.rescheduling', true), '') = 'on';
        v_merge boolean := coalesce(current_setting('app.merging_customers', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.resources r where r.id = new.resource_id and r.business_id = new.business_id)
       or not exists (select 1 from public.services s where s.id = new.service_id and s.business_id = new.business_id)
       or not exists (select 1 from public.customers c where c.id = new.customer_id and c.business_id = new.business_id) then
      raise exception 'tenant_mismatch' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.business_id <> old.business_id or (not v_move and new.resource_id <> old.resource_id) or (not v_merge and new.customer_id <> old.customer_id) or (not v_move and new.service_id <> old.service_id)
     or (not v_move and (new.starts_at <> old.starts_at or new.ends_at <> old.ends_at or new.blocked_until <> old.blocked_until or new.rescheduled_count <> old.rescheduled_count))
     or (not v_move and new.resource_chosen <> old.resource_chosen)
     or new.reference <> old.reference
     or (not v_move and (new.service_snapshot <> old.service_snapshot or new.price_cents <> old.price_cents or new.out_of_availability <> old.out_of_availability))
     or new.location <> old.location or new.source <> old.source
     or (not v_anon and (new.intake <> old.intake or new.owner_note is distinct from old.owner_note))
     or (new.contact_email is distinct from old.contact_email and not (v_anon and new.contact_email is null) and not (v_merge and old.contact_email is null)) then
    raise exception 'appointment_immutable' using errcode = 'P0001';
  end if;
  if v_move and new.resource_id <> old.resource_id and not exists (select 1 from public.resources r where r.id = new.resource_id and r.business_id = new.business_id) then
    raise exception 'tenant_mismatch' using errcode = 'P0001';
  end if;
  if new.status <> old.status and not (
       (old.status = 'pending' and new.status in ('confirmed','cancelled_by_business','cancelled_by_customer'))
    or (old.status = 'confirmed' and new.status in ('completed','no_show','cancelled_by_customer','cancelled_by_business','cancellation_requested'))
    or (old.status = 'cancellation_requested' and new.status in ('cancelled_by_customer','cancelled_by_business','confirmed'))
    or (old.status = 'completed' and new.status = 'no_show')
    or (old.status = 'no_show' and new.status = 'completed')
    or (v_move and old.status = 'confirmed' and new.status = 'pending')
    or (coalesce(current_setting('app.deposit_paid_late', true), '') = 'on' and old.status = 'cancelled_by_business' and old.deposit_due_at is not null and new.status in ('pending','confirmed'))
  ) then
    raise exception 'invalid_transition' using errcode = 'P0001';
  end if;
  return new;
end $function$;

-- ------------------------------------------------------------------ what a confirmed payment does
create function private.payment_effects(p_payment uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v public.appointment_payments; a public.appointments;
begin
  select * into v from public.appointment_payments where id = p_payment;
  if v.kind = 'package' then
    update public.customer_packages set active = true where id = v.package_id;
  elsif v.kind = 'deposit' then
    select * into a from public.appointments where id = v.appointment_id for update;
    update public.appointments set deposit_paid_at = coalesce(deposit_paid_at, now()), status = case when status = 'pending' and deposit_then = 'confirmed' then 'confirmed' else status end where id = a.id;
    if a.status = 'cancelled_by_business' and a.deposit_paid_at is null and a.deposit_due_at < now() and a.starts_at > now() then  -- paid after the hold ended: the time is theirs again if nobody took it
      begin
        perform set_config('app.deposit_paid_late', 'on', true);
        update public.appointments set status = a.deposit_then, cancelled_at = null where id = a.id;
        perform set_config('app.deposit_paid_late', '', true);
        a.status := 'pending';
      exception when exclusion_violation then
        perform set_config('app.deposit_paid_late', '', true);
        perform private.audit_write(a.business_id, 'payment.deposit_late', 'appointment', a.id::text, '{}'::jsonb);                      -- the owner sees a paid deposit on a cancelled visit and refunds it at the provider
      end;
    end if;
    if a.status = 'pending' and a.deposit_then = 'confirmed' then
      perform private.enqueue_event(a.business_id, 'AppointmentStatusChanged', jsonb_build_object('appointmentId', a.id, 'action', 'approve', 'to', 'confirmed'), 'st:' || a.id::text || ':deposit');
    end if;
  end if;
end $$;

/* A provider confirmed this payment to US (never merely a webhook saying so). Same call twice = one effect; a different amount or a reference already used = refused. */
create function private.payment_settle(p_payment uuid, p_amount_cents int, p_transaction_ref text, p_document_number text, p_document_url text) returns text
language plpgsql security definer set search_path = '' as $$
declare v public.appointment_payments;
begin
  if nullif(btrim(coalesce(p_transaction_ref, '')), '') is null then return 'no_reference'; end if;
  select * into v from public.appointment_payments where id = p_payment for update;
  if not found then return 'unknown'; end if;
  if v.status = 'paid' then
    if v.transaction_ref is distinct from p_transaction_ref then perform private.audit_write(v.business_id, 'payment.second_charge', 'payment', v.id::text, jsonb_build_object('ref', p_transaction_ref)); end if;
    return 'already';
  end if;
  if p_amount_cents is distinct from v.amount_cents then
    perform private.audit_write(v.business_id, 'payment.amount_mismatch', 'payment', v.id::text, jsonb_build_object('expected', v.amount_cents, 'got', p_amount_cents));
    return 'amount_mismatch';
  end if;
  if exists (select 1 from public.appointment_payments where business_id = v.business_id and provider = v.provider and transaction_ref = p_transaction_ref) then return 'reference_used'; end if;
  -- a request that was replaced after the customer had already opened it: the money did arrive, so it is recorded
  begin
    update public.appointment_payments set status = 'paid', paid_at = now(), updated_at = now(), transaction_ref = p_transaction_ref,
      document_number = coalesce(p_document_number, document_number), document_url = coalesce(p_document_url, document_url),
      document_status = case when p_document_number is not null or p_document_url is not null then 'issued' else document_status end where id = v.id;
  exception when unique_violation then return 'reference_used';
  end;
  update public.appointment_payments set status = 'void', updated_at = now() where appointment_id = v.appointment_id and kind = v.kind and status = 'pending' and id <> v.id;
  perform private.payment_effects(v.id);
  perform private.audit_write(v.business_id, 'payment.settled', 'payment', v.id::text, jsonb_build_object('kind', v.kind, 'provider', v.provider, 'amountCents', v.amount_cents));
  return 'paid';
end $$;

create function private.payment_document(p_payment uuid, p_number text, p_url text, p_ok boolean) returns void language sql security definer set search_path = '' as $$
  update public.appointment_payments set document_number = coalesce(p_number, document_number), document_url = coalesce(p_url, document_url),
    document_status = case when p_ok then 'issued' when document_status = 'issued' then 'issued' else 'failed' end, updated_at = now() where id = p_payment
$$;

create function private.payment_session(p_payment uuid, p_ref text, p_token text, p_url text) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into public.payment_sessions (business_id, payment_id, external_ref, external_token, url) select business_id, id, p_ref, p_token, p_url from public.appointment_payments where id = p_payment and status = 'pending';
  return found;
end $$;
create function private.payment_sent(p_payment uuid, p_via text) returns void language sql security definer set search_path = '' as $$
  update public.appointment_payments set sent_at = now(), sent_via = p_via, updated_at = now() where id = p_payment
$$;

/* Everything the server needs to act on one payment, by its unguessable token or by id. Service role only: it carries the encrypted keys. */
create function private.payment_context(p_token text, p_payment uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'token', p.public_token, 'businessId', p.business_id, 'kind', p.kind, 'method', p.method, 'provider', p.provider, 'amountCents', p.amount_cents, 'description', p.description, 'status', p.status,
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('ref', x.external_ref, 'token', x.external_token, 'url', x.url, 'createdAt', x.created_at) order by x.created_at desc) from (select * from public.payment_sessions where payment_id = p.id order by created_at desc limit 5) x), '[]'::jsonb), 'createdAt', p.created_at, 'documentUrl', p.document_url, 'documentNumber', p.document_number, 'documentStatus', p.document_status,
    'businessName', b.name, 'businessSlug', b.slug, 'timezone', b.timezone, 'startsAt', a.starts_at, 'appointmentStatus', a.status, 'depositDueAt', a.deposit_due_at, 'serviceName', a.service_snapshot->>'name',
    'customer', jsonb_build_object('name', c.full_name, 'phone', c.phone, 'email', coalesce(a.contact_email, c.email)),
    'connection', case when k.business_id is null then null else jsonb_build_object('provider', k.provider, 'status', k.status, 'settings', k.settings, 'autoDocument', k.auto_document) end,
    'ciphertext', (select s.ciphertext from public.payment_credentials s where s.business_id = p.business_id and s.provider = p.provider))
  from public.appointment_payments p join public.businesses b on b.id = p.business_id
  left join public.appointments a on a.id = p.appointment_id
  left join public.customer_packages g on g.id = p.package_id
  left join public.customers c on c.id = coalesce(a.customer_id, g.customer_id)
  left join public.payment_connections k on k.business_id = p.business_id
  where (p_token is not null and p.public_token = p_token) or (p_token is null and p.id = p_payment)
$$;

create function private.payment_credentials_for(p_business uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('provider', k.provider, 'settings', k.settings, 'ciphertext', s.ciphertext) from public.payment_connections k left join public.payment_credentials s on s.business_id = k.business_id and s.provider = k.provider where k.business_id = p_business
$$;
create function private.payment_connection_tested(p_business uuid, p_provider text, p_ok boolean) returns void language sql security definer set search_path = '' as $$
  update public.payment_connections set status = case when p_ok then 'ok' else 'failed' end, tested_at = now(), deposit_enabled = deposit_enabled and p_ok where business_id = p_business and provider = p_provider
$$;

-- ------------------------------------------------------------------ deposits (PAY-06): an online booking waits for its deposit; unpaid in 30 minutes = the time is free again
create function private.deposit_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.payment_connections;
begin
  if new.source <> 'online' or new.status not in ('pending', 'confirmed') or new.price_cents <= 0 then return new; end if;
  select * into c from public.payment_connections where business_id = new.business_id and deposit_enabled and status = 'ok' and provider <> 'link';
  if not found then return new; end if;
  new.deposit_cents := least(c.deposit_cents, new.price_cents);
  new.deposit_due_at := now() + interval '30 minutes';
  new.deposit_then := new.status;
  new.status := 'pending';
  return new;
end $$;
create trigger appointments_deposit before insert on public.appointments for each row execute function private.deposit_guard();

create function private.deposit_request() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.deposit_cents is not null then
    insert into public.appointment_payments (business_id, appointment_id, kind, method, provider, amount_cents, description)
    select new.business_id, new.id, 'deposit', 'link', k.provider, new.deposit_cents, 'מקדמה · ' || new.reference from public.payment_connections k where k.business_id = new.business_id;
  end if;
  return null;
end $$;
create trigger appointments_deposit_request after insert on public.appointments for each row execute function private.deposit_request();

create function private.release_unpaid_deposits(p_now timestamptz default now()) returns int language plpgsql security definer set search_path = '' as $$
declare a record; v_n int := 0;
begin
  for a in select * from public.appointments where status = 'pending' and deposit_due_at < p_now and deposit_paid_at is null order by deposit_due_at limit 200 for update skip locked loop
    update public.appointments set status = 'cancelled_by_business', cancelled_at = p_now where id = a.id;
    update public.appointment_payments set status = 'void', updated_at = now() where appointment_id = a.id and kind = 'deposit' and status = 'pending';
    perform private.enqueue_event(a.business_id, 'AppointmentStatusChanged', jsonb_build_object('appointmentId', a.id, 'action', 'reject', 'to', 'cancelled_by_business'), 'st:' || a.id::text || ':deposit_expired');
    perform private.waitlist_offer_for_slot(a.business_id, a.starts_at, a.blocked_until, null, false, a.resource_id);
    perform private.audit_write(a.business_id, 'appointment.deposit_expired', 'appointment', a.id::text, '{}'::jsonb);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
/* Payments worth asking the provider about again: a customer who paid and closed the tab, or a webhook that never arrived. */
create function private.payments_to_check(p_now timestamptz default now()) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(id), '[]'::jsonb) from (select p.id from public.appointment_payments p join public.payment_sessions z on z.payment_id = p.id where p.status in ('pending', 'void') and p.transaction_ref is null and p.method = 'link' and z.created_at between p_now - interval '3 hours' and p_now - interval '2 minutes' group by p.id order by max(z.created_at) desc limit 40) x
$$;

-- ------------------------------------------------------------------ packages (PAY-07)
create function private.package_sell_impl(p_customer uuid, p_name text, p_uses int, p_price_cents int, p_method text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.customers; k public.payment_connections; g public.customer_packages; v public.appointment_payments;
begin
  select * into c from public.customers where id = p_customer;
  if not found or not private.is_member(c.business_id, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_method not in ('link', 'cash', 'bank_transfer', 'pos') then raise exception 'invalid_input' using errcode = '23514'; end if;
  select * into k from public.payment_connections where business_id = c.business_id;
  if p_method = 'link' and (not found or k.status <> 'ok') then raise exception 'not_connected' using errcode = 'P0001'; end if;
  insert into public.customer_packages (business_id, customer_id, name, total_uses, price_cents, active) values (c.business_id, c.id, btrim(p_name), p_uses, p_price_cents, p_method <> 'link') returning * into g;
  insert into public.appointment_payments (business_id, package_id, kind, method, provider, amount_cents, description, status, paid_at, created_by)
  values (c.business_id, g.id, 'package', p_method, k.provider, p_price_cents, 'חבילה · ' || btrim(p_name), case when p_method = 'link' then 'pending' else 'paid' end, case when p_method = 'link' then null else now() end, (select auth.uid())) returning * into v;
  perform private.audit_write(c.business_id, 'package.sold', 'package', g.id::text, jsonb_build_object('uses', p_uses, 'priceCents', p_price_cents, 'method', p_method));
  return jsonb_build_object('packageId', g.id, 'id', v.id, 'token', v.public_token, 'status', v.status);
end $$;

create function private.package_punch_impl(p_package uuid, p_appointment uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.appointments; g public.customer_packages;
begin
  select * into a from public.appointments where id = p_appointment for update;
  if not found or not private.is_member(a.business_id, 'staff') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into g from public.customer_packages where id = p_package and business_id = a.business_id and customer_id = a.customer_id for update;
  if not found or not g.active then raise exception 'not_found' using errcode = 'P0001'; end if;
  if g.used >= g.total_uses then raise exception 'package_empty' using errcode = 'P0001'; end if;
  if a.status not in ('confirmed', 'completed') then raise exception 'invalid_transition' using errcode = 'P0001'; end if;
  if exists (select 1 from public.appointment_payments where appointment_id = a.id and kind = 'balance' and status = 'paid') then raise exception 'already_paid' using errcode = 'P0001'; end if;
  update public.appointment_payments set status = 'void', updated_at = now() where appointment_id = a.id and kind = 'balance' and status = 'pending';
  insert into public.appointment_payments (business_id, appointment_id, package_id, kind, method, amount_cents, description, status, paid_at, created_by)
  values (a.business_id, a.id, g.id, 'balance', 'package', 0, 'ניקוב · ' || g.name, 'paid', now(), (select auth.uid()));
  update public.customer_packages set used = used + 1 where id = g.id;
  perform private.audit_write(a.business_id, 'package.punched', 'package', g.id::text, jsonb_build_object('appointmentId', a.id, 'left', g.total_uses - g.used - 1));
  return jsonb_build_object('left', g.total_uses - g.used - 1);
end $$;

-- merging two customer cards keeps their packages
CREATE OR REPLACE FUNCTION private.merge_customers_impl(p_source_id uuid, p_target_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.customers;
  t public.customers;
  v_notes text;
  v_email text;
  v_appts int;
  v_waitlist int;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;

  select * into s from public.customers where id = p_source_id for update;
  select * into t from public.customers where id = p_target_id for update;

  if not found or s.id is null or t.id is null then raise exception 'not_found' using errcode = 'P0001'; end if;
  if s.business_id <> t.business_id then raise exception 'business_mismatch' using errcode = 'P0001'; end if;
  if not private.is_member(t.business_id, 'staff') then raise exception 'forbidden' using errcode = '42501'; end if;

  if p_source_id is null or p_target_id is null or p_source_id = p_target_id then
    raise exception 'invalid_merge_targets' using errcode = '23514';
  end if;
  if s.anonymized_at is not null or t.anonymized_at is not null then raise exception 'anonymized' using errcode = 'P0001'; end if;

  if t.notes is null then
    v_notes := s.notes;
  elsif s.notes is null then
    v_notes := t.notes;
  elsif t.notes = s.notes then
    v_notes := t.notes;
  else
    v_notes := t.notes || E'\n' || s.notes;
  end if;

  v_email := coalesce(t.email, s.email);

  perform set_config('app.merging_customers', 'on', true);
  update public.appointments set customer_id = t.id where customer_id = s.id;
  get diagnostics v_appts = row_count;

  update public.customer_packages set customer_id = t.id where customer_id = s.id; -- before the source row is deleted: prepaid visits must survive a merge
  update public.waitlist_entries set customer_id = t.id where customer_id = s.id;
  get diagnostics v_waitlist = row_count;

  update public.customers
  set notes = v_notes,
      email = v_email
  where id = t.id;

  if v_email is not null then
    update public.appointments
    set contact_email = v_email
    where customer_id = t.id and contact_email is null;
  end if;
  perform set_config('app.merging_customers', 'off', true);

  delete from public.customers where id = s.id;

  perform private.audit_write(t.business_id, 'customer.merged', 'customer', t.id::text, jsonb_build_object('sourceId', s.id, 'appointmentsMoved', v_appts, 'waitlistMoved', v_waitlist));
  return jsonb_build_object('ok', true, 'targetId', t.id, 'appointmentsMoved', v_appts);
end $function$;

-- ------------------------------------------------------------------ support tickets (SUP-01)
create function private.support_ticket_impl(p_business uuid, p_kind text, p_message text, p_context jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if not private.is_member(p_business, 'staff') then raise exception 'forbidden' using errcode = '42501'; end if;
  if (select count(*) from public.support_tickets where business_id = p_business and created_at > now() - interval '1 hour') >= 10 then raise exception 'rate_limited' using errcode = 'P0001'; end if;
  insert into public.support_tickets (business_id, user_id, kind, message, context, status) values (p_business, (select auth.uid()), p_kind, btrim(p_message), coalesce(p_context, '{}'::jsonb), case when p_kind in ('bug', 'support') then 'open' else 'handed_off' end) returning id into v;
  insert into public.support_messages (business_id, ticket_id, author, body) values (p_business, v, 'user', btrim(p_message));
  return v;
end $$;
/* The business user's side of an open ticket: another message, "pass it to a person", or "solved". */
create function private.support_reply_impl(p_ticket uuid, p_action text, p_message text) returns text language plpgsql security definer set search_path = '' as $$
declare t public.support_tickets;
begin
  select * into t from public.support_tickets where id = p_ticket for update;
  if not found or t.user_id <> (select auth.uid()) or not private.is_member(t.business_id, 'staff') then raise exception 'forbidden' using errcode = '42501'; end if;
  if t.status in ('solved', 'closed') then raise exception 'invalid_transition' using errcode = 'P0001'; end if;
  if nullif(btrim(coalesce(p_message, '')), '') is not null then insert into public.support_messages (business_id, ticket_id, author, body) values (t.business_id, t.id, 'user', btrim(p_message)); end if;
  if p_action = 'solved' then t.status := 'solved'; elsif p_action = 'handoff' then t.status := 'handed_off'; elsif p_action <> 'message' then raise exception 'invalid_input' using errcode = '23514'; end if;
  update public.support_tickets set status = t.status where id = t.id;
  return t.status;
end $$;
/* An automatic answer. After three the database refuses: the ticket goes to a person. */
create function private.support_auto_reply(p_ticket uuid, p_body text, p_handoff boolean) returns text language plpgsql security definer set search_path = '' as $$
declare t public.support_tickets;
begin
  select * into t from public.support_tickets where id = p_ticket for update;
  if not found or t.status <> 'open' then return coalesce(t.status, 'missing'); end if;
  if t.auto_replies >= 3 then update public.support_tickets set status = 'handed_off' where id = t.id; return 'handed_off'; end if;
  insert into public.support_messages (business_id, ticket_id, author, body) values (t.business_id, t.id, 'auto', p_body);
  update public.support_tickets set auto_replies = auto_replies + 1, status = case when p_handoff then 'handed_off' else status end where id = t.id;
  return case when p_handoff then 'handed_off' else 'open' end;
end $$;
create function private.support_ticket_json(p_ticket uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'kind', t.kind, 'context', t.context, 'status', t.status, 'autoReplies', t.auto_replies, 'createdAt', t.created_at, 'businessName', b.name,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('author', m.author, 'body', m.body, 'at', m.created_at) order by m.created_at) from public.support_messages m where m.ticket_id = t.id), '[]'::jsonb))
  from public.support_tickets t join public.businesses b on b.id = t.business_id where t.id = p_ticket
$$;
create function private.admin_support_tickets_impl() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'forbidden' using errcode = '42501'; end if; -- the same gate as the rest of the admin area
  return coalesce((select jsonb_agg(private.support_ticket_json(t.id) order by t.created_at desc) from (select id, created_at from public.support_tickets order by created_at desc limit 100) t), '[]'::jsonb);
end $$;
create function private.admin_support_ticket_close_impl(p_id uuid, p_reply text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'forbidden' using errcode = '42501'; end if; -- the same gate as the rest of the admin area
  if nullif(btrim(coalesce(p_reply, '')), '') is not null then insert into public.support_messages (business_id, ticket_id, author, body) select business_id, id, 'team', btrim(p_reply) from public.support_tickets where id = p_id; end if;
  update public.support_tickets set status = 'closed' where id = p_id;
end $$;

-- ------------------------------------------------------------------ public wrappers (security invoker: the private function decides)
create function public.payment_connection_save(p_business uuid, p_provider text, p_settings jsonb, p_ciphertext text) returns void language sql security invoker set search_path = '' as $$ select private.payment_connection_save_impl(p_business, p_provider, p_settings, p_ciphertext) $$;
create function public.payment_options_save(p_business uuid, p_send_link boolean, p_deposit boolean, p_deposit_cents int, p_auto_document boolean) returns void language sql security invoker set search_path = '' as $$ select private.payment_options_save_impl(p_business, p_send_link, p_deposit, p_deposit_cents, p_auto_document) $$;
create function public.payment_connection_remove(p_business uuid) returns void language sql security invoker set search_path = '' as $$ select private.payment_connection_remove_impl(p_business) $$;
create function public.payment_request(p_appointment uuid, p_method text, p_amount_cents int) returns jsonb language sql security invoker set search_path = '' as $$ select private.payment_request_impl(p_appointment, p_method, p_amount_cents) $$;
create function public.payment_mark(p_payment uuid, p_paid boolean) returns jsonb language sql security invoker set search_path = '' as $$ select private.payment_mark_impl(p_payment, p_paid) $$;
create function public.package_sell(p_customer uuid, p_name text, p_uses int, p_price_cents int, p_method text) returns jsonb language sql security invoker set search_path = '' as $$ select private.package_sell_impl(p_customer, p_name, p_uses, p_price_cents, p_method) $$;
create function public.package_punch(p_package uuid, p_appointment uuid) returns jsonb language sql security invoker set search_path = '' as $$ select private.package_punch_impl(p_package, p_appointment) $$;
create function public.support_ticket(p_business uuid, p_kind text, p_message text, p_context jsonb) returns uuid language sql security invoker set search_path = '' as $$ select private.support_ticket_impl(p_business, p_kind, p_message, p_context) $$;
create function public.admin_support_tickets() returns jsonb language sql stable security invoker set search_path = '' as $$ select private.admin_support_tickets_impl() $$;
create function public.admin_support_ticket_close(p_id uuid, p_reply text) returns void language sql security invoker set search_path = '' as $$ select private.admin_support_ticket_close_impl(p_id, p_reply) $$;
create function public.support_reply(p_ticket uuid, p_action text, p_message text) returns text language sql security invoker set search_path = '' as $$ select private.support_reply_impl(p_ticket, p_action, p_message) $$;
create function public.support_auto_reply(p_ticket uuid, p_body text, p_handoff boolean) returns text language sql security invoker set search_path = '' as $$ select private.support_auto_reply(p_ticket, p_body, p_handoff) $$;
create function public.support_ticket_json(p_ticket uuid) returns jsonb language sql stable security invoker set search_path = '' as $$ select private.support_ticket_json(p_ticket) $$;
create function public.payment_requests_due(p_now timestamptz) returns jsonb language sql security invoker set search_path = '' as $$ select private.payment_requests_due(p_now) $$;
create function public.payment_sent(p_payment uuid, p_via text) returns void language sql security invoker set search_path = '' as $$ select private.payment_sent(p_payment, p_via) $$;

create function public.payment_context(p_token text, p_payment uuid) returns jsonb language sql stable security invoker set search_path = '' as $$ select private.payment_context(p_token, p_payment) $$;
create function public.payment_session(p_payment uuid, p_ref text, p_token text, p_url text) returns boolean language sql security invoker set search_path = '' as $$ select private.payment_session(p_payment, p_ref, p_token, p_url) $$;
create function public.payment_settle(p_payment uuid, p_amount_cents int, p_transaction_ref text, p_document_number text, p_document_url text) returns text language sql security invoker set search_path = '' as $$ select private.payment_settle(p_payment, p_amount_cents, p_transaction_ref, p_document_number, p_document_url) $$;
create function public.payment_document(p_payment uuid, p_number text, p_url text, p_ok boolean) returns void language sql security invoker set search_path = '' as $$ select private.payment_document(p_payment, p_number, p_url, p_ok) $$;
create function public.payment_credentials_for(p_business uuid) returns jsonb language sql stable security invoker set search_path = '' as $$ select private.payment_credentials_for(p_business) $$;
create function public.payment_connection_tested(p_business uuid, p_provider text, p_ok boolean) returns void language sql security invoker set search_path = '' as $$ select private.payment_connection_tested(p_business, p_provider, p_ok) $$;
create function public.release_unpaid_deposits(p_now timestamptz) returns int language sql security invoker set search_path = '' as $$ select private.release_unpaid_deposits(p_now) $$;
create function public.payments_to_check(p_now timestamptz) returns jsonb language sql stable security invoker set search_path = '' as $$ select private.payments_to_check(p_now) $$;
create function public.deposit_open(p_appointment uuid) returns jsonb language sql stable security invoker set search_path = '' as $$ select jsonb_build_object('id', id, 'token', public_token, 'amountCents', amount_cents) from public.appointment_payments where appointment_id = p_appointment and kind = 'deposit' and status = 'pending' limit 1 $$;

-- ------------------------------------------------------------------ who may call what
do $$
declare f record; v_user text[] := array['payment_connection_save', 'payment_options_save', 'payment_connection_remove', 'payment_request', 'payment_mark', 'package_sell', 'package_punch', 'support_ticket', 'support_reply', 'admin_support_tickets', 'admin_support_ticket_close'];
  v_service text[] := array['payment_context', 'payment_session', 'payment_settle', 'payment_document', 'payment_credentials_for', 'payment_connection_tested', 'release_unpaid_deposits', 'payments_to_check', 'deposit_open', 'payment_requests_due', 'payment_sent', 'support_auto_reply', 'support_ticket_json'];
  v_internal text[] := array['appointment_balance', 'payment_request_core', 'payment_effects', 'deposit_guard', 'deposit_request'];
begin
  for f in select p.oid::regprocedure as sig, regexp_replace(p.proname, '_impl$', '') as base from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private') and regexp_replace(p.proname, '_impl$', '') = any (v_user || v_service || v_internal) loop
    execute format('revoke all on function %s from public', f.sig);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f.sig); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function %s from authenticated', f.sig); end if;
    execute format('revoke all on function %s from tori_app, tori_service', f.sig);
    if f.base = any (v_user) then execute format('grant execute on function %s to tori_app', f.sig); end if;
    if f.base = any (v_service) then execute format('grant execute on function %s to tori_service', f.sig); end if;
  end loop;
end $$;
