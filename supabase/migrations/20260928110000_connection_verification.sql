ALTER TABLE public.sites ADD COLUMN heartbeat_timeout_hours smallint
  CHECK (heartbeat_timeout_hours BETWEEN 8 AND 168);
CREATE TABLE public.site_connection_checks (
  site_id uuid PRIMARY KEY REFERENCES public.sites(id) ON DELETE CASCADE,
  checked_at timestamptz,
  plugin_verified_at timestamptz,
  web_result text NOT NULL DEFAULT 'not_checked' CHECK(web_result IN ('not_checked','responding','http_error','unreachable')),
  http_status integer,
  consecutive_failures integer NOT NULL DEFAULT 0,
  first_failure_at timestamptz,
  notified_kind text,
  lease uuid,
  lease_expires_at timestamptz
);
ALTER TABLE public.site_connection_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_connection_checks FROM anon, authenticated;
GRANT SELECT ON public.site_connection_checks TO authenticated;
GRANT ALL ON public.site_connection_checks TO service_role;
CREATE POLICY connection_check_read ON public.site_connection_checks FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.sites s WHERE s.id=site_id AND s.organization_id=public.current_user_org_id()));

CREATE FUNCTION public.claim_due_connection_checks(p_default_hours integer DEFAULT 26)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s record; claim uuid;
BEGIN
  IF p_default_hours NOT BETWEEN 8 AND 168 THEN RAISE EXCEPTION 'Invalid timeout'; END IF;
  -- Small, leased batches: an overlapping scheduler cannot send duplicate probes.
  FOR s IN
    SELECT st.*,coalesce(st.heartbeat_timeout_hours,
      CASE WHEN jsonb_typeof(os.setting_value->'timeout_hours')='number'
        AND (os.setting_value->>'timeout_hours')::numeric BETWEEN 8 AND 168
        THEN (os.setting_value->>'timeout_hours')::numeric END,p_default_hours) AS effective_timeout
    FROM public.sites st
    LEFT JOIN public.organization_settings os ON os.organization_id=st.organization_id AND os.setting_key='heartbeat_disconnect_alerts'
    LEFT JOIN public.site_connection_checks c ON c.site_id=st.id
    WHERE (st.status='active' OR (st.status='inactive' AND st.inactive_reason='heartbeat_timeout'))
      AND NOT coalesce(st.is_demo,false)
      AND coalesce(st.last_heartbeat,st.created_at) < now() - make_interval(hours=>coalesce(st.heartbeat_timeout_hours,
        CASE WHEN jsonb_typeof(os.setting_value->'timeout_hours')='number' AND (os.setting_value->>'timeout_hours')::numeric BETWEEN 8 AND 168 THEN (os.setting_value->>'timeout_hours')::integer END,p_default_hours))
      AND (c.checked_at IS NULL OR c.checked_at < now()-interval '5 minutes')
      AND (c.lease_expires_at IS NULL OR c.lease_expires_at < now())
    ORDER BY c.checked_at NULLS FIRST,st.id LIMIT 20 FOR UPDATE OF st SKIP LOCKED
  LOOP
    claim:=gen_random_uuid();
    INSERT INTO public.site_connection_checks(site_id,lease,lease_expires_at) VALUES(s.id,claim,now()+interval '3 minutes')
    ON CONFLICT(site_id) DO UPDATE SET lease=excluded.lease,lease_expires_at=excluded.lease_expires_at;
    RETURN NEXT jsonb_build_object('id',s.id,'domain',s.domain,'api_key',s.api_key,'last_heartbeat',s.last_heartbeat,'lease',claim,'timeout_hours',s.effective_timeout);
  END LOOP;
END $$;

