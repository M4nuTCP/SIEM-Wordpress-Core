-- Métricas globales de la plataforma para el tab "Métricas" del panel admin
-- (/admin). Se consume EXCLUSIVAMENTE desde la edge function
-- admin-data (service role): a diferencia de get_capacity_metrics, aquí se
-- REVOCA el EXECUTE a anon/authenticated — Supabase concede EXECUTE por
-- defecto a esos roles y un REVOKE FROM PUBLIC a secas no basta.
--
-- Criterios compartidos con las agregaciones existentes:
--   · Se excluye TODO lo demo (sites.is_demo / profiles.is_demo = false).
--   · Las alertas sin site_id quedan fuera (mismo join que get_capacity_metrics).
--   · Una organización "cuenta" si tiene >= 1 miembro no demo
--     (mismo criterio que admin_organization_summaries).
--   · Suscripciones: una fila de user_subscriptions por organización vía DISTINCT
--     ON (igual que admin_organization_summaries); con billing_interval 'annual'
--     monthly_cost guarda el total del año, así que se normaliza con /12. En una
--     instalación sin suscripciones este bloque devuelve ceros.
--   · Las series diarias agrupan por día en UTC (date_trunc) y rellenan los
--     días sin datos a 0 con generate_series.

CREATE OR REPLACE FUNCTION public.get_platform_metrics(
  p_date_from timestamptz DEFAULT now() - interval '30 days',
  p_date_to   timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $$
DECLARE
  v_from timestamptz;
  v_to timestamptz;
  v_growth jsonb;
  v_daily_signups jsonb;
  v_revenue jsonb;
  v_security jsonb;
  v_daily_alerts jsonb;
  v_fleet jsonb;
  v_funnel jsonb;
BEGIN
  -- Normalización defensiva del rango: máximo 366 días y from < to.
  v_to := LEAST(COALESCE(p_date_to, now()), now());
  v_from := GREATEST(COALESCE(p_date_from, v_to - interval '30 days'), v_to - interval '366 days');
  IF v_from >= v_to THEN
    v_from := v_to - interval '30 days';
  END IF;

  -- CRECIMIENTO ---------------------------------------------------------------
  SELECT jsonb_build_object(
    'organizations_total', (
      SELECT count(DISTINCT p.organization_id)
      FROM profiles p
      WHERE p.is_demo = false AND p.organization_id IS NOT NULL
    ),
    'organizations_new', (
      SELECT count(*)
      FROM organizations o
      WHERE o.created_at >= v_from AND o.created_at < v_to
        AND EXISTS (
          SELECT 1 FROM profiles p
          WHERE p.organization_id = o.id AND p.is_demo = false
        )
    ),
    'sites_total',  (SELECT count(*) FROM sites WHERE is_demo = false),
    'sites_active', (SELECT count(*) FROM sites WHERE is_demo = false AND status = 'active'),
    'sites_new', (
      SELECT count(*)
      FROM sites
      WHERE is_demo = false AND created_at >= v_from AND created_at < v_to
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
        WHERE p.organization_id = o.id AND p.is_demo = false
      )
    GROUP BY 1
  ),
  site_days AS (
    SELECT date_trunc('day', s.created_at) AS day, count(*)::int AS sites
    FROM sites s
    WHERE s.is_demo = false AND s.created_at >= v_from AND s.created_at < v_to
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

  -- SUSCRIPCIONES -------------------------------------------------------------
  WITH org_members AS (
    SELECT p.organization_id, p.user_id, p.created_at
    FROM profiles p
    WHERE p.organization_id IS NOT NULL AND p.is_demo = false
  ),
  subscription_rows AS (
    SELECT DISTINCT ON (om.organization_id)
      om.organization_id,
      us.subscription_status,
      us.monthly_cost,
      us.billing_interval,
      mt.tier_code,
      mt.tier_name
    FROM org_members om
    JOIN user_subscriptions us ON us.user_id = om.user_id
    LEFT JOIN membership_tiers mt ON mt.id = us.membership_tier_id
    ORDER BY
      om.organization_id,
      CASE WHEN us.subscription_status = 'active' THEN 0 ELSE 1 END,
      us.updated_at DESC NULLS LAST,
      om.created_at ASC
  ),
  normalized AS (
    SELECT *,
      CASE WHEN billing_interval = 'annual'
           THEN COALESCE(monthly_cost, 0) / 12.0
           ELSE COALESCE(monthly_cost, 0)
      END AS mrr
    FROM subscription_rows
  )
  SELECT jsonb_build_object(
    'mrr_eur', COALESCE(round(sum(mrr) FILTER (WHERE subscription_status = 'active'), 2), 0),
    'paying_subscriptions', count(*) FILTER (WHERE subscription_status = 'active' AND mrr > 0),
    'trialing', count(*) FILTER (WHERE subscription_status = 'trialing'),
    'by_tier', COALESCE((
      SELECT jsonb_agg(t ORDER BY t.mrr_eur DESC)
      FROM (
        SELECT
          COALESCE(n.tier_name, n.tier_code, 'Sin plan') AS tier,
          count(*)::int AS organizations,
          round(COALESCE(sum(n.mrr) FILTER (WHERE n.subscription_status = 'active'), 0), 2) AS mrr_eur
        FROM normalized n
        GROUP BY 1
      ) t
    ), '[]'::jsonb)
  ) INTO v_revenue
  FROM normalized;

  -- SEGURIDAD -----------------------------------------------------------------
  SELECT jsonb_build_object(
    'alerts_total', (
      SELECT count(*)
      FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false
      WHERE a.occurred_at >= v_from AND a.occurred_at < v_to
    ),
    'alerts_open', (
      SELECT count(*)
      FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false
      WHERE a.status <> 'resolved'
    ),
    'critical_in_range', (
      SELECT count(*)
      FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false
      WHERE a.severity = 'critical' AND a.occurred_at >= v_from AND a.occurred_at < v_to
    ),
    'top_types', COALESCE((
      SELECT jsonb_agg(t)
      FROM (
        SELECT a.event_type AS type, count(*)::int AS count
        FROM alerts a JOIN sites s ON s.id = a.site_id AND s.is_demo = false
        WHERE a.occurred_at >= v_from AND a.occurred_at < v_to
        GROUP BY 1
        ORDER BY 2 DESC
        LIMIT 7
      ) t
    ), '[]'::jsonb),
    'mitigations_in_range', (
      SELECT count(*)
      FROM mitigation_logs m JOIN sites s ON s.id = m.site_id AND s.is_demo = false
      WHERE m.created_at >= v_from AND m.created_at < v_to
    ),
    'blocked_ips_active', (
      SELECT count(*)
      FROM blocked_ips b JOIN sites s ON s.id = b.site_id AND s.is_demo = false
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
      count(*) FILTER (WHERE a.severity = 'low')::int      AS low
    FROM alerts a
    JOIN sites s ON s.id = a.site_id AND s.is_demo = false
    WHERE a.occurred_at >= v_from AND a.occurred_at < v_to
    GROUP BY 1
  )
  SELECT jsonb_agg(jsonb_build_object(
    'date', to_char(d.day, 'YYYY-MM-DD'),
    'critical', COALESCE(ad.critical, 0),
    'high', COALESCE(ad.high, 0),
    'medium', COALESCE(ad.medium, 0),
    'low', COALESCE(ad.low, 0)
  ) ORDER BY d.day)
  INTO v_daily_alerts
  FROM days d
  LEFT JOIN alert_days ad ON ad.day = d.day;

  -- FLOTA ---------------------------------------------------------------------
  SELECT jsonb_build_object(
    'sites_with_heartbeat_24h', (
      SELECT count(DISTINCT h.site_id)
      FROM heartbeats h
      JOIN sites s ON s.id = h.site_id AND s.is_demo = false AND s.status = 'active'
      WHERE h.created_at > now() - interval '24 hours'
    ),
    'plugin_versions', COALESCE((
      SELECT jsonb_agg(t)
      FROM (
        SELECT COALESCE(s.plugin_version, 'desconocida') AS version, count(*)::int AS sites
        FROM sites s
        WHERE s.is_demo = false AND s.status = 'active'
        GROUP BY 1
        ORDER BY 2 DESC
        LIMIT 6
      ) t
    ), '[]'::jsonb),
    'reports_in_range', (
      SELECT count(*)
      FROM report_history rh
      JOIN profiles p ON p.user_id = rh.user_id AND p.is_demo = false
      WHERE rh.generated_at >= v_from AND rh.generated_at < v_to
    )
  ) INTO v_fleet;

  -- OTROS ----------------------------------------------------------
  SELECT jsonb_build_object(
    'waitlist_subscribers', (SELECT count(*) FROM waitlist_subscribers),
    'org_access_waitlist_pending', (
      SELECT count(*) FROM organization_access_waitlist WHERE status = 'pending'
    ),
    'support_open', (
      SELECT count(*) FROM support_conversations WHERE status NOT IN ('resolved', 'closed')
    ),
    'support_awaiting_admin', (
      SELECT count(*) FROM support_conversations WHERE status = 'awaiting_admin'
    ),
    'feedback_in_range', (
      SELECT count(*) FROM user_feedback WHERE created_at >= v_from AND created_at < v_to
    )
  ) INTO v_funnel;

  RETURN jsonb_build_object(
    'generated_at', now(),
    'range', jsonb_build_object('from', v_from, 'to', v_to),
    'growth', v_growth,
    'daily_signups', COALESCE(v_daily_signups, '[]'::jsonb),
    'revenue', v_revenue,
    'security', v_security,
    'daily_alerts', COALESCE(v_daily_alerts, '[]'::jsonb),
    'fleet', v_fleet,
    'funnel', v_funnel
  );
END;
$$;

-- Grants: EXECUTE solo para service_role (vía admin-data). Supabase concede
-- EXECUTE por defecto a anon/authenticated al crear la función: revocárselo
-- explícitamente además de a PUBLIC.
REVOKE ALL ON FUNCTION public.get_platform_metrics(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_platform_metrics(timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.get_platform_metrics(timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_platform_metrics(timestamptz, timestamptz) TO service_role;

COMMENT ON FUNCTION public.get_platform_metrics(timestamptz, timestamptz) IS
  'Métricas globales de la plataforma para el panel admin (tab Métricas). Solo service_role, vía la edge function admin-data. Excluye datos demo; series diarias en UTC.';
