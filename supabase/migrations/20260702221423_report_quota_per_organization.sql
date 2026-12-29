
-- Cuota de informes manuales POR ORGANIZACIÓN: todos los miembros comparten el mismo
-- límite. Se centraliza en las funciones que ya usaban los triggers de report_history,
-- así que retención + contador (current_reports_count) quedan coherentes org-wide.

-- Conjunto de usuarios que comparten cuota: la org del usuario, o él solo.
CREATE OR REPLACE FUNCTION public.report_quota_user_ids(_user_id uuid)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT p.user_id
  FROM public.profiles p
  WHERE p.organization_id IS NOT NULL
    AND p.organization_id = (SELECT organization_id FROM public.profiles WHERE user_id = _user_id)
  UNION
  SELECT _user_id
  WHERE (SELECT organization_id FROM public.profiles WHERE user_id = _user_id) IS NULL;
$$;

-- Límite de informes de la org: el max_reports del admin de la org (el mayor si
-- hay varios), o el del propio usuario si no tiene org, o 3 por defecto.
CREATE OR REPLACE FUNCTION public.report_quota_limit(_user_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT COALESCE(
    (SELECT mt.max_reports
     FROM public.profiles me
     JOIN public.profiles adm ON adm.organization_id = me.organization_id
     JOIN public.user_roles ur ON ur.user_id = adm.user_id AND ur.role = 'admin'
     JOIN public.user_subscriptions us ON us.user_id = adm.user_id
     JOIN public.membership_tiers mt ON mt.id = us.membership_tier_id
     WHERE me.user_id = _user_id AND me.organization_id IS NOT NULL
     ORDER BY mt.max_reports DESC NULLS LAST
     LIMIT 1),
    (SELECT mt.max_reports
     FROM public.user_subscriptions us
     JOIN public.membership_tiers mt ON mt.id = us.membership_tier_id
     WHERE us.user_id = _user_id),
    3
  );
$$;

-- Conteo de manuales por organización.
CREATE OR REPLACE FUNCTION public.manual_report_count(_user_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT COUNT(*)::integer
  FROM public.report_history
  WHERE user_id IN (SELECT public.report_quota_user_ids(_user_id))
    AND generation_type IS DISTINCT FROM 'automated';
$$;

-- Escribe el contador org-wide en la fila de suscripción de todos los miembros,
-- para que el gate y los dashboards de cualquier miembro muestren lo mismo.
CREATE OR REPLACE FUNCTION public.refresh_manual_reports_count(_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  cnt integer := public.manual_report_count(_user_id);
BEGIN
  UPDATE public.user_subscriptions
  SET current_reports_count = cnt, updated_at = NOW()
  WHERE user_id IN (SELECT public.report_quota_user_ids(_user_id));
END;
$$;

-- Retención FIFO por organización (borra los manuales más antiguos de cualquier
-- miembro cuando la org supera su límite de informes).
CREATE OR REPLACE FUNCTION public.cleanup_reports_by_limit(_user_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  max_reports_limit integer;
  cleanup_count integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _user_id AND p.is_demo = true) THEN
    RETURN 0;
  END IF;

  max_reports_limit := public.report_quota_limit(_user_id);

  DELETE FROM public.report_history
  WHERE id IN (
    SELECT id
    FROM public.report_history
    WHERE user_id IN (SELECT public.report_quota_user_ids(_user_id))
      AND generation_type IS DISTINCT FROM 'automated'
    ORDER BY generated_at ASC
    LIMIT GREATEST(0, public.manual_report_count(_user_id) - max_reports_limit)
  );

  GET DIAGNOSTICS cleanup_count = ROW_COUNT;
  PERFORM public.refresh_manual_reports_count(_user_id);
  RETURN cleanup_count;
END;
$$;
;
