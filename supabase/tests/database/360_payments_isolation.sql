-- Stage 17 on plain PostgreSQL (PAY-08, BIL-13): isolation and privileges of the money tables. Raises on any mismatch and leaves nothing behind.
-- Run: psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f supabase/tests/database/360_payments_isolation.sql
begin;
do $$
declare t text; n int; ok boolean;
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
begin
  foreach t in array array['payment_connections', 'payment_credentials', 'customer_packages', 'appointment_payments', 'payment_sessions', 'support_tickets', 'support_messages', 'billing_charges'] loop
    select relrowsecurity and relforcerowsecurity into ok from pg_class where oid = format('public.%I', t)::regclass;
    if not ok then raise exception 'FAIL: % is not under forced RLS', t; end if;
    if has_table_privilege('tori_app', format('public.%I', t), 'insert') or has_table_privilege('tori_app', format('public.%I', t), 'update') or has_table_privilege('tori_app', format('public.%I', t), 'delete') then
        raise exception 'FAIL: tori_app can write % directly', t; end if;
  end loop;
  if has_any_column_privilege('tori_app', 'public.payment_credentials', 'select') then raise exception 'FAIL: tori_app can read provider keys'; end if;
  if has_column_privilege('tori_app', 'public.payment_sessions', 'external_token', 'select') then raise exception 'FAIL: tori_app can read provider tokens'; end if;
  if has_function_privilege('tori_app', 'public.billing_charge_settle(uuid,text,int,text,text,text,text)', 'execute') then raise exception 'FAIL: tori_app can settle a subscription charge'; end if;
  if has_function_privilege('tori_app', 'public.payment_settle(uuid,int,text,text,text)', 'execute') then raise exception 'FAIL: tori_app can settle a payment'; end if;

  insert into public.app_users (id, tenant_id, firebase_uid, email, email_confirmed_at) values (ua, 'tori-local', 'sql-' || ua, ua || '@example.com', now()), (ub, 'tori-local', 'sql-' || ub, ub || '@example.com', now());
  insert into public.businesses (id, name, slug, kind, timezone, created_by) values (a, 'SQL A', 'sql-a-' || left(a::text, 8), 'barber', 'Asia/Jerusalem', ua), (b, 'SQL B', 'sql-b-' || left(b::text, 8), 'barber', 'Asia/Jerusalem', ub);
  insert into public.business_members (business_id, user_id, role) values (a, ua, 'owner'), (b, ub, 'owner') on conflict do nothing;
  insert into public.payment_connections (business_id, provider, status) values (a, 'sumit', 'ok'), (b, 'grow', 'ok');
  perform set_config('app.current_user_id', ua::text, true);
  perform set_config('app.current_jwt', json_build_object('sub', ua, 'aal', 'aal1')::text, true);
  set local role tori_app;
  select count(*) into n from public.payment_connections;
  if n <> 1 then raise exception 'FAIL: owner A sees % connections', n; end if;
  select count(*) into n from public.payment_connections where business_id = b;
  if n <> 0 then raise exception 'FAIL: owner A sees the connection of B'; end if;
  reset role;
  if exists (select 1 from private.lint_violations()) then raise exception 'FAIL: lint_violations is not empty'; end if;
  raise notice 'PASS: payments isolation';
end $$;
rollback;
