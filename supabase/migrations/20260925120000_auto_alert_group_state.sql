-- Automatic groups derive their status from ALL members, in the same transaction.
-- Manual groups retain explicit status/cascade semantics. Empty automatic groups
-- are open; this migration deliberately does not rewrite historical rows.

-- A group owner's insert permission must not grant access to a foreign alert by
-- UUID. The alerts subquery is invoker/RLS-filtered; service_role still bypasses
-- RLS for the trusted ingestion path. The cascade RPC also checks old memberships.
ALTER POLICY "Users can add members to their groups" ON public.manual_alert_group_members
WITH CHECK (
  EXISTS (SELECT 1 FROM public.manual_alert_groups g
          WHERE g.id = group_id AND g.user_id = (SELECT auth.uid()))
  AND EXISTS (SELECT 1 FROM public.alerts a WHERE a.event_uuid = alert_id)
);

CREATE OR REPLACE FUNCTION public.alert_group_member_state(p_group_id uuid)
RETURNS TABLE(member_count integer, aggregate_status text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
  SELECT count(*)::integer,
    CASE WHEN count(*) = 0 OR bool_or(a.status = 'open') THEN 'open'
         WHEN bool_or(a.status = 'acknowledged') THEN 'acknowledged'
         ELSE 'resolved' END
  FROM public.manual_alert_group_members m
  JOIN public.alerts a ON a.event_uuid = m.alert_id
  WHERE m.group_id = p_group_id;
$$;

CREATE OR REPLACE FUNCTION public.guard_auto_alert_group_state()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_state record;
BEGIN
  IF NEW.auto_group_kind IN ('similar_alerts', 'auto_resolve_on_block') THEN
    SELECT * INTO v_state FROM public.alert_group_member_state(NEW.id);
    NEW.status := v_state.aggregate_status;
    NEW.alert_count := v_state.member_count;
    IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN
      -- A retry or a stale writer must not invent a new resolution timestamp.
      NEW.resolved_at := OLD.resolved_at;
      NEW.acknowledged_at := OLD.acknowledged_at;
    ELSE
      NEW.resolved_at := CASE WHEN NEW.status = 'resolved' THEN now() ELSE NULL END;
      NEW.acknowledged_at := CASE
        WHEN NEW.status = 'acknowledged' THEN now()
        WHEN NEW.status = 'resolved' AND TG_OP = 'UPDATE' THEN OLD.acknowledged_at
        ELSE NULL END;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_auto_alert_group_state
BEFORE INSERT OR UPDATE ON public.manual_alert_groups
FOR EACH ROW EXECUTE FUNCTION public.guard_auto_alert_group_state();

CREATE OR REPLACE FUNCTION public.reconcile_alert_groups(p_group_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_group record; v_state record;
BEGIN
  -- One ordered lock set per statement. NO KEY UPDATE is compatible with the
  -- foreign-key KEY SHARE locks held by concurrent member inserts. Each query
  -- after a wait gets a fresh READ COMMITTED snapshot (functions are VOLATILE).
  FOR v_group IN
    SELECT id, status, alert_count, auto_group_kind FROM public.manual_alert_groups
    WHERE id = ANY(p_group_ids) ORDER BY id FOR NO KEY UPDATE
  LOOP
    SELECT * INTO v_state FROM public.alert_group_member_state(v_group.id);
    IF v_group.alert_count IS DISTINCT FROM v_state.member_count
       OR (v_group.auto_group_kind IN ('similar_alerts', 'auto_resolve_on_block')
           AND v_group.status IS DISTINCT FROM v_state.aggregate_status) THEN
      UPDATE public.manual_alert_groups
      SET alert_count = v_state.member_count,
          status = CASE WHEN auto_group_kind IN ('similar_alerts', 'auto_resolve_on_block')
                        THEN v_state.aggregate_status ELSE status END,
          updated_at = now()
      WHERE id = v_group.id;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_alert_groups_after_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_groups uuid[];
BEGIN
  SELECT array_agg(DISTINCT m.group_id) INTO v_groups
  FROM new_alerts n JOIN old_alerts o USING (event_uuid)
  JOIN public.manual_alert_group_members m ON m.alert_id = n.event_uuid
  WHERE n.status IS DISTINCT FROM o.status;
  PERFORM public.reconcile_alert_groups(v_groups);
  RETURN NULL;
END;
$$;

CREATE TRIGGER sync_alert_groups_after_status
AFTER UPDATE ON public.alerts
REFERENCING OLD TABLE AS old_alerts NEW TABLE AS new_alerts
FOR EACH STATEMENT EXECUTE FUNCTION public.sync_alert_groups_after_status();

CREATE OR REPLACE FUNCTION public.sync_alert_groups_after_members()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_groups uuid[]; v_alerts uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT group_id), array_agg(DISTINCT alert_id) INTO v_groups, v_alerts FROM new_members;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT group_id), array_agg(DISTINCT alert_id) INTO v_groups, v_alerts FROM old_members;
  ELSE
    SELECT array_agg(DISTINCT group_id), array_agg(DISTINCT alert_id) INTO v_groups, v_alerts FROM (
      SELECT group_id, alert_id FROM old_members UNION SELECT group_id, alert_id FROM new_members
    ) affected;
  END IF;
  -- FK KEY SHARE alone does not conflict with a status-only UPDATE. Lock the
  -- member alerts first, otherwise an insertion can miss an uncommitted status
  -- change whose alert trigger cannot yet see this new membership (write skew).
  PERFORM 1 FROM public.alerts WHERE event_uuid = ANY(v_alerts)
    ORDER BY event_uuid FOR NO KEY UPDATE;
  PERFORM public.reconcile_alert_groups(v_groups);
  RETURN NULL;
