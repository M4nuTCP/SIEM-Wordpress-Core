-- Run against an isolated full schema, using synthetic owner/site UUIDs via psql -v.
-- All fixture writes are rolled back; no existing blocks are changed.
BEGIN;
SELECT set_config('test.cidr_site', :'site_id', true), set_config('test.cidr_owner', :'owner_id', true);
DO $$
DECLARE pair text[]; actual inet; row_id uuid; network_id uuid; host_id uuid;
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ['192.0.2.129/24','192.0.2.0/24'], ['192.0.2.1/0','0.0.0.0/0'], ['192.0.2.1/32','192.0.2.1'],
    ['2001:DB8::ffff/64','2001:db8::/64'], ['2001:db8::1/0','::/0'], ['2001:db8::1/128','2001:db8::1'],
    ['::ffff:192.0.2.129/120','192.0.2.0/24'], ['::ffff:192.0.2.129/96','0.0.0.0/0']
  ] LOOP
    INSERT INTO public.blocked_ips(ip_address, site_id, blocked_by_user_id, block_duration, expires_at)
    VALUES(pair[1]::inet,current_setting('test.cidr_site')::uuid,current_setting('test.cidr_owner')::uuid,'permanent',null)
    RETURNING id, ip_address INTO row_id, actual;
    IF actual <> pair[2]::inet THEN RAISE EXCEPTION 'Canonical mismatch %, %',pair,actual; END IF;
    DELETE FROM public.blocked_ips WHERE id=row_id;
  END LOOP;
  BEGIN
    PERFORM public.canonical_block_target('::ffff:192.0.2.1/95');
    RAISE EXCEPTION 'Accepted ambiguous mapped prefix';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  INSERT INTO public.blocked_ips(ip_address,site_id,blocked_by_user_id,block_duration,expires_at)
  VALUES('192.0.2.128/24',current_setting('test.cidr_site')::uuid,current_setting('test.cidr_owner')::uuid,'1h','2030-01-01T00:00:00Z') RETURNING id INTO network_id;
  INSERT INTO public.blocked_ips(ip_address,site_id,blocked_by_user_id,block_duration,expires_at)
  VALUES('192.0.2.128',current_setting('test.cidr_site')::uuid,current_setting('test.cidr_owner')::uuid,'permanent',null) RETURNING id INTO host_id;
  UPDATE public.blocked_ips SET is_active=false WHERE site_id=current_setting('test.cidr_site')::uuid AND ip_address=public.canonical_block_target('192.0.2.1/24');
  IF NOT EXISTS(SELECT FROM public.blocked_ips WHERE id=host_id AND is_active AND expires_at IS NULL) THEN RAISE EXCEPTION 'Unblock changed contained host'; END IF;
  IF NOT EXISTS(SELECT FROM public.blocked_ips WHERE id=network_id AND NOT is_active AND expires_at='2030-01-01T00:00:00Z') THEN RAISE EXCEPTION 'Unblock expiry/identity mismatch'; END IF;
END;
$$;
ROLLBACK;
\echo 'PASS CIDR canonicalization and exact unblock against full isolated schema'
