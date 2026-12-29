-- Índice para el filtro de severidad de get_siem_alerts_page: sin él, filtrar
-- por severidad (p.ej. 'critical') cae en un scan de toda la tabla con la
-- evaluación RLS por fila + count(*) OVER() + sort por occurred_at, que puede
-- superar el statement_timeout del rol authenticated. El otro índice compuesto
-- no sirve: ordena por created_at, no por occurred_at.

CREATE INDEX IF NOT EXISTS idx_alerts_site_severity_occurred
  ON public.alerts (site_id, severity, occurred_at DESC);
