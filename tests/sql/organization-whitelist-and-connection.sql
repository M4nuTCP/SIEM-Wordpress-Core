BEGIN;
CREATE FUNCTION pg_temp.assert_ok(value boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $$;
SELECT set_config('request.jwt.claim.sub', :'owner_id', true);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner_id', 'role','authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.save_organization_whitelist('[{"ip":"192.0.2.40","description":"Maintenance"},{"ip":"2001:0db8::40"}]',coalesce((SELECT revision FROM public.organization_whitelist_policies WHERE organization_id=public.current_user_org_id()),0));
SELECT pg_temp.assert_ok((SELECT jsonb_array_length(entries)=2 FROM public.organization_whitelist_policies WHERE organization_id=public.current_user_org_id()),'organization saved once');
DO $$ BEGIN
  BEGIN PERFORM public.save_organization_whitelist('[]',-1); RAISE EXCEPTION 'stale accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN PERFORM public.validate_org_whitelist('[{"ip":"192.0.2.0/24"}]'); RAISE EXCEPTION 'range accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', :'analyst_id', true);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'analyst_id', 'role','authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE touched integer; BEGIN
  BEGIN PERFORM public.save_organization_whitelist('[]',0); RAISE EXCEPTION 'analyst write accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.claim_due_connection_checks(26); RAISE EXCEPTION 'public probe accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.organization_settings SET setting_value='[]' WHERE organization_id=public.current_user_org_id() AND setting_key='global_whitelist_ips'; GET DIAGNOSTICS touched=ROW_COUNT; IF touched>0 THEN RAISE EXCEPTION 'legacy trust write accepted'; END IF; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', :'outsider_id', true);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'outsider_id', 'role','authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_ok(NOT EXISTS(SELECT 1 FROM public.organization_whitelist_policies WHERE entries @> '[{"ip":"192.0.2.40"}]'),'other organization cannot read trust entries');
RESET ROLE;

-- Existing fixture only; every mutation below is rolled back.
-- From here on, act as the backend: the client guards on sites read these claims.
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.sites SET status='active',inactive_reason=NULL,is_demo=false,last_heartbeat=now()-interval '48 hours',heartbeat_timeout_hours=72 WHERE id=:'site_id';
DELETE FROM public.site_connection_checks WHERE site_id=:'site_id';
SELECT pg_temp.assert_ok(NOT EXISTS(SELECT 1 FROM public.claim_due_connection_checks(26) x WHERE x->>'id'=:'site_id'),'site threshold overrides global default');
UPDATE public.sites SET heartbeat_timeout_hours=8 WHERE id=:'site_id';
CREATE TEMP TABLE claimed AS SELECT x AS value FROM public.claim_due_connection_checks(26) x WHERE x->>'id'=:'site_id';
SELECT pg_temp.assert_ok((SELECT count(*)=1 FROM claimed),'stale site claimed');
SELECT pg_temp.assert_ok(NOT EXISTS(SELECT 1 FROM public.claim_due_connection_checks(26) x WHERE x->>'id'=:'site_id'),'concurrent run cannot probe leased site');
CREATE TEMP TABLE first_result AS SELECT public.finish_connection_check((value->>'id')::uuid,(value->>'lease')::uuid,(value->>'last_heartbeat')::timestamptz,false,'responding',200) AS value FROM claimed;
SELECT pg_temp.assert_ok((SELECT (value->>'confirmed_failure')::boolean=false FROM first_result),'first failed probe does not notify');
UPDATE public.site_connection_checks SET checked_at=now()-interval '6 minutes',first_failure_at=now()-interval '6 minutes' WHERE site_id=:'site_id';
TRUNCATE claimed;
INSERT INTO claimed SELECT x FROM public.claim_due_connection_checks(26) x WHERE x->>'id'=:'site_id';
CREATE TEMP TABLE second_result AS SELECT public.finish_connection_check((value->>'id')::uuid,(value->>'lease')::uuid,(value->>'last_heartbeat')::timestamptz,false,'responding',200) AS value FROM claimed;
SELECT pg_temp.assert_ok((SELECT (value->>'confirmed_failure')::boolean FROM second_result),'second separated failed probe can notify');
SELECT public.save_connection_alert(:'site_id',(SELECT (value->>'checked_at')::timestamptz FROM second_result),(SELECT (value->>'last_heartbeat')::timestamptz FROM claimed),'plugin_signal_lost','{"severity":"medium","summary":"Web responds; plugin missing","description":"Synthetic isolated test","details":{"connection_state":"plugin_signal_lost"}}');
SELECT pg_temp.assert_ok(EXISTS(SELECT 1 FROM public.alerts WHERE site_id=:'site_id' AND event_type='heartbeat_lost' AND severity='medium' AND status='open'),'reachable web is not a critical outage');
SELECT pg_temp.assert_ok((public.save_connection_alert(:'site_id',(SELECT (value->>'checked_at')::timestamptz FROM second_result),(SELECT (value->>'last_heartbeat')::timestamptz FROM claimed),'plugin_signal_lost','{"severity":"medium","summary":"Web responds","description":"Test","details":{}}')->>'notify')::boolean=false,'repeat check does not notify twice');
UPDATE public.site_connection_checks SET checked_at=now()-interval '6 minutes' WHERE site_id=:'site_id';
TRUNCATE claimed; INSERT INTO claimed SELECT x FROM public.claim_due_connection_checks(26) x WHERE x->>'id'=:'site_id';
SELECT public.finish_connection_check((value->>'id')::uuid,(value->>'lease')::uuid,(value->>'last_heartbeat')::timestamptz,true,'not_checked',NULL) FROM claimed;
SELECT pg_temp.assert_ok(NOT EXISTS(SELECT 1 FROM public.alerts WHERE site_id=:'site_id' AND event_type='heartbeat_lost' AND status='open'),'signed plugin recovery resolves alert');
SELECT pg_temp.assert_ok((SELECT last_heartbeat<now()-interval '47 hours' FROM public.sites WHERE id=:'site_id'),'probe does not fabricate scheduled heartbeat');
UPDATE public.site_connection_checks SET checked_at=now()-interval '6 minutes' WHERE site_id=:'site_id';
TRUNCATE claimed; INSERT INTO claimed SELECT x FROM public.claim_due_connection_checks(26) x WHERE x->>'id'=:'site_id';
UPDATE public.sites SET last_heartbeat=now() WHERE id=:'site_id';
SELECT pg_temp.assert_ok(public.finish_connection_check((value->>'id')::uuid,(value->>'lease')::uuid,(value->>'last_heartbeat')::timestamptz,false,'unreachable',NULL) IS NULL,'fresh heartbeat wins over stale in-flight probe') FROM claimed;
ROLLBACK;
