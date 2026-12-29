-- Métricas de plataforma, ampliación:
--
-- 1) Etiqueta `profiles.is_internal`: cuentas internas (de pruebas o de
--    administración) que NO deben contar en las métricas de plataforma. Se marca
--    a mano (UPDATE public.profiles SET is_internal = true WHERE ...). NO se
--    reutiliza is_demo a propósito: is_demo afecta a todo el panel admin (listado
--    de usuarios/organizaciones, límite de organizaciones activas de Acceso,
--    avisos…). is_internal solo lo lee get_platform_metrics.
--
-- 2) Métricas nuevas: usuarios totales/nuevos, alertas resueltas en el
--    periodo (por resolved_at), top webs por alertas y serie diaria de
--    mitigaciones.
--
-- La exclusión de internos aplica a: conteos de organizaciones y usuarios,
-- suscripciones (org_members), sites (todas las agregaciones vía v_internal),
-- alertas/mitigaciones/IPs (heredan el filtro de sites) e informes.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_internal boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.profiles.is_internal IS
  'Cuenta interna (de pruebas o de administración): se excluye de las métricas de plataforma (get_platform_metrics). No confundir con is_demo, que gobierna el panel admin y las cuentas demo sembradas.';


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
  -- user_id de las cuentas internas: sus perfiles, sites y todo lo que cuelga
  -- de ellos quedan fuera de las métricas. COALESCE a array vacío: con cero
  -- internos, `= ANY('{}')` es false y no filtra nada.
  v_internal uuid[];
  v_growth jsonb;
  v_daily_signups jsonb;
  v_revenue jsonb;
  v_security jsonb;
  v_daily_alerts jsonb;
  v_daily_mitigations jsonb;
  v_fleet jsonb;
  v_funnel jsonb;
BEGIN
  -- Normalización defensiva del rango: máximo 366 días y from < to.
  v_to := LEAST(COALESCE(p_date_to, now()), now());
  v_from := GREATEST(COALESCE(p_date_from, v_to - interval '30 days'), v_to - interval '366 days');
  IF v_from >= v_to THEN
    v_from := v_to - interval '30 days';
  END IF;

  SELECT COALESCE(array_agg(user_id), '{}') INTO v_internal
  FROM profiles WHERE is_internal = true;

  -- CRECIMIENTO ---------------------------------------------------------------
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

  -- SUSCRIPCIONES -------------------------------------------------------------
  WITH org_members AS (
    SELECT p.organization_id, p.user_id, p.created_at
    FROM profiles p
    WHERE p.organization_id IS NOT NULL AND p.is_demo = false AND p.is_internal = false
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
      -- La fila que representa a la org: activa con importe > trialing > activa
      -- sin importe > resto (el trigger de sites crea filas 'active' con importe
      -- 0 a cualquier miembro, y no deben ganar por updated_at).
      CASE
        WHEN us.subscription_status = 'active' AND COALESCE(us.monthly_cost, 0) > 0 THEN 0
        WHEN us.subscription_status = 'trialing' THEN 1
        WHEN us.subscription_status = 'active' THEN 2
        ELSE 3
      END,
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

  -- FLOTA ---------------------------------------------------------------------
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
        SELECT COALESCE(s.plugin_version, 'desconocida') AS version, count(*)::int AS sites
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
    'daily_mitigations', COALESCE(v_daily_mitigations, '[]'::jsonb),
    'fleet', v_fleet,
    'funnel', v_funnel
  );
END;
$$;

-- CREATE OR REPLACE conserva la ACL, pero se reafirma por claridad.
REVOKE ALL ON FUNCTION public.get_platform_metrics(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_platform_metrics(timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.get_platform_metrics(timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_platform_metrics(timestamptz, timestamptz) TO service_role;
