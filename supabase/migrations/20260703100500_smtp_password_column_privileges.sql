-- Bloquea la lectura de smtp_accounts.password desde la API para usuarios finales.
-- El rol authenticated conserva INSERT/UPDATE completos (necesita escribir la
-- password al crear/editar cuentas) pero su SELECT pasa a ser por columnas,
-- excluyendo password. service_role no se toca (edge functions siguen leyéndola).
--
-- Un cliente que haga select('*') sobre smtp_accounts recibe un error de permisos:
-- hay que usar get_smtp_account_options o listar las columnas.
REVOKE SELECT ON public.smtp_accounts FROM anon;
REVOKE SELECT ON public.smtp_accounts FROM authenticated;

GRANT SELECT (
  id,
  organization_id,
  label,
  host,
  port,
  encryption,
  username,
  from_email,
  from_name,
  last_test_at,
  last_test_success,
  created_at,
  updated_at
) ON public.smtp_accounts TO authenticated;
