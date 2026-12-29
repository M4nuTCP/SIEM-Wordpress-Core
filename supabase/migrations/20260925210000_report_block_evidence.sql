
-- Block counts use strict recorded evidence, independently of investigation status.
-- Legacy blocked_attacks remains a corrected alias; new consumers require blocked_alerts.
-- Agregados exactos para render-report (evita el cap de 5000 filas al calcular KPIs).
-- Las listas de event_types replican NON_THREAT_EVENT_TYPES y UPDATE_EVENT_TYPES de
-- supabase/functions/render-report/index.ts — mantener sincronizadas.
CREATE OR REPLACE FUNCTION public.get_report_alert_stats(
  p_site_ids uuid[],
  p_date_start timestamptz,
  p_date_end timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
WITH scoped AS (
  SELECT event_type, severity, status, occurred_at, details,
    (event_type = ANY (ARRAY[
      'system.auto_update_plugin','system.auto_update_theme','system.manual_update_plugin','system.manual_update_theme',
      'plugin_change_alert','theme_change_alert','core_update_alert','check_component_update',
      'plugin_update','plugin_updated','plugin_installed','theme_update','theme_updated','theme_installed','theme_switched',
      'core_updated','wordpress_core_update','component_installed'
    ])) AS is_update,
    (
      event_type = ANY (ARRAY[
        'core_update_alert','check_component_update','plugin_change_alert','theme_change_alert',
        'plugin_update','plugin_updated','plugin_installed','plugin_activated','plugin_deactivated','plugin_deleted','plugin_change',
        'theme_update','theme_updated','theme_installed','theme_switched','theme_change','theme_deleted',
        'core_updated','wordpress_core_update','component_installed','component_deleted','system_notification'
      ]) OR event_type LIKE 'system.%'
    ) AS is_non_threat
  FROM alerts
  WHERE site_id = ANY (p_site_ids)
    AND occurred_at >= p_date_start
    AND occurred_at <= p_date_end
),
attacks AS (
  SELECT * FROM scoped WHERE NOT is_update AND NOT is_non_threat AND severity IS DISTINCT FROM 'info'
)
SELECT jsonb_build_object(
  'total_alerts', (SELECT count(*) FROM scoped),
  'total_attacks', (SELECT count(*) FROM attacks),
  'blocked_attacks', (SELECT count(*) FROM attacks WHERE details->'blocked' = 'true'::jsonb OR details->'was_blocked' = 'true'::jsonb),
  'blocked_alerts', (SELECT count(*) FROM attacks WHERE details->'blocked' = 'true'::jsonb OR details->'was_blocked' = 'true'::jsonb),
  'resolved_alerts', (SELECT count(*) FROM attacks WHERE status = 'resolved'),
  'update_events', (SELECT count(*) FROM scoped WHERE is_update),
  'severity_counts', COALESCE((SELECT jsonb_object_agg(severity, c) FROM (SELECT severity, count(*) AS c FROM attacks GROUP BY severity) s), '{}'::jsonb),
  'daily', COALESCE((SELECT jsonb_agg(jsonb_build_object('d', d, 'c', c) ORDER BY d) FROM (SELECT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d, count(*) AS c FROM attacks GROUP BY 1) t), '[]'::jsonb),
  'threat_counts', COALESCE((SELECT jsonb_agg(jsonb_build_object('event_type', event_type, 'severity', severity, 'count', c)) FROM (SELECT event_type, severity, count(*) AS c FROM attacks GROUP BY event_type, severity) t), '[]'::jsonb),
  'critical_open_days', COALESCE((SELECT jsonb_agg(DISTINCT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')) FROM scoped WHERE severity = 'critical' AND status = 'open'), '[]'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.get_report_alert_stats(uuid[], timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_report_alert_stats(uuid[], timestamptz, timestamptz) TO service_role;
;
