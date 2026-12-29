-- get_smtp_account_options: añade has_password para que el frontend pueda saber
-- si una cuenta tiene credencial guardada SIN leer la columna password.
-- Pasa a SECURITY DEFINER con filtro explícito de org porque, tras la migración
-- de privilegios de columna (20260703100500), el rol authenticated ya no puede
-- leer smtp_accounts.password y una función invoker fallaría al evaluarla.
DROP FUNCTION IF EXISTS public.get_smtp_account_options();

CREATE FUNCTION public.get_smtp_account_options()
RETURNS TABLE(
  id uuid,
  organization_id uuid,
  label text,
  host text,
  port integer,
  encryption text,
  username text,
  from_email text,
  from_name text,
  last_test_at timestamp with time zone,
  last_test_success boolean,
  created_at timestamp with time zone,
  updated_at timestamp with time zone,
  has_password boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT
    sa.id,
    sa.organization_id,
    sa.label,
    sa.host,
    sa.port,
    sa.encryption,
    sa.username,
    sa.from_email,
    sa.from_name,
    sa.last_test_at,
    sa.last_test_success,
    sa.created_at,
    sa.updated_at,
    (sa.password IS NOT NULL AND sa.password <> '') AS has_password
  FROM public.smtp_accounts sa
  WHERE sa.organization_id = public.current_user_org_id()
  ORDER BY sa.created_at DESC;
$function$;

REVOKE ALL ON FUNCTION public.get_smtp_account_options() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_smtp_account_options() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_smtp_account_options() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_smtp_account_options() TO service_role;
