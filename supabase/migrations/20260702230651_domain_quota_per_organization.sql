-- Cupo de dominios por ORGANIZACIÓN: se cuentan los dominios de todos los miembros y el
-- límite se lee de user_subscriptions.max_domains del admin de la organización (o del
-- propio usuario si no tiene organización). Espejo de report_quota_user_ids /
-- report_quota_limit. Solo service_role (la usan register-site, pair-plugin y
-- bulk-pairing).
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
),
lim AS (
  SELECT
    COALESCE(
      (SELECT us.max_domains
       FROM public.profiles me
       JOIN public.profiles adm ON adm.organization_id = me.organization_id
       JOIN public.user_roles ur ON ur.user_id = adm.user_id AND ur.role = 'admin'
       JOIN public.user_subscriptions us ON us.user_id = adm.user_id
       WHERE me.user_id = _user_id AND me.organization_id IS NOT NULL
       ORDER BY us.max_domains DESC NULLS LAST
       LIMIT 1),
      (SELECT us.max_domains FROM public.user_subscriptions us WHERE us.user_id = _user_id),
      1
    ) AS max_domains,
    COALESCE(
      (SELECT mt.tier_name
       FROM public.profiles me
       JOIN public.profiles adm ON adm.organization_id = me.organization_id
       JOIN public.user_roles ur ON ur.user_id = adm.user_id AND ur.role = 'admin'
       JOIN public.user_subscriptions us ON us.user_id = adm.user_id
       JOIN public.membership_tiers mt ON mt.id = us.membership_tier_id
       WHERE me.user_id = _user_id AND me.organization_id IS NOT NULL
       ORDER BY us.max_domains DESC NULLS LAST
       LIMIT 1),
      (SELECT mt.tier_name
       FROM public.user_subscriptions us
       JOIN public.membership_tiers mt ON mt.id = us.membership_tier_id
       WHERE us.user_id = _user_id),
      'Free'
    ) AS tier_name
)
SELECT jsonb_build_object(
  'member_ids', (SELECT COALESCE(jsonb_agg(user_id), '[]'::jsonb) FROM members),
  'max_domains', (SELECT max_domains FROM lim),
  'tier_name', (SELECT tier_name FROM lim),
  'total_domains', (SELECT count(*) FROM public.sites s
    WHERE s.user_id IN (SELECT user_id FROM members) AND s.status IN ('pending','active')),
  'active_domains', (SELECT count(*) FROM public.sites s
    WHERE s.user_id IN (SELECT user_id FROM members) AND s.status = 'active')
);
$$;

REVOKE ALL ON FUNCTION public.get_domain_quota(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_domain_quota(uuid) TO service_role;
