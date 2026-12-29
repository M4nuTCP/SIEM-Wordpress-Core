-- =============================================================================
-- Default pg_cron schedule for the periodic Edge Functions.
--
-- Every job goes through public.siemwp_invoke_function(), which reads the
-- functions URL / cron secret from Vault at run time (see
-- 20250903080300_siemwp_runtime_config.sql). Until those secrets exist the jobs
-- run and log a WARNING without calling anything.
--
-- Adjust the cadence with cron.alter_job() or remove a job with
-- SELECT cron.unschedule('<name>').
-- =============================================================================

DO $$
DECLARE
  j record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not installed; periodic jobs were not scheduled';
    RETURN;
  END IF;

  FOR j IN
    SELECT * FROM (VALUES
      ('siemwp-check-heartbeat-timeouts', '*/5 * * * *',  $c$SELECT public.siemwp_invoke_function('check-heartbeat-timeouts', '{}'::jsonb, true, 60000)$c$),
      ('siemwp-schedule-reports',         '*/15 * * * *', $c$SELECT public.siemwp_invoke_function('schedule-reports', '{}'::jsonb, true, 120000)$c$),
      ('siemwp-auto-update-check',        '10 2 * * *',   $c$SELECT public.siemwp_invoke_function('auto-update-check', '{}'::jsonb, true, 120000)$c$),
      ('siemwp-cleanup-old-alerts',       '20 3 * * *',   $c$SELECT public.siemwp_invoke_function('cleanup-old-alerts', '{}'::jsonb, true, 120000)$c$)
    ) AS t(name, schedule, command)
  LOOP
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = j.name) THEN
      PERFORM cron.unschedule(j.name);
    END IF;
    PERFORM cron.schedule(j.name, j.schedule, j.command);
  END LOOP;
END
$$;
