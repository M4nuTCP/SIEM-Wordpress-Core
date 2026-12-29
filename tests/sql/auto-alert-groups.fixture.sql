-- Synthetic, disposable fixture for tests/autoAlertGroups.postgres.test.mjs ONLY.
-- The runner requires the dedicated database siemwp_sql_test and an explicit opt-in.
CREATE TABLE public.siemwp_fixture_marker (purpose text PRIMARY KEY);
INSERT INTO public.siemwp_fixture_marker VALUES ('synthetic-auto-group-tests-only');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS auth;
-- Keep Supabase's real auth.uid when available. Plain PostgreSQL uses its claims contract.
DO $outer$ BEGIN
  IF to_regprocedure('auth.uid()') IS NULL THEN
    EXECUTE $fn$CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $uid$
      SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
    $uid$$fn$;
  END IF;
END $outer$;

CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, organization_id uuid);
CREATE TABLE public.sites(id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.profiles(user_id));
CREATE TABLE public.alerts(
  event_uuid uuid PRIMARY KEY, site_id uuid REFERENCES public.sites(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  resolved_at timestamptz, acknowledged_at timestamptz, resolved_by uuid,
  resolution_type text, resolution_note text
);
CREATE TABLE public.manual_alert_groups(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.profiles(user_id),
  site_id uuid REFERENCES public.sites(id), name text, description text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  alert_count integer DEFAULT 0, updated_at timestamptz DEFAULT now(),
  resolved_at timestamptz, acknowledged_at timestamptz,
  auto_group_key text, auto_group_kind text, first_seen_at timestamptz, last_seen_at timestamptz
);
CREATE UNIQUE INDEX idx_manual_alert_groups_auto_group_key ON public.manual_alert_groups(auto_group_key) WHERE auto_group_key IS NOT NULL;
CREATE TABLE public.manual_alert_group_members(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.manual_alert_groups(id) ON DELETE CASCADE,
  alert_id uuid NOT NULL REFERENCES public.alerts(event_uuid) ON DELETE CASCADE,
  UNIQUE(group_id, alert_id)
);
CREATE INDEX ON public.manual_alert_group_members(alert_id);
CREATE TABLE public.system_activity_log(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_type text NOT NULL,
  description text NOT NULL, metadata jsonb DEFAULT '{}', created_at timestamptz DEFAULT now()
);

-- Same tenant authorization predicates as the source schema. The fixture intentionally
-- grants functions to anon by default to catch missing revocations in new migrations.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT SELECT ON public.profiles, public.sites TO authenticated;
GRANT SELECT, UPDATE, DELETE ON public.alerts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.manual_alert_groups, public.manual_alert_group_members TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
ALTER TABLE public.alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_alert_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_alert_group_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY alerts_access ON public.alerts TO authenticated USING (EXISTS (
  SELECT 1 FROM public.sites s WHERE s.id = alerts.site_id AND (
    s.user_id = auth.uid() OR EXISTS (
      SELECT 1 FROM public.profiles p1 JOIN public.profiles p2 ON p1.organization_id = p2.organization_id
      WHERE p1.user_id = s.user_id AND p2.user_id = auth.uid() AND p1.organization_id IS NOT NULL
    )
  )
));
CREATE POLICY groups_select ON public.manual_alert_groups FOR SELECT TO authenticated USING (
  user_id = auth.uid() OR EXISTS (
    SELECT 1 FROM public.profiles p1 JOIN public.profiles p2 ON p1.organization_id = p2.organization_id
    WHERE p1.user_id = manual_alert_groups.user_id AND p2.user_id = auth.uid() AND p1.organization_id IS NOT NULL
  )
);
CREATE POLICY groups_update ON public.manual_alert_groups FOR UPDATE TO authenticated USING (user_id = auth.uid());
CREATE POLICY groups_insert ON public.manual_alert_groups FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY members_select ON public.manual_alert_group_members FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.manual_alert_groups g WHERE g.id = group_id)
);
CREATE POLICY "Users can add members to their groups" ON public.manual_alert_group_members FOR INSERT TO authenticated WITH CHECK (
  EXISTS (SELECT 1 FROM public.manual_alert_groups g WHERE g.id = group_id AND g.user_id = auth.uid())
);
CREATE POLICY members_delete ON public.manual_alert_group_members FOR DELETE TO authenticated USING (
  EXISTS (SELECT 1 FROM public.manual_alert_groups g WHERE g.id = group_id AND g.user_id = auth.uid())
);
CREATE FUNCTION public.qa_uuid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
INSERT INTO public.profiles VALUES (qa_uuid(1), qa_uuid(10)), (qa_uuid(2), qa_uuid(10)), (qa_uuid(3), qa_uuid(20));
INSERT INTO public.sites VALUES (qa_uuid(101), qa_uuid(1)), (qa_uuid(102), qa_uuid(3));
CREATE FUNCTION public.qa_assert(ok boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'assertion: %', message; END IF; END $$;
CREATE FUNCTION public.qa_alert(n integer, state text DEFAULT 'open', provenance text DEFAULT NULL, site integer DEFAULT 101)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.alerts(event_uuid, site_id, status, resolution_type, resolution_note, resolved_at, resolved_by)
  VALUES (qa_uuid(n), qa_uuid(site), state, provenance, 'preserve note ' || n,
    CASE WHEN state = 'resolved' THEN '2026-01-01'::timestamptz END,
    CASE WHEN state = 'resolved' THEN qa_uuid(2) END);
$$;
CREATE FUNCTION public.qa_group(n integer, kind text DEFAULT 'similar_alerts', state text DEFAULT 'open')
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.manual_alert_groups(id, user_id, site_id, name, auto_group_kind, status)
  VALUES (qa_uuid(n), qa_uuid(1), qa_uuid(101), 'Synthetic group ' || n, kind, state);
$$;
CREATE FUNCTION public.qa_member(g integer, a integer) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.manual_alert_group_members(group_id, alert_id) VALUES (qa_uuid(g), qa_uuid(a));
$$;
