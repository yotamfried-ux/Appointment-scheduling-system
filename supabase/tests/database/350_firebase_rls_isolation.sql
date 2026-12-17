-- Isolation & security verification DO block for Firebase Auth + Cloud SQL RLS.
-- Raises an exception on any mismatch; cleans up all temporary test rows before exiting.
DO $$
DECLARE
  v_rolsuper boolean;
  v_rolbypassrls boolean;
  v_svc_canlogin boolean;
  v_owned_count int;
  v_rls_missing int;
  v_fk_count int;
  v_app_pol_count int;
  v_svc_pol_count int;
  v_anon_pol_count int;

  v_user_a uuid := gen_random_uuid();
  v_user_b uuid := gen_random_uuid();
  v_admin_u uuid := gen_random_uuid();
  v_biz_a uuid := gen_random_uuid();
  v_biz_b uuid := gen_random_uuid();
  v_cnt int;
  v_rejected boolean := false;
BEGIN
  -- 1. Role privilege checks
  SELECT rolsuper, rolbypassrls INTO v_rolsuper, v_rolbypassrls
  FROM pg_roles WHERE rolname = 'tori_app';
  IF v_rolsuper IS DISTINCT FROM false OR v_rolbypassrls IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: tori_app has superuser=% bypassrls=%', v_rolsuper, v_rolbypassrls;
  END IF;

  SELECT rolcanlogin, rolsuper, rolbypassrls INTO v_svc_canlogin, v_rolsuper, v_rolbypassrls
  FROM pg_roles WHERE rolname = 'tori_service';
  IF v_svc_canlogin IS DISTINCT FROM true OR v_rolsuper IS DISTINCT FROM false OR v_rolbypassrls IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: tori_service canlogin=% superuser=% bypassrls=%', v_svc_canlogin, v_rolsuper, v_rolbypassrls;
  END IF;

  -- 2. Ownership check: tori_app must own 0 objects
  SELECT count(*) INTO v_owned_count
  FROM (
    SELECT tablename AS obj FROM pg_tables WHERE schemaname IN ('public', 'private', 'auth') AND tableowner = 'tori_app'
    UNION ALL
    SELECT viewname FROM pg_views WHERE schemaname IN ('public', 'private', 'auth') AND viewowner = 'tori_app'
    UNION ALL
    SELECT sequencename FROM pg_sequences WHERE schemaname IN ('public', 'private', 'auth') AND sequenceowner = 'tori_app'
  ) owned;
  IF v_owned_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: tori_app owns % objects', v_owned_count;
  END IF;

  -- 3. RLS enabled + forced on all 30 tables
  SELECT count(*) INTO v_rls_missing
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND c.relname <> 'app_auth_users'
    AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);
  IF v_rls_missing <> 0 THEN
    RAISE EXCEPTION 'FAIL: % public tables missing ENABLE/FORCE RLS', v_rls_missing;
  END IF;

  -- 4. Foreign keys to public.app_users
  SELECT count(*) INTO v_fk_count
  FROM pg_constraint
  WHERE confrelid = 'public.app_users'::regclass
    AND contype = 'f';
  IF v_fk_count < 5 THEN
    RAISE EXCEPTION 'FAIL: expected >= 5 FKs to public.app_users, found %', v_fk_count;
  END IF;

  -- 5. Policy counts
  SELECT count(*) INTO v_app_pol_count FROM pg_policies WHERE schemaname = 'public' AND 'tori_app' = ANY (roles);
  SELECT count(*) INTO v_svc_pol_count FROM pg_policies WHERE schemaname = 'public' AND 'tori_service' = ANY (roles);
  SELECT count(*) INTO v_anon_pol_count FROM pg_policies WHERE schemaname = 'public' AND 'anon' = ANY (roles);
  IF v_app_pol_count < 36 THEN
    RAISE EXCEPTION 'FAIL: expected >= 36 tori_app policies, found %', v_app_pol_count;
  END IF;
  IF v_svc_pol_count < 30 THEN
    RAISE EXCEPTION 'FAIL: expected >= 30 tori_service policies, found %', v_svc_pol_count;
  END IF;
  IF v_anon_pol_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: expected 0 anon policies, found %', v_anon_pol_count;
  END IF;

  -- 6. Cross-tenant RLS isolation test (atomic subtransaction: rolls back all test rows cleanly)
  -- On Cloud SQL, postgres (CREATEROLE) needs temporary role membership to SET LOCAL ROLE tori_app/tori_service
  IF NOT pg_has_role(current_user, 'tori_app', 'MEMBER') THEN
    EXECUTE format('GRANT tori_app TO %I', current_user);
  END IF;
  IF NOT pg_has_role(current_user, 'tori_service', 'MEMBER') THEN
    EXECUTE format('GRANT tori_service TO %I', current_user);
  END IF;

  BEGIN
    INSERT INTO public.app_users (id, tenant_id, firebase_uid, email, email_confirmed_at) VALUES
      (v_user_a, 'tori-a8dfz', 'rls-test-a-' || v_user_a::text, 'rls-a@test.invalid', now()),
      (v_user_b, 'tori-a8dfz', 'rls-test-b-' || v_user_b::text, 'rls-b@test.invalid', now()),
      (v_admin_u, 'tori-a8dfz', 'rls-test-adm-' || v_admin_u::text, 'rls-adm@test.invalid', now());

    INSERT INTO public.platform_admins (user_id, email, notes)
    VALUES (v_admin_u, 'rls-adm@test.invalid', 'rls isolation test');

    INSERT INTO public.businesses (id, name, slug, kind, timezone, created_by) VALUES
      (v_biz_a, 'RLS Test Biz A', 'rls-test-a-' || substr(v_biz_a::text, 1, 8), 'barber', 'Asia/Jerusalem', v_user_a),
      (v_biz_b, 'RLS Test Biz B', 'rls-test-b-' || substr(v_biz_b::text, 1, 8), 'barber', 'Asia/Jerusalem', v_user_b);

    INSERT INTO public.business_members (business_id, user_id, role) VALUES
      (v_biz_a, v_user_a, 'owner'),
      (v_biz_b, v_user_b, 'owner');

    INSERT INTO public.services (business_id, name, duration_minutes, price_cents, currency)
    VALUES (v_biz_b, 'Biz B Private Service', 30, 5000, 'ILS');

    INSERT INTO public.customers (business_id, full_name, phone)
    VALUES (v_biz_b, 'Biz B Customer', '+972501112233');

    -- Switch to tori_app as User A
    SET LOCAL ROLE tori_app;
    PERFORM set_config('app.current_user_id', v_user_a::text, true);
    PERFORM set_config('app.current_jwt', '{"aal":"aal1","sub":"' || v_user_a::text || '"}', true);

    -- User A can see own business A
    SELECT count(*) INTO v_cnt FROM public.businesses WHERE id = v_biz_a;
    IF v_cnt <> 1 THEN
      RAISE EXCEPTION 'FAIL: user A cannot see own business A (count=%)', v_cnt;
    END IF;

    -- User A sees 0 rows of business B across business tables
    SELECT count(*) INTO v_cnt FROM public.businesses WHERE id = v_biz_b;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'FAIL: user A leaked business B (count=%)', v_cnt;
    END IF;

    SELECT count(*) INTO v_cnt FROM public.services WHERE business_id = v_biz_b;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'FAIL: user A leaked services of business B (count=%)', v_cnt;
    END IF;

    SELECT count(*) INTO v_cnt FROM public.customers WHERE business_id = v_biz_b;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'FAIL: user A leaked customers of business B (count=%)', v_cnt;
    END IF;

    -- Normal user A cannot read platform_admins
    SELECT count(*) INTO v_cnt FROM public.platform_admins;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'FAIL: normal user A read platform_admins (count=%)', v_cnt;
    END IF;

    -- User A INSERT into business B must be rejected by RLS (42501)
    v_rejected := false;
    BEGIN
      INSERT INTO public.services (business_id, name, duration_minutes, price_cents, currency)
      VALUES (v_biz_b, 'Unauthorized Cross-Tenant Insert', 30, 1000, 'ILS');
    EXCEPTION
      WHEN insufficient_privilege THEN
        v_rejected := true;
    END;
    IF NOT v_rejected THEN
      RAISE EXCEPTION 'FAIL: user A was able to INSERT into business B services';
    END IF;

    -- Unauthenticated tori_app (empty setting) sees 0 businesses
    PERFORM set_config('app.current_user_id', '', true);
    PERFORM set_config('app.current_jwt', '', true);
    SELECT count(*) INTO v_cnt FROM public.businesses WHERE id IN (v_biz_a, v_biz_b);
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'FAIL: empty app.current_user_id saw % businesses', v_cnt;
    END IF;

    -- tori_service sees both businesses
    RESET ROLE;
    SET LOCAL ROLE tori_service;
    SELECT count(*) INTO v_cnt FROM public.businesses WHERE id IN (v_biz_a, v_biz_b);
    IF v_cnt <> 2 THEN
      RAISE EXCEPTION 'FAIL: tori_service expected 2 test businesses, saw %', v_cnt;
    END IF;

    RESET ROLE;
    RAISE EXCEPTION 'ISOLATION_TEST_CLEAN_ROLLBACK';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'ISOLATION_TEST_CLEAN_ROLLBACK' THEN
        RAISE;
      END IF;
  END;

  EXECUTE format('REVOKE tori_app FROM %I', current_user);
  EXECUTE format('REVOKE tori_service FROM %I', current_user);

  RAISE NOTICE 'RLS_ISOLATION_TEST_PASSED: app_policies=% svc_policies=% fks=%', v_app_pol_count, v_svc_pol_count, v_fk_count;
END $$;
