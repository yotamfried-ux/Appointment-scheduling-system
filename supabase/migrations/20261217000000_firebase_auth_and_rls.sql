-- Migration 20261217000000_firebase_auth_and_rls.sql
-- Firebase / Identity Platform multi-tenant auth backing schema, auth.users view,
-- session GUC functions (auth.uid / auth.jwt), restored FKs, and full Cloud SQL RLS.
-- Additive and idempotent: safe to re-run without dropping tables or data.

-- 1. Auth schema & app_users identity mapping table
CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS public.app_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  firebase_uid varchar(128) NOT NULL,
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_app_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  aud text NOT NULL DEFAULT 'authenticated',
  role text NOT NULL DEFAULT 'authenticated',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_users_tenant_firebase_uid_key UNIQUE (tenant_id, firebase_uid)
);

CREATE INDEX IF NOT EXISTS app_users_tenant_email_idx
  ON public.app_users (tenant_id, lower(email));

-- Simple single-table updatable view exposing every column referenced across migrations & RPCs
-- (id, email, email_confirmed_at, created_at, updated_at, raw_user_meta_data, raw_app_meta_data, aud, role)
-- Supports SELECT and DELETE FROM auth.users (used by purge_deleted_businesses).
CREATE OR REPLACE VIEW auth.users AS
SELECT
  id,
  email,
  email_confirmed_at,
  created_at,
  updated_at,
  raw_user_meta_data,
  raw_app_meta_data,
  aud,
  role,
  tenant_id,
  firebase_uid
FROM public.app_users;

-- 2. Session-scoped auth functions (read transaction-local GUCs set via set_config(..., true))
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_jwt', true), '')::jsonb;
$$;

-- 3. Ensure application and service roles exist (in Cloud SQL both are LOGIN users created via gcloud sql users)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tori_app') THEN
    CREATE ROLE tori_app;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tori_service') THEN
    CREATE ROLE tori_service;
  END IF;
END $$;

-- 4. Backfill existing legacy user IDs into public.app_users before restoring foreign keys
DO $$
BEGIN
  IF to_regclass('public.app_auth_users') IS NOT NULL THEN
    INSERT INTO public.app_users (id, tenant_id, firebase_uid, email, email_confirmed_at, raw_user_meta_data, created_at)
    SELECT
      id,
      'tori-a8dfz',
      'legacy:' || id::text,
      email,
      email_confirmed_at,
      COALESCE(raw_user_meta_data, '{}'::jsonb),
      COALESCE(created_at, now())
    FROM public.app_auth_users
    ON CONFLICT (id) DO NOTHING;
  END IF;

  INSERT INTO public.app_users (id, tenant_id, firebase_uid)
  SELECT DISTINCT uid, 'tori-a8dfz', 'legacy:' || uid::text
  FROM (
    SELECT id AS uid FROM public.profiles
    UNION SELECT created_by AS uid FROM public.businesses
    UNION SELECT user_id AS uid FROM public.business_members
    UNION SELECT user_id AS uid FROM public.platform_admins
    UNION SELECT user_id AS uid FROM public.legal_acceptances
  ) refs
  WHERE uid IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
END $$;

-- 5. Restore FOREIGN KEY constraints to public.app_users(id)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND confrelid = 'public.app_users'::regclass
      AND contype = 'f'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_id_app_users_fkey
      FOREIGN KEY (id) REFERENCES public.app_users (id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.businesses'::regclass
      AND confrelid = 'public.app_users'::regclass
      AND contype = 'f'
  ) THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT businesses_created_by_app_users_fkey
      FOREIGN KEY (created_by) REFERENCES public.app_users (id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.business_members'::regclass
      AND confrelid = 'public.app_users'::regclass
      AND contype = 'f'
  ) THEN
    ALTER TABLE public.business_members
      ADD CONSTRAINT business_members_user_id_app_users_fkey
      FOREIGN KEY (user_id) REFERENCES public.app_users (id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.platform_admins'::regclass
      AND confrelid = 'public.app_users'::regclass
      AND contype = 'f'
  ) THEN
    ALTER TABLE public.platform_admins
      ADD CONSTRAINT platform_admins_user_id_app_users_fkey
      FOREIGN KEY (user_id) REFERENCES public.app_users (id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.legal_acceptances'::regclass
      AND confrelid = 'public.app_users'::regclass
      AND contype = 'f'
  ) THEN
    ALTER TABLE public.legal_acceptances
      ADD CONSTRAINT legal_acceptances_user_id_app_users_fkey
      FOREIGN KEY (user_id) REFERENCES public.app_users (id) ON DELETE CASCADE;
  END IF;