CREATE FUNCTION public.finish_connection_check(p_site uuid,p_lease uuid,p_reference timestamptz,p_verified boolean,p_web text,p_http integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.sites; c public.site_connection_checks; failures integer; result jsonb;
BEGIN
  SELECT * INTO s FROM public.sites WHERE id=p_site FOR UPDATE;
  SELECT * INTO c FROM public.site_connection_checks WHERE site_id=p_site FOR UPDATE;
  IF c.lease IS DISTINCT FROM p_lease OR c.lease_expires_at<now() THEN RETURN NULL; END IF;
  -- A new heartbeat, deletion or explicit disconnect wins over an in-flight probe.
  IF s.id IS NULL OR s.last_heartbeat IS DISTINCT FROM p_reference OR NOT (s.status='active' OR(s.status='inactive' AND s.inactive_reason='heartbeat_timeout')) THEN
    UPDATE public.site_connection_checks SET lease=NULL,lease_expires_at=NULL WHERE site_id=p_site;
    RETURN NULL;
  END IF;
  failures:=CASE WHEN p_verified THEN 0 ELSE c.consecutive_failures+1 END;
  UPDATE public.site_connection_checks SET checked_at=now(),lease=NULL,lease_expires_at=NULL,
    plugin_verified_at=CASE WHEN p_verified THEN now() ELSE plugin_verified_at END,
    consecutive_failures=failures,first_failure_at=CASE WHEN p_verified THEN NULL ELSE coalesce(first_failure_at,now()) END,
    notified_kind=CASE WHEN p_verified THEN NULL ELSE notified_kind END,web_result=p_web,http_status=p_http
    WHERE site_id=p_site RETURNING to_jsonb(site_connection_checks.*) INTO result;
  IF p_verified THEN
    -- Do not fabricate a scheduled heartbeat. Re-activate only timeout states.
    IF s.status='inactive' THEN
      BEGIN UPDATE public.sites SET status='active',inactive_reason=NULL WHERE id=p_site;
      EXCEPTION WHEN SQLSTATE 'SQ001' THEN NULL; END;
    END IF;
    UPDATE public.alerts SET status='resolved',resolved_at=now(),resolution_type='heartbeat_recovery',
      resolution_note='Auto-resolved: the plugin answered an authenticated external check.'
      WHERE site_id=p_site AND event_type='heartbeat_lost' AND status IN ('open','acknowledged');
  END IF;
  RETURN result || jsonb_build_object('confirmed_failure',failures>=2 AND c.first_failure_at<=now()-interval '5 minutes');
END $$;
REVOKE ALL ON FUNCTION public.claim_due_connection_checks(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_connection_check(uuid,uuid,timestamptz,boolean,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_connection_checks(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_connection_check(uuid,uuid,timestamptz,boolean,text,integer) TO service_role;

CREATE FUNCTION public.save_connection_alert(p_site uuid,p_checked timestamptz,p_reference timestamptz,p_kind text,p_alert jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s public.sites; c public.site_connection_checks; a public.alerts; should_notify boolean;
BEGIN
  SELECT * INTO s FROM public.sites WHERE id=p_site FOR UPDATE;
  SELECT * INTO c FROM public.site_connection_checks WHERE site_id=p_site FOR UPDATE;
  IF s.id IS NULL OR c.checked_at IS DISTINCT FROM p_checked OR s.last_heartbeat IS DISTINCT FROM p_reference
    OR c.consecutive_failures<2 OR NOT(s.status='active' OR(s.status='inactive' AND s.inactive_reason='heartbeat_timeout')) THEN RETURN NULL; END IF;
  SELECT * INTO a FROM public.alerts WHERE site_id=p_site AND event_type='heartbeat_lost' AND status IN('open','acknowledged') ORDER BY occurred_at DESC LIMIT 1 FOR UPDATE;
  should_notify:=c.notified_kind IS DISTINCT FROM p_kind;
  IF a.event_uuid IS NULL AND NOT should_notify THEN RETURN NULL; END IF;
  IF a.event_uuid IS NULL THEN
    INSERT INTO public.alerts(event_uuid,site_id,domain,event_type,severity,occurred_at,detected_at,last_seen_at,dedup_key,summary,description,status,details,source,remediation)
      VALUES(gen_random_uuid(),p_site,s.domain,'heartbeat_lost',p_alert->>'severity',now(),now(),now(),p_site::text||'_heartbeat_lost',p_alert->>'summary',p_alert->>'description','open',p_alert->'details','{"ip":"System"}',
        '{"summary":"Check the connection of the plugin and the result of the external check","steps":["Check WP-Cron and the cache of the site","Check that the API of the plugin is reachable and that the server allows outgoing connections","If SIEM WordPress cannot open the website either, try it from another connection"]}') RETURNING * INTO a;
  ELSE
    UPDATE public.alerts SET severity=p_alert->>'severity',summary=p_alert->>'summary',description=p_alert->>'description',details=p_alert->'details',last_seen_at=now()
      WHERE event_uuid=a.event_uuid RETURNING * INTO a;
  END IF;
  UPDATE public.site_connection_checks SET notified_kind=p_kind WHERE site_id=p_site;
  RETURN jsonb_build_object('notify',should_notify,'alert',to_jsonb(a));
END $$;
REVOKE ALL ON FUNCTION public.save_connection_alert(uuid,timestamptz,timestamptz,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_connection_alert(uuid,timestamptz,timestamptz,text,jsonb) TO service_role;
