-- Everything a brand-new installation needs that earlier migrations left out.

-- 1. Profile of each new user.
-- create_user_profile() existed, but its trigger lives in the auth schema and no
-- migration created it: a new user had no profile and no role. The function also
-- ignored the company, position and phone asked for in the sign-up form.
CREATE OR REPLACE FUNCTION public.create_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (user_id, email, full_name, company, position, phone)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
        NULLIF(btrim(NEW.raw_user_meta_data->>'company'), ''),
        NULLIF(btrim(NEW.raw_user_meta_data->>'position'), ''),
        NULLIF(btrim(NEW.raw_user_meta_data->>'phone'), '')
    );

    -- The first user of an installation is its admin. The role is never read from
    -- the metadata, which the client controls.
    INSERT INTO public.user_roles (user_id, role)
    VALUES (
        NEW.id,
        CASE WHEN (SELECT COUNT(*) FROM auth.users) = 1 THEN 'admin' ELSE 'siem_manager' END::public.app_role
    )
    ON CONFLICT (user_id, role) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.create_user_profile();

-- 2. Domain counter.
-- The counter wrote a row in user_subscriptions for each new owner and required
-- a plan row that a self-hosted installation does not have, so adding the first
-- domain failed. Nothing reads the counter: get_domain_quota counts sites.
DROP TRIGGER IF EXISTS update_domain_count_on_site_insert ON public.sites;
DROP TRIGGER IF EXISTS update_domain_count_on_site_update ON public.sites;
DROP TRIGGER IF EXISTS update_domain_count_on_site_delete ON public.sites;
DROP FUNCTION IF EXISTS public.update_user_domain_count();

-- 3. Storage buckets.
--   reports        private, reached only through signed URLs
--   avatars        public, site logos and favicons shown in the panel
--   public-assets  public, logos printed on the cover of the reports
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('reports', 'reports', false, NULL, NULL),
  ('avatars', 'avatars', true, 2097152, ARRAY['image/*']),
  ('public-assets', 'public-assets', true, 2097152, ARRAY['image/*'])
ON CONFLICT (id) DO NOTHING;

-- 4. Uploads made from the panel. Each user writes only in their own folder:
-- avatars/sites/<user id>/ and public-assets/logos/<user id>/. Replacing a file
-- needs SELECT and UPDATE as well as INSERT.
DROP POLICY IF EXISTS "Users can upload their own site avatars" ON storage.objects;
CREATE POLICY "Users can upload their own site avatars" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = 'sites'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND (SELECT public.session_mfa_satisfied())
  );

DROP POLICY IF EXISTS "Users can replace their own site avatars" ON storage.objects;
CREATE POLICY "Users can replace their own site avatars" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = 'sites'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = 'sites'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND (SELECT public.session_mfa_satisfied())
  );

DROP POLICY IF EXISTS "Users can read their own report logos" ON storage.objects;
CREATE POLICY "Users can read their own report logos" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'logos'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  );

DROP POLICY IF EXISTS "Users can upload their own report logos" ON storage.objects;
CREATE POLICY "Users can upload their own report logos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'logos'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND (SELECT public.session_mfa_satisfied())
  );

DROP POLICY IF EXISTS "Users can replace their own report logos" ON storage.objects;
CREATE POLICY "Users can replace their own report logos" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'logos'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'public-assets'
    AND (storage.foldername(name))[1] = 'logos'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND (SELECT public.session_mfa_satisfied())
  );

-- 5. Old tables that nothing reads or writes any more. Two of
-- them accepted rows from anyone holding the publishable key.
DROP VIEW IF EXISTS public.public_pricing_summary;
DROP TABLE IF EXISTS
  public.stripe_webhook_logs,
  public.polar_webhook_logs,
  public.tutorial_video_views,
  public.tutorial_videos,
  public.roadmap_items,
  public.email_verifications,
  public.password_resets,
  public.encrypted_data,
  public.support_settings;

DROP POLICY IF EXISTS "Anyone can insert feedback" ON public.user_feedback;
REVOKE INSERT, UPDATE, DELETE ON public.user_feedback FROM anon, authenticated;