END $$;

-- 6. Ensure tori_app / tori_service do not own any tables, views, sequences, or functions
DO $$
DECLARE
  r record;
  v_owner text := current_user;
BEGIN
  FOR r IN
    SELECT schemaname, tablename
    FROM pg_tables
    WHERE schemaname IN ('public', 'private', 'auth')
      AND tableowner IN ('tori_app', 'tori_service')
  LOOP
    EXECUTE format('ALTER TABLE %I.%I OWNER TO %I', r.schemaname, r.tablename, v_owner);
  END LOOP;

  FOR r IN
    SELECT schemaname, viewname
    FROM pg_views
    WHERE schemaname IN ('public', 'private', 'auth')
      AND viewowner IN ('tori_app', 'tori_service')
  LOOP
    EXECUTE format('ALTER VIEW %I.%I OWNER TO %I', r.schemaname, r.viewname, v_owner);
  END LOOP;

  FOR r IN
    SELECT schemaname, sequencename
    FROM pg_sequences
    WHERE schemaname IN ('public', 'private', 'auth')
      AND sequenceowner IN ('tori_app', 'tori_service')
  LOOP
    EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO %I', r.schemaname, r.sequencename, v_owner);
  END LOOP;

  FOR r IN
    SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_roles rl ON rl.oid = p.proowner
    WHERE n.nspname IN ('public', 'private', 'auth')
      AND rl.rolname IN ('tori_app', 'tori_service')
  LOOP
    EXECUTE format('ALTER FUNCTION %I.%I(%s) OWNER TO %I', r.nspname, r.proname, r.args, v_owner);
  END LOOP;
END $$;

-- 7. Drop any stray anon policies on public tables (zero anon DB access; public booking runs via RPCs)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND 'anon' = ANY (roles)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
  END LOOP;
END $$;

-- Lock down legacy public.app_auth_users if present
DO $$
BEGIN
  IF to_regclass('public.app_auth_users') IS NOT NULL THEN
    ALTER TABLE public.app_auth_users ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.app_auth_users FORCE ROW LEVEL SECURITY;
    REVOKE ALL ON public.app_auth_users FROM tori_app;
  END IF;
END $$;

-- 8. ENABLE and FORCE ROW LEVEL SECURITY on all 29 business tables + public.app_users (30 total)
--    and create explicit tori_service + postgres (for SECURITY DEFINER helpers under FORCE RLS) policies.
DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'analytics_events',
    'app_users',
    'appointments',
    'audit_log',
    'availability_exceptions',
    'availability_rules',
    'billing_events',
    'booking_idempotency',
    'business_members',
    'businesses',
    'customers',
    'domain_events',
    'email_suppressions',
    'entitlement_overrides',
    'job_runs',
    'legal_acceptances',
    'notification_log',
    'plan_features',
    'plans',
    'platform_admins',
    'profiles',
    'rate_counters',
    'resources',
    'service_staff',
    'services',
    'slug_redirects',
    'subscriptions',
    'token_uses',
    'waitlist_entries',
    'waitlist_offers'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_service_all', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO tori_service USING (true) WITH CHECK (true)',
      t || '_service_all', t
    );

    -- On Cloud SQL, neither postgres nor table owners have BYPASSRLS; SECURITY DEFINER functions
    -- (e.g. private.is_member, private.is_platform_admin) require explicit policies for their owner role.
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_postgres_all', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO postgres USING (true) WITH CHECK (true)',
      t || '_postgres_all', t
    );

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tori_user') THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_all', t);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO tori_user USING (true) WITH CHECK (true)',
        t || '_owner_all', t
      );
    END IF;
  END LOOP;
END $$;

-- 8b. Ensure private auth helper functions exist and use Firebase JWT claims (no Supabase auth.mfa_factors table)
CREATE OR REPLACE FUNCTION private.second_factor_ok() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT auth.jwt()) ->> 'aal', '') = 'aal2'
      OR COALESCE(((SELECT auth.jwt()) ->> 'mfa_enrolled')::boolean, false) = false;
$$;

CREATE OR REPLACE FUNCTION private.second_factor_satisfied() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.second_factor_ok();
$$;

CREATE OR REPLACE FUNCTION private.is_platform_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    JOIN auth.users u ON u.id = pa.user_id
    WHERE pa.user_id = (SELECT auth.uid())
      AND u.email_confirmed_at IS NOT NULL
  ) AND private.second_factor_satisfied();
