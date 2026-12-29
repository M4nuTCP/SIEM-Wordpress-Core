-- Tablas con patrón cola (insert+delete masivo sobre pocas filas vivas): el scale_factor
-- por defecto (20% de filas vivas) casi nunca dispara autovacuum cuando quedan pocas filas,
-- y el bloat crece sin límite. Umbrales absolutos bajos en su lugar.
ALTER TABLE public.user_notifications  SET (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 200, autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 200);
ALTER TABLE public.system_activity_log SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_threshold = 2000);
ALTER TABLE public.alerts              SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_threshold = 2000);;