-- 6. Leftover functions. No code calls them, and several
-- ran with owner rights for anyone holding the publishable key.
DROP FUNCTION IF EXISTS
  public.apply_scheduled_domain_changes(),
  public.calculate_subscription_cost(uuid, integer),
  public.calculate_domain_pricing(integer),
  public.calculate_tier_domain_pricing(text, integer),
  public.cleanup_expired_close_requests(),
  public.cleanup_expired_pilot_sessions(),
  public.cleanup_orphan_support_attachments(),
  public.cleanup_resolved_support_conversations(),
  public.support_cleanup_targets(),
  public.support_attachment_conv_id(text),
  public.get_support_conversation_members(uuid),
  public.reset_demo_data(uuid),
  public.enforce_all_subscription_limits(),
  public.trigger_enforce_limits_on_tier_change(),
  public.reactivate_domains_on_upgrade(uuid, integer);

-- 7. Functions that only the server or a signed-in user needs.
REVOKE EXECUTE ON FUNCTION
  public.cleanup_expired_backups(),
  public.cleanup_old_login_attempts(),
  public.extract_ip_from_alert(jsonb, jsonb, text, text),
  public.generate_siem_id()
FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  fn regprocedure;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'cleanup_expired_ip_blocks', 'cleanup_expired_silences',
        'current_user_can_access_report_sites', 'current_user_is_platform_admin',
        'get_manual_groups_with_alerts', 'get_siem_alert_metrics',
        'get_siem_alerts_page', 'get_siem_overview_data', 'get_unread_alert_counts',
        'has_role', 'is_siem_manager', 'mark_alerts_read', 'same_organization',
        'set_member_role', 'validate_org_whitelist'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn);
  END LOOP;
END;
$$;

-- 8. A user could mark their own profile as demo or internal and disappear from
-- the lists of the /admin panel.
CREATE OR REPLACE FUNCTION public.prevent_client_profile_sensitive_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  active_role text := COALESCE(auth.role()::text, '');
BEGIN
  IF jwt_role = 'service_role' OR active_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.email_verified IS DISTINCT FROM OLD.email_verified
    OR NEW.is_active IS DISTINCT FROM OLD.is_active
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.username IS DISTINCT FROM OLD.username
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
    OR NEW.is_internal IS DISTINCT FROM OLD.is_internal
  THEN
    RAISE EXCEPTION 'Direct updates to protected profile fields are not allowed'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_client_profile_sensitive_update ON public.profiles;
CREATE TRIGGER prevent_client_profile_sensitive_update
  BEFORE UPDATE OF id, user_id, email, email_verified, is_active, organization_id,
    username, created_at, is_demo, is_internal
  ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_client_profile_sensitive_update();

-- 9. Requests to join an organization are created only by the join-organization
-- function, which checks the join password.
DROP POLICY IF EXISTS join_requests_insert ON public.join_requests;

-- 10. The functions log these events, but the original constraint rejected them.
ALTER TABLE public.security_events DROP CONSTRAINT IF EXISTS security_events_event_type_check;
ALTER TABLE public.security_events ADD CONSTRAINT security_events_event_type_check CHECK (
  event_type = ANY (ARRAY[
    'suspicious_login', 'brute_force', 'rate_limit_exceeded', 'anomalous_access',
    'ddos_attempt', 'token_abuse', 'data_breach_attempt',
    'brute_force_detected', 'successful_login_after_brute_force',
    'scanner_detection_critical', 'suspicious_query_detected', 'ip_unblocked'
  ])
);

-- 11. New report schedules use UTC unless the user picks a time zone.
ALTER TABLE public.report_automations ALTER COLUMN timezone SET DEFAULT 'UTC';

