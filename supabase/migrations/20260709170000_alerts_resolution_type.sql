-- Trazabilidad de resoluciones: distingue auto vs manual y el mecanismo.
-- Valores por convención (sin CHECK para máxima compatibilidad hacia atrás):
--   'manual'             resuelta por un usuario desde el panel
--   'filter_bulk'        resuelta en bloque por filtro desde el panel
--   'auto_block'         auto-resuelta al bloquearse la IP (mitigation-update)
--   'heartbeat_recovery' auto-resuelta al recuperarse el heartbeat
--   'group_cascade'      resuelta en cascada al resolver su grupo
ALTER TABLE public.alerts ADD COLUMN IF NOT EXISTS resolution_type text;
