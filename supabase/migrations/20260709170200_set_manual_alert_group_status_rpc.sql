-- Cambiar el estado de un grupo de alertas con cascada a sus alertas miembro.
--
-- El cambio se hace en una RPC y no con un UPDATE directo sobre
-- manual_alert_groups porque la lista principal excluye las alertas agrupadas: un
-- grupo "resuelto" no debe esconder alertas miembro abiertas.
--
-- Semántica:
--   resolved     -> resuelve las miembro open/acknowledged (resolution_type='group_cascade')
--   acknowledged -> marca las miembro open como acknowledged
--   open         -> reabre SOLO las miembro resueltas por la cascada
--
-- SECURITY DEFINER deliberado: la RLS de UPDATE de manual_alert_groups es solo
-- del dueño, pero la visibilidad (SELECT) y la RLS de UPDATE de alerts ya son
-- org-wide. Sin esto, un miembro de la organización vería el grupo pero el
-- botón de resolver no haría nada (0 filas). La autorización se comprueba
-- explícitamente replicando la policy manual_alert_groups_select.
CREATE OR REPLACE FUNCTION public.set_manual_alert_group_status(
  p_group_id uuid,
  p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_group public.manual_alert_groups%ROWTYPE;
  v_now timestamptz := now();
  v_alerts_updated integer := 0;
BEGIN
  IF p_status NOT IN ('open', 'acknowledged', 'resolved') THEN
    RAISE EXCEPTION 'invalid status: %', p_status;
  END IF;

  SELECT * INTO v_group FROM public.manual_alert_groups WHERE id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'group not found';
  END IF;

  IF NOT (
    v_group.user_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.profiles p1, public.profiles p2
      WHERE p1.user_id = auth.uid()
        AND p2.user_id = v_group.user_id
        AND p1.organization_id IS NOT NULL
        AND p1.organization_id = p2.organization_id
    )
  ) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  UPDATE public.manual_alert_groups
  SET status = p_status,
      acknowledged_at = CASE
        WHEN p_status = 'acknowledged' THEN v_now
        WHEN p_status = 'open' THEN NULL
        ELSE acknowledged_at
      END,
      resolved_at = CASE
        WHEN p_status = 'resolved' THEN v_now
        WHEN p_status = 'open' THEN NULL
        ELSE resolved_at
      END,
      updated_at = v_now
  WHERE id = p_group_id;

  IF p_status = 'resolved' THEN
    UPDATE public.alerts a
    SET status = 'resolved',
        resolved_at = v_now,
        resolved_by = auth.uid(),
        resolution_type = 'group_cascade'
    WHERE a.status IN ('open', 'acknowledged')
      AND a.event_uuid IN (
        SELECT m.alert_id FROM public.manual_alert_group_members m
        WHERE m.group_id = p_group_id
      );
    GET DIAGNOSTICS v_alerts_updated = ROW_COUNT;
  ELSIF p_status = 'acknowledged' THEN
    UPDATE public.alerts a
    SET status = 'acknowledged',
        acknowledged_at = v_now
    WHERE a.status = 'open'
      AND a.event_uuid IN (
        SELECT m.alert_id FROM public.manual_alert_group_members m
        WHERE m.group_id = p_group_id
      );
    GET DIAGNOSTICS v_alerts_updated = ROW_COUNT;
  ELSE
    -- Reapertura: solo deshace lo que hizo la cascada, no resoluciones
    -- manuales o automáticas previas a agrupar.
    UPDATE public.alerts a
    SET status = 'open',
        resolved_at = NULL,
        resolved_by = NULL,
        resolution_type = NULL
    WHERE a.status = 'resolved'
      AND a.resolution_type = 'group_cascade'
      AND a.event_uuid IN (
        SELECT m.alert_id FROM public.manual_alert_group_members m
        WHERE m.group_id = p_group_id
      );
    GET DIAGNOSTICS v_alerts_updated = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'group_id', p_group_id,
    'status', p_status,
    'alerts_updated', v_alerts_updated
  );
END;
$$;