-- 12. The /admin metrics and summaries without the billing data of the hosted
-- service. The panel does not read it.
CREATE OR REPLACE FUNCTION public.get_platform_metrics(
  p_date_from timestamptz DEFAULT now() - interval '30 days',
  p_date_to   timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_from timestamptz;
  v_to timestamptz;
  -- Internal accounts and their sites are left out of the metrics.
  v_internal uuid[];
  v_growth jsonb;
  v_daily_signups jsonb;
  v_security jsonb;
  v_daily_alerts jsonb;
  v_daily_mitigations jsonb;
  v_fleet jsonb;
BEGIN
  -- At most 366 days, and from < to.
  v_to := LEAST(COALESCE(p_date_to, now()), now());
  v_from := GREATEST(COALESCE(p_date_from, v_to - interval '30 days'), v_to - interval '366 days');
  IF v_from >= v_to THEN
    v_from := v_to - interval '30 days';
  END IF;

  SELECT COALESCE(array_agg(user_id), '{}') INTO v_internal
  FROM profiles WHERE is_internal = true;

  -- Growth
  SELECT jsonb_build_object(
    'organizations_total', (
      SELECT count(DISTINCT p.organization_id)
      FROM profiles p
      WHERE p.is_demo = false AND p.is_internal = false AND p.organization_id IS NOT NULL
    ),
    'organizations_new', (
      SELECT count(*)
      FROM organizations o
      WHERE o.created_at >= v_from AND o.created_at < v_to
        AND EXISTS (
          SELECT 1 FROM profiles p
          WHERE p.organization_id = o.id AND p.is_demo = false AND p.is_internal = false
        )
    ),
    'users_total', (
      SELECT count(*) FROM profiles WHERE is_demo = false AND is_internal = false
    ),
    'users_new', (
      SELECT count(*) FROM profiles
      WHERE is_demo = false AND is_internal = false
        AND created_at >= v_from AND created_at < v_to
    ),
    'sites_total', (
      SELECT count(*) FROM sites s
      WHERE s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
    ),
    'sites_active', (
      SELECT count(*) FROM sites s
      WHERE s.is_demo = false AND s.status = 'active' AND NOT (s.user_id = ANY(v_internal))
    ),
    'sites_new', (
      SELECT count(*) FROM sites s
      WHERE s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
        AND s.created_at >= v_from AND s.created_at < v_to
    )
  ) INTO v_growth;

  WITH days AS (
    SELECT generate_series(date_trunc('day', v_from), date_trunc('day', v_to), interval '1 day') AS day
  ),
  org_days AS (
    SELECT date_trunc('day', o.created_at) AS day, count(*)::int AS orgs
    FROM organizations o
    WHERE o.created_at >= v_from AND o.created_at < v_to
      AND EXISTS (
        SELECT 1 FROM profiles p
        WHERE p.organization_id = o.id AND p.is_demo = false AND p.is_internal = false
      )
    GROUP BY 1
  ),
  site_days AS (
    SELECT date_trunc('day', s.created_at) AS day, count(*)::int AS sites
    FROM sites s
    WHERE s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
      AND s.created_at >= v_from AND s.created_at < v_to
    GROUP BY 1
  )
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d.day, 'YYYY-MM-DD'),
    'organizations', COALESCE(od.orgs, 0),
    'sites', COALESCE(sd.sites, 0)
  ) ORDER BY d.day)
  INTO v_daily_signups
  FROM days d
  LEFT JOIN org_days od ON od.day = d.day
  LEFT JOIN site_days sd ON sd.day = d.day;

  -- Security
  SELECT jsonb_build_object(
    'alerts_total', (
      SELECT count(*)
      FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
      WHERE a.occurred_at >= v_from AND a.occurred_at < v_to
    ),
    'alerts_open', (
      SELECT count(*)
      FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
      WHERE a.status <> 'resolved'
    ),
    'alerts_resolved_in_range', (
      SELECT count(*)
      FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
      WHERE a.resolved_at >= v_from AND a.resolved_at < v_to
    ),
    'critical_in_range', (
      SELECT count(*)
      FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
      WHERE a.severity = 'critical' AND a.occurred_at >= v_from AND a.occurred_at < v_to
    ),
    'top_types', COALESCE((
      SELECT jsonb_agg(t)
      FROM (
        SELECT a.event_type AS type, count(*)::int AS count
        FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
        WHERE a.occurred_at >= v_from AND a.occurred_at < v_to
        GROUP BY 1
        ORDER BY 2 DESC
        LIMIT 7
      ) t
    ), '[]'::jsonb),
    'top_sites', COALESCE((
      SELECT jsonb_agg(t)
      FROM (
        SELECT s.domain, count(*)::int AS count
        FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
        WHERE a.occurred_at >= v_from AND a.occurred_at < v_to
        GROUP BY 1
        ORDER BY 2 DESC
        LIMIT 7
      ) t
    ), '[]'::jsonb),
    'mitigations_in_range', (
      SELECT count(*)
      FROM mitigation_logs m JOIN sites s ON s.id = m.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
      WHERE m.created_at >= v_from AND m.created_at < v_to
    ),
    'blocked_ips_active', (
      SELECT count(*)
      FROM blocked_ips b JOIN sites s ON s.id = b.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
      WHERE b.is_active = true
    )
  ) INTO v_security;

  WITH days AS (
    SELECT generate_series(date_trunc('day', v_from), date_trunc('day', v_to), interval '1 day') AS day
  ),
  alert_days AS (
    SELECT
      date_trunc('day', a.occurred_at) AS day,
      count(*) FILTER (WHERE a.severity = 'critical')::int AS critical,
      count(*) FILTER (WHERE a.severity = 'high')::int     AS high,
      count(*) FILTER (WHERE a.severity = 'medium')::int   AS medium,
      count(*) FILTER (WHERE a.severity = 'low')::int      AS low,
      count(*) FILTER (WHERE a.severity NOT IN ('critical', 'high', 'medium', 'low'))::int AS info
    FROM alerts a
    JOIN sites s ON s.id = a.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
    WHERE a.occurred_at >= v_from AND a.occurred_at < v_to
    GROUP BY 1
  )
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d.day, 'YYYY-MM-DD'),
    'critical', COALESCE(ad.critical, 0),
    'high', COALESCE(ad.high, 0),
    'medium', COALESCE(ad.medium, 0),
    'low', COALESCE(ad.low, 0),
    'info', COALESCE(ad.info, 0)
  ) ORDER BY d.day)
  INTO v_daily_alerts
  FROM days d
  LEFT JOIN alert_days ad ON ad.day = d.day;

  WITH days AS (
    SELECT generate_series(date_trunc('day', v_from), date_trunc('day', v_to), interval '1 day') AS day
  ),
  mitigation_days AS (
    SELECT date_trunc('day', m.created_at) AS day, count(*)::int AS mitigations
    FROM mitigation_logs m
    JOIN sites s ON s.id = m.site_id AND s.is_demo = false AND NOT (s.user_id = ANY(v_internal))
    WHERE m.created_at >= v_from AND m.created_at < v_to
    GROUP BY 1
  )
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d.day, 'YYYY-MM-DD'),
    'mitigations', COALESCE(md.mitigations, 0)
  ) ORDER BY d.day)
  INTO v_daily_mitigations
  FROM days d
  LEFT JOIN mitigation_days md ON md.day = d.day;

  -- Fleet
  SELECT jsonb_build_object(
    'sites_with_heartbeat_24h', (
      SELECT count(DISTINCT h.site_id)
      FROM heartbeats h
      JOIN sites s ON s.id = h.site_id AND s.is_demo = false AND s.status = 'active' AND NOT (s.user_id = ANY(v_internal))
      WHERE h.created_at > now() - interval '24 hours'
    ),
    'plugin_versions', COALESCE((
      SELECT jsonb_agg(t)
      FROM (
        SELECT COALESCE(s.plugin_version, 'unknown') AS version, count(*)::int AS sites
        FROM sites s
        WHERE s.is_demo = false AND s.status = 'active' AND NOT (s.user_id = ANY(v_internal))
        GROUP BY 1
        ORDER BY 2 DESC
        LIMIT 6
      ) t
    ), '[]'::jsonb),
    'reports_in_range', (
      SELECT count(*)
      FROM report_history rh
      JOIN profiles p ON p.user_id = rh.user_id AND p.is_demo = false AND p.is_internal = false
      WHERE rh.generated_at >= v_from AND rh.generated_at < v_to
    )
  ) INTO v_fleet;

  RETURN jsonb_build_object(
    'generated_at', now(),
    'range', jsonb_build_object('from', v_from, 'to', v_to),
    'growth', v_growth,
    'daily_signups', COALESCE(v_daily_signups, '[]'::jsonb),
    'security', v_security,
    'daily_alerts', COALESCE(v_daily_alerts, '[]'::jsonb),
    'daily_mitigations', COALESCE(v_daily_mitigations, '[]'::jsonb),
    'fleet', v_fleet
  );
