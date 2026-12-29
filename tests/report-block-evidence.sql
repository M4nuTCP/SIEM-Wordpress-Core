-- Isolated DB only. Set test.report_site_id to a synthetic site's UUID first.
-- All inserted evidence is rolled back. Never point this at a production database.
BEGIN;
INSERT INTO public.alerts (event_uuid, dedup_key, site_id, domain, event_type, severity,
  summary, description, occurred_at, detected_at, remediation, status, details)
SELECT gen_random_uuid(), 'report-evidence-' || gen_random_uuid(),
  current_setting('test.report_site_id')::uuid, 'report-evidence.example.test',
  'scanner_detected', 'medium', 'Synthetic report evidence', '', '2037-01-01', '2037-01-01', '[]', status, details
FROM (VALUES
  ('resolved', '{}'::jsonb), ('open', '{"blocked":true}'::jsonb),
  ('acknowledged', '{"was_blocked":true}'::jsonb), ('resolved', '{"blocked":false,"was_blocked":false}'::jsonb),
  ('resolved', '{"blocked":"true","was_blocked":1}'::jsonb), ('acknowledged', '{"mitigated":true,"http_status":403,"success":true}'::jsonb),
  ('resolved', NULL::jsonb), ('resolved', '"{\"blocked\":true}"'::jsonb),
  ('open', '{"blocked":true,"was_blocked":true}'::jsonb)
) AS fixtures(status, details);

DO $$ DECLARE result jsonb; BEGIN
  result := public.get_report_alert_stats(ARRAY[current_setting('test.report_site_id')::uuid], '2037-01-01', '2037-01-02');
  IF result->>'total_attacks' <> '9' OR result->>'blocked_alerts' <> '3'
    OR result->>'blocked_attacks' <> '3' OR result->>'resolved_alerts' <> '5' THEN
    RAISE EXCEPTION 'Evidence and investigation counts differ: %', result;
  END IF;
  result := public.get_report_alert_stats(ARRAY[]::uuid[], '2037-01-01', '2037-01-02');
  IF result->>'total_attacks' <> '0' OR result->>'blocked_alerts' <> '0' THEN RAISE EXCEPTION 'Scope leak'; END IF;
END $$;

-- Exact totals must not inherit the delivery table's 1000-row limit.
INSERT INTO public.alerts (event_uuid, dedup_key, site_id, domain, event_type, severity,
  summary, description, occurred_at, detected_at, remediation, status, details)
SELECT gen_random_uuid(), 'report-evidence-' || gen_random_uuid(),
  current_setting('test.report_site_id')::uuid, 'report-evidence.example.test',
  'scanner_detected', 'low', 'Synthetic report volume', '', '2037-01-01', '2037-01-01', '[]', 'open', jsonb_build_object('blocked', n <= 1001)
FROM generate_series(1, 1500) n;
DO $$ DECLARE result jsonb; BEGIN
  result := public.get_report_alert_stats(ARRAY[current_setting('test.report_site_id')::uuid], '2037-01-01', '2037-01-02');
  IF result->>'total_attacks' <> '1509' OR result->>'blocked_alerts' <> '1004' OR result->>'resolved_alerts' <> '5' THEN
    RAISE EXCEPTION 'Exact aggregate failed: %', result;
  END IF;
  IF has_function_privilege('anon', 'public.get_report_alert_stats(uuid[],timestamptz,timestamptz)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.get_report_alert_stats(uuid[],timestamptz,timestamptz)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.get_report_alert_stats(uuid[],timestamptz,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'RPC role boundary changed';
  END IF;
END $$;
SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM public.get_report_alert_stats(ARRAY[]::uuid[], '2037-01-01', '2037-01-02');
  RAISE EXCEPTION 'anon unexpectedly executed report RPC';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM public.get_report_alert_stats(ARRAY[]::uuid[], '2037-01-01', '2037-01-02');
  RAISE EXCEPTION 'authenticated unexpectedly executed report RPC';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
ROLLBACK;
