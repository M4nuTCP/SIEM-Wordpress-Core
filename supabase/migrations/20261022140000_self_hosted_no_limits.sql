-- =============================================================================
-- Resource limits are disabled: every limit function reports "unlimited".
--
-- The subscription tables stay in the schema because foreign keys and queries
-- reference them.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_domain_quota(_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
WITH members AS (
  SELECT p.user_id
  FROM public.profiles p
  WHERE p.organization_id IS NOT NULL
    AND p.organization_id = (SELECT organization_id FROM public.profiles WHERE user_id = _user_id)
  UNION
  SELECT _user_id
  WHERE (SELECT organization_id FROM public.profiles WHERE user_id = _user_id) IS NULL
)
SELECT jsonb_build_object(
  'member_ids', (SELECT COALESCE(jsonb_agg(user_id), '[]'::jsonb) FROM members),
  'max_domains', 2147483647,
  'tier_name', 'Self-hosted',
  'total_domains', (SELECT count(*) FROM public.sites s
    WHERE s.user_id IN (SELECT user_id FROM members) AND s.status IN ('pending','active')),
  'active_domains', (SELECT count(*) FROM public.sites s
    WHERE s.user_id IN (SELECT user_id FROM members) AND s.status = 'active')
);
$$;

REVOKE ALL ON FUNCTION public.get_domain_quota(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_domain_quota(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.report_quota_limit(_user_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$ SELECT 2147483647; $$;

CREATE OR REPLACE FUNCTION public.validate_membership_limits(_user_id uuid, _action text)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN _action IN ('add_domain', 'add_report')
      THEN jsonb_build_object('allowed', true, 'current', 0, 'limit', 2147483647)
    ELSE jsonb_build_object('allowed', false, 'reason', 'Invalid action')
  END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_subscription_limits_for_user(_user_id uuid, _force boolean DEFAULT false)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT jsonb_build_object('status', 'ok', 'message', 'No limits configured',
                            'user_id', _user_id, 'excess', 0);
$$;

-- Alert retention is handled by the cleanup-old-alerts Edge Function
-- (ALERT_RETENTION_DAYS); the SQL job is a no-op.
CREATE OR REPLACE FUNCTION public.cleanup_alerts_by_retention()
RETURNS TABLE(tier_code text, users_affected integer, alerts_deleted integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  RETURN;
END;
$$;
