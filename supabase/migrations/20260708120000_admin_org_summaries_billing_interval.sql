-- admin_organization_summaries: expone billing_interval en el resumen del panel admin.
-- user_subscriptions.monthly_cost guarda el importe por periodo (mensual o anual), así que
-- hace falta billing_interval para interpretarlo.
-- Requiere DROP+CREATE porque cambia la firma de retorno de la función.

DROP FUNCTION IF EXISTS public.admin_organization_summaries();

CREATE OR REPLACE FUNCTION public.admin_organization_summaries()
 RETURNS TABLE(organization_id uuid, organization_name text, siem_id text, created_at timestamp with time zone, member_count bigint, domain_count bigint, active_domain_count bigint, subscription_status text, tier_code text, tier_name text, max_domains integer, monthly_cost numeric, billing_interval text, subscription_owner_email text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH org_members AS (
    SELECT
      p.organization_id,
      p.user_id,
      p.email,
      p.created_at
    FROM public.profiles p
    WHERE p.organization_id IS NOT NULL
      AND p.is_demo = false
  ),
  member_counts AS (
    SELECT organization_id, count(*)::bigint AS member_count
    FROM org_members
    GROUP BY organization_id
  ),
  domain_counts AS (
    SELECT
      om.organization_id,
      count(s.id)::bigint AS domain_count,
      count(s.id) FILTER (WHERE s.status = 'active')::bigint AS active_domain_count
    FROM org_members om
    LEFT JOIN public.sites s
      ON s.user_id = om.user_id
      AND s.is_demo = false
    GROUP BY om.organization_id
  ),
  subscription_rows AS (
    SELECT DISTINCT ON (om.organization_id)
      om.organization_id,
      us.subscription_status,
      mt.tier_code,
      mt.tier_name,
      us.max_domains,
      us.monthly_cost,
      us.billing_interval,
      om.email AS subscription_owner_email
    FROM org_members om
    JOIN public.user_subscriptions us
      ON us.user_id = om.user_id
    LEFT JOIN public.membership_tiers mt
      ON mt.id = us.membership_tier_id
    ORDER BY
      om.organization_id,
      CASE WHEN us.subscription_status = 'active' THEN 0 ELSE 1 END,
      us.updated_at DESC NULLS LAST,
      om.created_at ASC
  )
  SELECT
    o.id AS organization_id,
    o.name AS organization_name,
    o.siem_id,
    o.created_at,
    COALESCE(mc.member_count, 0) AS member_count,
    COALESCE(dc.domain_count, 0) AS domain_count,
    COALESCE(dc.active_domain_count, 0) AS active_domain_count,
    sr.subscription_status,
    sr.tier_code,
    sr.tier_name,
    sr.max_domains,
    sr.monthly_cost,
    sr.billing_interval,
    sr.subscription_owner_email
  FROM public.organizations o
  LEFT JOIN member_counts mc ON mc.organization_id = o.id
  LEFT JOIN domain_counts dc ON dc.organization_id = o.id
  LEFT JOIN subscription_rows sr ON sr.organization_id = o.id
  WHERE COALESCE(mc.member_count, 0) > 0
  ORDER BY o.created_at DESC;
$function$;

GRANT EXECUTE ON FUNCTION public.admin_organization_summaries() TO service_role;
