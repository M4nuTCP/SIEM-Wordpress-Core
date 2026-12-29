-- Disk IO: pg_cron keeps one row per run forever (two jobs run every minute), so
-- cron.job_run_details grows without limit. Keep 7 days and purge daily.
DELETE FROM cron.job_run_details WHERE start_time < now() - interval '7 days';
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'cleanup-cron-run-details';
SELECT cron.schedule('cleanup-cron-run-details', '40 3 * * *',
  $$DELETE FROM cron.job_run_details WHERE start_time < now() - interval '7 days'$$);
