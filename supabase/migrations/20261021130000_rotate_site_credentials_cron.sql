-- =============================================================================
-- Cron de la rotación de credenciales: cada 30 minutos llama a la Edge Function
-- rotate-site-credentials con un lote de 10 sitios. La función solo toca sitios
-- activos, no demo, con plugin >= 1.4.6, sin rotación confirmada y con menos de 3
-- rechazos.
--
-- Sin secretos en el repositorio: la URL de las funciones y el x-cron-secret se
-- leen de Vault en cada ejecución (ver 20250903080300_siemwp_runtime_config.sql:
-- secretos siemwp_functions_url y siemwp_cron_secret).
--
-- Parar el cron: SELECT cron.unschedule('rotate-site-credentials');
-- =============================================================================

DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rotate-site-credentials') THEN
    PERFORM cron.unschedule('rotate-site-credentials');
  END IF;

  PERFORM cron.schedule(
    'rotate-site-credentials',
    '*/30 * * * *',
    $job$ SELECT public.siemwp_invoke_function('rotate-site-credentials', jsonb_build_object('limit', 10), true, 120000); $job$
  );
END
$migration$;