END;
$$;

DROP FUNCTION IF EXISTS public.admin_organization_summaries();
CREATE FUNCTION public.admin_organization_summaries()
RETURNS TABLE(
  organization_id uuid,
  organization_name text,
  siem_id text,
  created_at timestamptz,
  member_count bigint,
  domain_count bigint,
  active_domain_count bigint
)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    o.id,
    o.name,
    o.siem_id,
    o.created_at,
    count(DISTINCT p.user_id),
    count(DISTINCT s.id),
    count(DISTINCT s.id) FILTER (WHERE s.status = 'active')
  FROM public.organizations o
  JOIN public.profiles p ON p.organization_id = o.id AND p.is_demo = false
  LEFT JOIN public.sites s ON s.user_id = p.user_id AND s.is_demo = false
  GROUP BY o.id
  ORDER BY o.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.admin_organization_summaries() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_organization_summaries() TO service_role;

-- 13. Old tables that only those two functions still read.
ALTER TABLE public.profiles DROP COLUMN IF EXISTS pilot_company_id;
-- user_subscriptions stays: it holds the domain limit of each account.
ALTER TABLE public.user_subscriptions
  DROP COLUMN IF EXISTS membership_tier_id,
  DROP COLUMN IF EXISTS stripe_customer_id,
  DROP COLUMN IF EXISTS stripe_subscription_id,
  DROP COLUMN IF EXISTS polar_customer_id,
  DROP COLUMN IF EXISTS polar_subscription_id,
  DROP COLUMN IF EXISTS billing_provider,
  DROP COLUMN IF EXISTS billing_status_source,
  DROP COLUMN IF EXISTS last_billing_sync_at,
  DROP COLUMN IF EXISTS migration_status,
  DROP COLUMN IF EXISTS billing_interval,
  DROP COLUMN IF EXISTS billing_cycle_start,
  DROP COLUMN IF EXISTS billing_cycle_end,
  DROP COLUMN IF EXISTS monthly_cost,
  DROP COLUMN IF EXISTS subscription_status,
  DROP COLUMN IF EXISTS current_period_start,
  DROP COLUMN IF EXISTS current_period_end,
  DROP COLUMN IF EXISTS cancel_at_period_end,
  DROP COLUMN IF EXISTS cancelled_at;