END;
$$;

-- Replace per-row increments with an authoritative count after the whole statement.
DROP TRIGGER IF EXISTS trigger_update_group_count_on_member_insert ON public.manual_alert_group_members;
DROP TRIGGER IF EXISTS trigger_update_group_count_on_member_delete ON public.manual_alert_group_members;
CREATE TRIGGER sync_alert_groups_after_member_insert AFTER INSERT ON public.manual_alert_group_members
REFERENCING NEW TABLE AS new_members FOR EACH STATEMENT
EXECUTE FUNCTION public.sync_alert_groups_after_members();
CREATE TRIGGER sync_alert_groups_after_member_delete AFTER DELETE ON public.manual_alert_group_members
REFERENCING OLD TABLE AS old_members FOR EACH STATEMENT
EXECUTE FUNCTION public.sync_alert_groups_after_members();
CREATE TRIGGER sync_alert_groups_after_member_update AFTER UPDATE ON public.manual_alert_group_members
REFERENCING OLD TABLE AS old_members NEW TABLE AS new_members FOR EACH STATEMENT
EXECUTE FUNCTION public.sync_alert_groups_after_members();

CREATE OR REPLACE FUNCTION public.set_manual_alert_group_status(p_group_id uuid, p_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_group public.manual_alert_groups%ROWTYPE;
  v_uid uuid := auth.uid();
  v_members uuid[];
  v_now timestamptz := now();
  v_updated integer := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('open', 'acknowledged', 'resolved') THEN
    RAISE EXCEPTION 'invalid status' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_group FROM public.manual_alert_groups WHERE id = p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'group not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT coalesce(v_group.user_id = v_uid OR EXISTS (
    SELECT 1 FROM public.profiles p1 JOIN public.profiles p2
      ON p1.organization_id = p2.organization_id
    WHERE p1.user_id = v_uid AND p2.user_id = v_group.user_id
      AND p1.organization_id IS NOT NULL
  ), false) THEN RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501'; END IF;

  SELECT array_agg(alert_id ORDER BY alert_id) INTO v_members
  FROM public.manual_alert_group_members WHERE group_id = p_group_id;
  -- A malformed historical membership must not extend this definer's privileges
  -- to alerts belonging to another tenant (same access rule as alerts_update).
  IF EXISTS (
    SELECT 1 FROM public.alerts a LEFT JOIN public.sites s ON s.id = a.site_id
    WHERE a.event_uuid = ANY(v_members) AND NOT coalesce(s.user_id = v_uid OR EXISTS (
      SELECT 1 FROM public.profiles p1 JOIN public.profiles p2
        ON p1.organization_id = p2.organization_id
      WHERE p1.user_id = s.user_id AND p2.user_id = v_uid
        AND p1.organization_id IS NOT NULL
    ), false)
  ) THEN RAISE EXCEPTION 'not authorized for group members' USING ERRCODE = '42501'; END IF;

  -- Match the direct-write order: alerts first, then every affected group sorted.
  -- The action applies to this snapshot of members; later additions are aggregated.
  PERFORM 1 FROM public.alerts WHERE event_uuid = ANY(v_members)
    ORDER BY event_uuid FOR NO KEY UPDATE;
  PERFORM 1 FROM public.manual_alert_groups g WHERE g.id = p_group_id OR g.id IN (
    SELECT m.group_id FROM public.manual_alert_group_members m WHERE m.alert_id = ANY(v_members)
  ) ORDER BY g.id FOR NO KEY UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.manual_alert_groups WHERE id = p_group_id) THEN
    RAISE EXCEPTION 'group not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_status = 'resolved' THEN
    UPDATE public.alerts a SET status = 'resolved', resolved_at = v_now,
      resolved_by = v_uid, resolution_type = 'group_cascade'
    WHERE a.event_uuid = ANY(v_members) AND a.status IN ('open', 'acknowledged')
      AND EXISTS (SELECT 1 FROM public.manual_alert_group_members m WHERE m.group_id = p_group_id AND m.alert_id = a.event_uuid);
  ELSIF p_status = 'acknowledged' THEN
    UPDATE public.alerts a SET status = 'acknowledged', acknowledged_at = v_now
    WHERE a.event_uuid = ANY(v_members) AND a.status = 'open'
      AND EXISTS (SELECT 1 FROM public.manual_alert_group_members m WHERE m.group_id = p_group_id AND m.alert_id = a.event_uuid);
  ELSE
    UPDATE public.alerts a SET status = 'open', resolved_at = NULL,
      acknowledged_at = NULL, resolved_by = NULL, resolution_type = NULL
    WHERE a.event_uuid = ANY(v_members) AND a.status = 'resolved' AND a.resolution_type = 'group_cascade'
      AND EXISTS (SELECT 1 FROM public.manual_alert_group_members m WHERE m.group_id = p_group_id AND m.alert_id = a.event_uuid);
  END IF;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- Automatic groups are guarded from overriding the aggregate. Manual groups
  -- still accept the explicit request even if no member changed.
  UPDATE public.manual_alert_groups SET status = p_status,
    acknowledged_at = CASE WHEN p_status = 'acknowledged' THEN v_now WHEN p_status = 'open' THEN NULL ELSE acknowledged_at END,
    resolved_at = CASE WHEN p_status = 'resolved' THEN v_now ELSE NULL END,
    updated_at = v_now
  WHERE id = p_group_id RETURNING * INTO v_group;
  RETURN jsonb_build_object('group_id', p_group_id, 'status', v_group.status, 'alerts_updated', v_updated);
