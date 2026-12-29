-- Aprobación de solicitud de unión, transaccional y guardada contra el estado de membresía.
-- Evita que una solicitud OBSOLETA pise la organización actual del usuario, degrade a un
-- fundador y arrastre sus dominios a otra org. Cancela además las demás pendientes del usuario.
CREATE OR REPLACE FUNCTION public.approve_join_request(p_request_id uuid, p_reviewer uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_request      public.join_requests%ROWTYPE;
  v_reviewer_org uuid;
  v_target_org   uuid;
  jwt_role    text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  active_role text := COALESCE(auth.role()::text, '');
BEGIN
  -- Solo el backend (service_role) puede ejecutar el alta efectiva.
  IF jwt_role <> 'service_role' AND active_role <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  -- El reviewer debe ser admin y tener organización.
  SELECT organization_id INTO v_reviewer_org FROM public.profiles WHERE user_id = p_reviewer;
  IF v_reviewer_org IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'reviewer_no_org');
  END IF;
  IF NOT public.is_admin(p_reviewer) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_admin');
  END IF;

  -- Bloquear la solicitud y validarla.
  SELECT * INTO v_request FROM public.join_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;
  IF v_request.organization_id <> v_reviewer_org THEN
    RETURN jsonb_build_object('ok', false, 'code', 'wrong_org');
  END IF;
  IF v_request.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_pending');
  END IF;

  -- Re-validar que el usuario objetivo SIGUE sin organización (evita pisar una membresía nueva).
  SELECT organization_id INTO v_target_org FROM public.profiles WHERE user_id = v_request.user_id FOR UPDATE;
  IF v_target_org IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_member');
  END IF;

  -- Aplicar: organización + rol de miembro.
  UPDATE public.profiles SET organization_id = v_request.organization_id WHERE user_id = v_request.user_id;
  PERFORM public.set_user_role(v_request.user_id, 'siem_manager'::app_role);

  -- Marcar aprobada.
  UPDATE public.join_requests
     SET status='approved', reviewed_at=now(), reviewed_by=p_reviewer
   WHERE id = p_request_id;

  -- Cancelar las demás solicitudes pendientes del usuario (a cualquier org).
  UPDATE public.join_requests
     SET status='cancelled', reviewed_at=now(), reviewed_by=p_reviewer
   WHERE user_id = v_request.user_id AND status='pending' AND id <> p_request_id;

  RETURN jsonb_build_object('ok', true,
                            'organization_id', v_request.organization_id,
                            'user_id', v_request.user_id);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_join_request(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_join_request(uuid, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.approve_join_request(uuid, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.approve_join_request(uuid, uuid) TO service_role;
