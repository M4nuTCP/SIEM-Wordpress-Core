\set ON_ERROR_STOP on
-- For an isolated database with the full schema only. Requires synthetic fixture IDs and
-- a site whose domain is https://integration.example.test:
-- psql -v site_id=... -v owner_id=... -v analyst_id=... -v outsider_id=... -f ...
-- Every inserted row and change is rolled back, including trigger side effects.
BEGIN;
SET LOCAL statement_timeout = '15s';
SELECT set_config('smoke.site_id', :'site_id', true),
       set_config('smoke.owner_id', :'owner_id', true);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = current_setting('smoke.site_id')::uuid
    AND domain = 'https://integration.example.test' AND user_id = current_setting('smoke.owner_id')::uuid) THEN
    RAISE EXCEPTION 'isolated synthetic site required';
  END IF;
END $$;
SELECT gen_random_uuid() AS g, gen_random_uuid() AS a, gen_random_uuid() AS b, gen_random_uuid() AS c \gset
SELECT set_config('smoke.group_id', :'g', true), set_config('smoke.a', :'a', true), set_config('smoke.b', :'b', true);
INSERT INTO public.alerts(event_uuid,dedup_key,site_id,domain,event_type,severity,summary,description,occurred_at,detected_at,remediation)
SELECT id, 'smoke-' || id, :'site_id'::uuid, 'https://integration.example.test',
  'suspicious_query','low','Synthetic smoke','Synthetic evidence',now(),now(),'{}'::jsonb
FROM unnest(ARRAY[:'a'::uuid,:'b'::uuid,:'c'::uuid]) id;
INSERT INTO public.manual_alert_groups(id,user_id,site_id,name,auto_group_kind)
VALUES(:'g',:'owner_id',:'site_id','Synthetic rollback smoke','similar_alerts');
INSERT INTO public.manual_alert_group_members(group_id,alert_id) VALUES(:'g',:'a'),(:'g',:'b');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',:'owner_id')::text,true);
UPDATE public.alerts SET status='resolved',resolution_type='manual',resolved_by=:'owner_id',resolution_note='preserve individual resolution'
WHERE event_uuid=:'a';
SELECT set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',:'analyst_id')::text,true);
SELECT public.set_manual_alert_group_status(:'g','resolved');
SELECT public.set_manual_alert_group_status(:'g','open');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.alerts WHERE event_uuid=current_setting('smoke.a')::uuid
    AND status='resolved' AND resolution_type='manual' AND resolution_note='preserve individual resolution') THEN
    RAISE EXCEPTION 'individual resolution changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.alerts WHERE event_uuid=current_setting('smoke.b')::uuid
    AND status='open' AND resolution_type IS NULL) THEN RAISE EXCEPTION 'cascade did not reopen'; END IF;
END $$;
UPDATE public.alerts SET status='resolved',resolution_type='manual' WHERE event_uuid=:'b';
DO $$ DECLARE result jsonb; BEGIN
  result := public.set_manual_alert_group_status(current_setting('smoke.group_id')::uuid,'open');
  IF result->>'status' <> 'resolved' OR (result->>'alerts_updated')::integer <> 0 THEN
    RAISE EXCEPTION 'incorrect effective state';
  END IF;
END $$;

SELECT set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',:'outsider_id')::text,true);
DO $$ BEGIN
  PERFORM public.set_manual_alert_group_status(current_setting('smoke.group_id')::uuid,'resolved');
  RAISE EXCEPTION 'outsider was accepted';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT set_config('request.jwt.claims','{}',true);
DO $$ BEGIN
  PERFORM public.set_manual_alert_group_status(current_setting('smoke.group_id')::uuid,'resolved');
  RAISE EXCEPTION 'NULL session was accepted';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM public.set_manual_alert_group_status(current_setting('smoke.group_id')::uuid,'resolved');
  RAISE EXCEPTION 'anon was accepted';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;

RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.resolve_alerts_after_auto_block(:'site_id','192.0.2.73','scanner_detected','3','1 hour',ARRAY[:'c'::uuid]);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.manual_alert_groups
    WHERE auto_group_key='auto_resolve_on_block:' || current_setting('smoke.site_id') || ':scanner_detected:192.0.2.73'
    AND status='resolved' AND alert_count=1) THEN RAISE EXCEPTION 'auto-block aggregate failed'; END IF;
END $$;
ROLLBACK;
\echo 'Full-schema smoke PASS (all writes rolled back)'