END;
$$;

-- Called only by the verified mitigation callback's service client. Resolution,
-- membership and audit form one transaction; any failure rolls back all three.
CREATE OR REPLACE FUNCTION public.resolve_alerts_after_auto_block(
  p_site_id uuid, p_ip text, p_rule_type text, p_threshold text, p_duration text, p_alert_ids uuid[]
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid; v_group uuid; v_key text; v_members uuid[]; v_resolved uuid[];
  v_count integer; v_status text; v_now timestamptz := now();
BEGIN
  IF p_site_id IS NULL OR nullif(p_ip, '') IS NULL OR nullif(p_rule_type, '') IS NULL
     OR coalesce(cardinality(p_alert_ids), 0) > 501 THEN
    RAISE EXCEPTION 'invalid auto-block resolution arguments' USING ERRCODE = '22023';
  END IF;
  SELECT user_id INTO v_user FROM public.sites WHERE id = p_site_id;
  IF v_user IS NULL THEN RAISE EXCEPTION 'site not found' USING ERRCODE = 'P0002'; END IF;
  SELECT array_agg(DISTINCT id ORDER BY id) INTO v_members FROM unnest(p_alert_ids) id WHERE id IS NOT NULL;
  IF coalesce(cardinality(v_members), 0) = 0 THEN
    RETURN jsonb_build_object('group_id', NULL, 'resolved_count', 0);
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_members) id LEFT JOIN public.alerts a ON a.event_uuid = id
             WHERE a.event_uuid IS NULL OR a.site_id IS DISTINCT FROM p_site_id) THEN
    RAISE EXCEPTION 'invalid auto-block members' USING ERRCODE = '22023';
  END IF;
  v_key := 'auto_resolve_on_block:' || p_site_id || ':' || p_rule_type || ':' || p_ip;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_key, 0));
  PERFORM 1 FROM public.alerts WHERE event_uuid = ANY(v_members) ORDER BY event_uuid FOR NO KEY UPDATE;
  SELECT id INTO v_group FROM public.manual_alert_groups WHERE auto_group_key = v_key
    AND site_id = p_site_id AND user_id = v_user AND auto_group_kind = 'auto_resolve_on_block';
  IF v_group IS NULL AND EXISTS (SELECT 1 FROM public.manual_alert_groups WHERE auto_group_key = v_key) THEN
    RAISE EXCEPTION 'invalid auto-block group ownership' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.manual_alert_groups g WHERE g.id = v_group OR g.id IN (
    SELECT m.group_id FROM public.manual_alert_group_members m WHERE m.alert_id = ANY(v_members)
  ) ORDER BY g.id FOR NO KEY UPDATE;

  WITH changed AS (
    UPDATE public.alerts SET status = 'resolved', resolved_at = v_now,
      resolved_by = NULL, resolution_type = 'auto_block',
      resolution_note = CASE WHEN nullif(resolution_note, '') IS NULL
        THEN 'Auto-resolved: IP ' || p_ip || ' blocked automatically (rule: ' || p_rule_type || ')'
        ELSE resolution_note END
    WHERE event_uuid = ANY(v_members) AND site_id = p_site_id AND status IN ('open', 'acknowledged')
    RETURNING event_uuid
  ) SELECT array_agg(event_uuid), count(*)::integer INTO v_resolved, v_count FROM changed;
  IF v_count = 0 THEN
    SELECT status INTO v_status FROM public.manual_alert_groups WHERE id = v_group;
    RETURN jsonb_build_object('group_id', v_group, 'resolved_count', 0, 'status', v_status);
  END IF;
  IF v_group IS NULL THEN
    INSERT INTO public.manual_alert_groups(name, description, site_id, user_id,
      auto_group_key, auto_group_kind, first_seen_at, last_seen_at)
    VALUES ('Auto-Block: ' || p_ip || ' (' || p_rule_type || ')',
      'Alertas resueltas tras el bloqueo automático de la IP ' || p_ip ||
      ' (regla: ' || p_rule_type || '; umbral: ' || coalesce(p_threshold, '') ||
      '; duración: ' || coalesce(p_duration, '') || ').',
      p_site_id, v_user, v_key, 'auto_resolve_on_block', v_now, v_now)
    RETURNING id INTO v_group;
  END IF;
  INSERT INTO public.manual_alert_group_members(group_id, alert_id)
    SELECT v_group, id FROM unnest(v_resolved) id ON CONFLICT (group_id, alert_id) DO NOTHING;
  UPDATE public.manual_alert_groups SET last_seen_at = v_now WHERE id = v_group RETURNING status INTO v_status;
  INSERT INTO public.system_activity_log(activity_type, description, metadata)
  VALUES ('auto_resolve_on_block', v_count || ' alerts auto-resolved after IP ' || p_ip || ' was blocked',
    jsonb_build_object('site_id', p_site_id, 'group_id', v_group, 'alert_type', p_rule_type,
      'ip_address', p_ip, 'alert_count', v_count, 'alert_uuids', v_resolved));
  RETURN jsonb_build_object('group_id', v_group, 'resolved_count', v_count, 'status', v_status);
END;
$$;

-- Supabase's default privileges include anon: revoke explicitly, including PUBLIC.
REVOKE ALL ON FUNCTION public.alert_group_member_state(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_auto_alert_group_state() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.reconcile_alert_groups(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sync_alert_groups_after_status() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sync_alert_groups_after_members() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_manual_alert_group_status(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_manual_alert_group_status(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.resolve_alerts_after_auto_block(uuid, text, text, text, text, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_alerts_after_auto_block(uuid, text, text, text, text, uuid[]) TO service_role;
