-- Índice compuesto para las queries calientes del SIEM: candidatas de
-- agrupación (site + tipo + estado) y listados ordenados por fecha.
-- Si la tabla es grande, conviene recrearlo CONCURRENTLY a mano.

CREATE INDEX IF NOT EXISTS idx_alerts_site_event_status_created
  ON public.alerts (site_id, event_type, status, created_at DESC);
