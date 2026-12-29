-- Cambio de rol de un MIEMBRO por parte de un admin, atómico y con autorización server-side.
-- El frontend hacía un UPDATE directo a user_roles (no atómico); set_user_role es solo
-- service_role. Esta RPC es callable por authenticated pero valida admin + misma org con
-- auth.uid() (no confía en parámetros de identidad) antes de delegar en set_user_role.
CREATE OR REPLACE FUNCTION public.set_member_role(p_target_user_id uuid, p_role app_role)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unauthenticated');
  END IF;
  IF v_caller = p_target_user_id THEN
    RETURN jsonb_build_object('ok', false, 'code', 'self');
  END IF;
  IF p_role NOT IN ('admin', 'siem_manager') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_role');
  END IF;
  IF NOT (public.is_admin(v_caller) AND public.user_in_current_org(p_target_user_id)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  PERFORM public.set_user_role(p_target_user_id, p_role);
  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.set_member_role(uuid, app_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_member_role(uuid, app_role) TO authenticated;
