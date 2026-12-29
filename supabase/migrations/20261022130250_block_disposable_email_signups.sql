-- Bloqueo de registros con email desechable / temporal.
--
-- El aviso del formulario de registro sólo actúa en el navegador, así que la
-- decisión se toma en el servidor:
--
--   blocked_email_domains            fuente única (semilla en la migración
--                                    siguiente + altas manuales)
--   email_domain_is_blocked(email)   la consulta el formulario (anon) y el hook
--   hook_block_disposable_email_signup
--                                    hook "Before User Created" de Supabase Auth.
--                                    Hay que ACTIVARLO en Authentication > Hooks
--                                    (Postgres, public.hook_block_disposable_email_signup);
--                                    la migración sólo crea la función.
--
-- Cada entrada bloquea también sus subdominios (mail.disposable.example), salvo las
-- marcadas match_subdomains = false: dominios que son sufijo público privado
-- (it.com, f5.si...) donde terceros legítimos tienen su propio subdominio.

CREATE TABLE IF NOT EXISTS public.blocked_email_domains (
  domain text PRIMARY KEY
    CHECK (domain = lower(domain) AND domain ~ '^[a-z0-9_-]+(\.[a-z0-9_-]+)+$'),
  match_subdomains boolean NOT NULL DEFAULT true,
  source text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Sin policies: sólo service_role y las funciones SECURITY DEFINER de abajo.
ALTER TABLE public.blocked_email_domains ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.blocked_email_domains FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.email_domain_is_blocked(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- Dominio = lo que va tras la ÚLTIMA arroba, normalizado. Se comprueba el
  -- dominio y cada padre salvo el TLD: mail.disposable.example -> mail.disposable.example, disposable.example.
  WITH labels AS (
    SELECT string_to_array(
      rtrim(lower(btrim(substring(p_email FROM '@([^@]*)$'))), '.'),
      '.'
    ) AS l
  ),
  candidates AS (
    SELECT array_to_string(l[i:array_length(l, 1)], '.') AS candidate, i
    FROM labels, generate_series(1, greatest(coalesce(array_length(l, 1), 0) - 1, 0)) AS i
  )
  SELECT EXISTS (
    SELECT 1
    FROM candidates c
    JOIN public.blocked_email_domains b ON b.domain = c.candidate
    WHERE c.i = 1 OR b.match_subdomains
  );
$$;

-- El formulario la llama antes de enviar. Sólo devuelve true/false sobre un
-- dominio; las listas de origen son públicas, no hay nada que filtrar.
REVOKE EXECUTE ON FUNCTION public.email_domain_is_blocked(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.email_domain_is_blocked(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.hook_block_disposable_email_signup(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.email_domain_is_blocked(event->'user'->>'email') THEN
    -- El front reconoce este mensaje exacto para mostrar el aviso traducido.
    RETURN jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', 'disposable_email_not_allowed'
      )
    );
  END IF;
  RETURN '{}'::jsonb;
EXCEPTION WHEN OTHERS THEN
  -- Un fallo aquí no puede tumbar todos los registros: se deja pasar y queda
  -- en postgres_logs.
  RAISE WARNING 'hook_block_disposable_email_signup failed: %', SQLERRM;
  RETURN '{}'::jsonb;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.hook_block_disposable_email_signup(jsonb) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.hook_block_disposable_email_signup(jsonb) TO supabase_auth_admin;
