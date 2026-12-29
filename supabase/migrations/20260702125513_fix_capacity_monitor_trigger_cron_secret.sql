CREATE OR REPLACE FUNCTION public.invoke_capacity_monitor_if_critical()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_last_invoke timestamptz;
BEGIN
  -- Antimartillo: si invocamos hace <15 min, no repetimos. Cualquier INSERT
  -- adicional en este intervalo se ignora.
  SELECT updated_at INTO v_last_invoke FROM public.capacity_alert_state WHERE id = true;
  IF v_last_invoke IS NOT NULL AND v_last_invoke > now() - interval '15 minutes' THEN
    RETURN NULL;
  END IF;

  PERFORM public.siemwp_invoke_function('capacity-alert-monitor', '{}'::jsonb, true);

  RETURN NULL;
END;
$function$;;