DROP TABLE IF EXISTS
  public.organization_access_waitlist,
  public.waitlist_subscribers,
  public.pilot_access_sessions,
  public.pilot_companies,
  public.support_close_requests,
  public.support_messages,
  public.support_conversations,
  public.tier_domain_pricing,
  public.pricing_tiers,
  public.membership_tiers,
  public.terms_acceptances,
  public.user_feedback,
  public.api_keys,
  public.external_resources;

-- 14. Ending a session in the panel closes it in Supabase Auth as well: without
--     its row in auth.sessions the refresh token stops working. The access token
--     already issued lasts until it expires (one hour by default).
CREATE OR REPLACE FUNCTION public.revoke_terminated_session()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  DELETE FROM auth.sessions s
   WHERE s.id::text = NEW.session_id
     AND s.user_id = NEW.user_id;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.revoke_terminated_session() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS revoke_terminated_session ON public.user_sessions;
CREATE TRIGGER revoke_terminated_session
  AFTER UPDATE OF terminated_at ON public.user_sessions
  FOR EACH ROW
  WHEN (OLD.terminated_at IS NULL AND NEW.terminated_at IS NOT NULL)
  EXECUTE FUNCTION public.revoke_terminated_session();

-- 15. A saved SMTP password is only valid for the server it was saved with.
--     Clients cannot read it, so changing the server without sending the password
--     again could deliver it to another server.
CREATE OR REPLACE FUNCTION public.mark_smtp_password_sent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  PERFORM set_config('siemwp.smtp_password_sent', NEW.id::text, true);
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_smtp_host_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF lower(trim(NEW.host)) IS DISTINCT FROM lower(trim(OLD.host))
    AND OLD.password IS NOT NULL
    AND current_setting('siemwp.smtp_password_sent', true) IS DISTINCT FROM NEW.id::text
  THEN
    RAISE EXCEPTION 'Enter the SMTP password again to change the server'
      USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('siemwp.smtp_password_sent', '', true);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_smtp_password_sent() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_smtp_host_change() FROM PUBLIC, anon, authenticated;

-- Triggers run in alphabetical order: the mark goes first. "UPDATE OF password"
-- fires when the statement includes the column, even with the same value.
DROP TRIGGER IF EXISTS smtp_a_password_sent ON public.smtp_accounts;
CREATE TRIGGER smtp_a_password_sent
  BEFORE UPDATE OF password ON public.smtp_accounts
  FOR EACH ROW EXECUTE FUNCTION public.mark_smtp_password_sent();
DROP TRIGGER IF EXISTS smtp_b_guard_host ON public.smtp_accounts;
CREATE TRIGGER smtp_b_guard_host
  BEFORE UPDATE ON public.smtp_accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_smtp_host_change();

-- 16. The organization of a new site is always the one of its owner. Clients
--     could send another one and add a site to the list of that organization.
CREATE OR REPLACE FUNCTION public.sites_set_org_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.organization_id IS NULL OR NOT public.request_is_privileged() THEN
    NEW.organization_id := (
      SELECT p.organization_id FROM public.profiles p WHERE p.user_id = NEW.user_id LIMIT 1
    );
  END IF;
  RETURN NEW;
END;
$function$;
