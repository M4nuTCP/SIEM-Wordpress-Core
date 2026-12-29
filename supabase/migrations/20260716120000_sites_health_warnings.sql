-- Telemetría de warnings de salud del plugin (WP-Cron, storage, firewall/logs).
-- El heartbeat online escribe la lista saneada de códigos activos; los plugins
-- antiguos (<1.4.0) no mandan el campo y la columna se queda intacta
-- (health_warnings_updated_at NULL = nunca ha reportado).
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS health_warnings jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS health_warnings_updated_at timestamptz;