$$;

GRANT EXECUTE ON FUNCTION private.second_factor_ok() TO tori_app, tori_service;
GRANT EXECUTE ON FUNCTION private.second_factor_satisfied() TO tori_app, tori_service;
GRANT EXECUTE ON FUNCTION private.is_platform_admin() TO tori_app, tori_service;

-- 9. Restore all 35 original RLS policies mapped authenticated -> tori_app (+ app_users_select_own)

-- analytics_events
DROP POLICY IF EXISTS analytics_events_admin_select ON public.analytics_events;
CREATE POLICY analytics_events_admin_select ON public.analytics_events
  FOR SELECT TO tori_app USING (private.is_platform_admin());

-- app_users (own identity only)
DROP POLICY IF EXISTS app_users_select_own ON public.app_users;
CREATE POLICY app_users_select_own ON public.app_users
  FOR SELECT TO tori_app USING (id = (SELECT auth.uid()));

-- appointments
DROP POLICY IF EXISTS appointments_select ON public.appointments;
CREATE POLICY appointments_select ON public.appointments
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

-- audit_log
DROP POLICY IF EXISTS audit_select_admin ON public.audit_log;
CREATE POLICY audit_select_admin ON public.audit_log
  FOR SELECT TO tori_app USING (business_id IS NOT NULL AND private.is_member(business_id, 'admin'));

-- availability_exceptions
DROP POLICY IF EXISTS exceptions_select ON public.availability_exceptions;
CREATE POLICY exceptions_select ON public.availability_exceptions
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

DROP POLICY IF EXISTS exceptions_insert ON public.availability_exceptions;
CREATE POLICY exceptions_insert ON public.availability_exceptions
  FOR INSERT TO tori_app WITH CHECK (private.is_member(business_id, 'admin'));

DROP POLICY IF EXISTS exceptions_update ON public.availability_exceptions;
CREATE POLICY exceptions_update ON public.availability_exceptions
  FOR UPDATE TO tori_app USING (private.is_member(business_id, 'admin')) WITH CHECK (private.is_member(business_id, 'admin'));

DROP POLICY IF EXISTS exceptions_delete ON public.availability_exceptions;
CREATE POLICY exceptions_delete ON public.availability_exceptions
  FOR DELETE TO tori_app USING (private.is_member(business_id, 'admin'));

-- availability_rules
DROP POLICY IF EXISTS rules_select ON public.availability_rules;
CREATE POLICY rules_select ON public.availability_rules
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

DROP POLICY IF EXISTS rules_insert ON public.availability_rules;
CREATE POLICY rules_insert ON public.availability_rules
  FOR INSERT TO tori_app WITH CHECK (private.is_member(business_id, 'admin'));

DROP POLICY IF EXISTS rules_update ON public.availability_rules;
CREATE POLICY rules_update ON public.availability_rules
  FOR UPDATE TO tori_app USING (private.is_member(business_id, 'admin')) WITH CHECK (private.is_member(business_id, 'admin'));

DROP POLICY IF EXISTS rules_delete ON public.availability_rules;
CREATE POLICY rules_delete ON public.availability_rules
  FOR DELETE TO tori_app USING (private.is_member(business_id, 'admin'));

-- business_members
DROP POLICY IF EXISTS members_select ON public.business_members;
CREATE POLICY members_select ON public.business_members
  FOR SELECT TO tori_app USING (user_id = (SELECT auth.uid()) OR private.is_member(business_id, 'admin'));

-- businesses
DROP POLICY IF EXISTS businesses_select_member ON public.businesses;
CREATE POLICY businesses_select_member ON public.businesses
  FOR SELECT TO tori_app USING (private.is_member(id, 'staff'));

DROP POLICY IF EXISTS businesses_update_admin ON public.businesses;
CREATE POLICY businesses_update_admin ON public.businesses
  FOR UPDATE TO tori_app USING (private.is_member(id, 'admin')) WITH CHECK (private.is_member(id, 'admin'));

-- customers
DROP POLICY IF EXISTS customers_select ON public.customers;
CREATE POLICY customers_select ON public.customers
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

-- entitlement_overrides
DROP POLICY IF EXISTS overrides_select ON public.entitlement_overrides;
CREATE POLICY overrides_select ON public.entitlement_overrides
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

-- legal_acceptances
DROP POLICY IF EXISTS legal_acceptances_select ON public.legal_acceptances;
CREATE POLICY legal_acceptances_select ON public.legal_acceptances
  FOR SELECT TO tori_app USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS legal_acceptances_insert ON public.legal_acceptances;
CREATE POLICY legal_acceptances_insert ON public.legal_acceptances
  FOR INSERT TO tori_app WITH CHECK (user_id = (SELECT auth.uid()));

-- notification_log
DROP POLICY IF EXISTS notification_select ON public.notification_log;
CREATE POLICY notification_select ON public.notification_log
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

-- plan_features
DROP POLICY IF EXISTS plan_features_select ON public.plan_features;
CREATE POLICY plan_features_select ON public.plan_features
  FOR SELECT TO tori_app USING (true);

-- plans
DROP POLICY IF EXISTS plans_select ON public.plans;
CREATE POLICY plans_select ON public.plans
  FOR SELECT TO tori_app USING (active);

-- platform_admins
DROP POLICY IF EXISTS platform_admins_select_own ON public.platform_admins;
CREATE POLICY platform_admins_select_own ON public.platform_admins
  FOR SELECT TO tori_app USING (user_id = (SELECT auth.uid()));

-- profiles
DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO tori_app USING (id = (SELECT auth.uid()));

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO tori_app USING (id = (SELECT auth.uid())) WITH CHECK (id = (SELECT auth.uid()));

-- resources
DROP POLICY IF EXISTS resources_select ON public.resources;
CREATE POLICY resources_select ON public.resources
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

DROP POLICY IF EXISTS resources_update ON public.resources;
CREATE POLICY resources_update ON public.resources
  FOR UPDATE TO tori_app USING (private.is_member(business_id, 'admin')) WITH CHECK (private.is_member(business_id, 'admin'));

-- service_staff
DROP POLICY IF EXISTS service_staff_select ON public.service_staff;
CREATE POLICY service_staff_select ON public.service_staff
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

-- services
DROP POLICY IF EXISTS services_select ON public.services;
CREATE POLICY services_select ON public.services
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

DROP POLICY IF EXISTS services_insert ON public.services;
CREATE POLICY services_insert ON public.services
  FOR INSERT TO tori_app WITH CHECK (private.is_member(business_id, 'admin'));

DROP POLICY IF EXISTS services_update ON public.services;
CREATE POLICY services_update ON public.services
  FOR UPDATE TO tori_app USING (private.is_member(business_id, 'admin')) WITH CHECK (private.is_member(business_id, 'admin'));

DROP POLICY IF EXISTS services_delete ON public.services;
CREATE POLICY services_delete ON public.services
  FOR DELETE TO tori_app USING (private.is_member(business_id, 'admin'));

-- slug_redirects
DROP POLICY IF EXISTS redirects_select_admin ON public.slug_redirects;
CREATE POLICY redirects_select_admin ON public.slug_redirects
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'admin'));

-- subscriptions
DROP POLICY IF EXISTS subscriptions_select ON public.subscriptions;
CREATE POLICY subscriptions_select ON public.subscriptions
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

-- waitlist_entries
DROP POLICY IF EXISTS waitlist_entries_select ON public.waitlist_entries;
CREATE POLICY waitlist_entries_select ON public.waitlist_entries
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

-- waitlist_offers
DROP POLICY IF EXISTS waitlist_offers_select ON public.waitlist_offers;
CREATE POLICY waitlist_offers_select ON public.waitlist_offers
  FOR SELECT TO tori_app USING (private.is_member(business_id, 'staff'));

-- 10. Schema, table, sequence, and function grants for tori_app & tori_service
GRANT USAGE ON SCHEMA auth TO tori_app, tori_service;
GRANT EXECUTE ON FUNCTION auth.uid() TO tori_app, tori_service;
GRANT EXECUTE ON FUNCTION auth.jwt() TO tori_app, tori_service;

GRANT USAGE, CREATE ON SCHEMA public, private, auth TO postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.users TO postgres;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO postgres;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, private, auth TO postgres;

GRANT USAGE ON SCHEMA public, private TO tori_service;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
    GRANT USAGE ON SCHEMA extensions TO tori_service;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tori_service;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.users TO tori_service;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tori_service;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO tori_service;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA private TO tori_service;

-- Least-privilege adjustments for tori_app
GRANT SELECT ON public.app_users, auth.users TO tori_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  public.app_users,
  public.platform_admins,
  public.audit_log,
  public.billing_events,
  public.domain_events,
  public.email_suppressions,
  public.job_runs,
  public.rate_counters,
  public.token_uses
FROM tori_app;
