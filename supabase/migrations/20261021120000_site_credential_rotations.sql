-- =============================================================================
-- Rotación silenciosa de credenciales de los sitios (plugin >= 1.4.6).
--
-- El heartbeat renueva el mismo token y el re-emparejamiento entrega el mismo
-- api_key, así que esas credenciales solo cambian con una rotación. Esta tabla
-- guarda la rotación en curso de cada sitio; la Edge Function
-- rotate-site-credentials la entrega al plugin (firmada con Ed25519) y la cierra
-- con commit_site_credential_rotation.
--
-- Regla de seguridad: el token nuevo SOLO se borra si el plugin dijo
-- explícitamente que no la aplicó (fail_site_credential_rotation). Un fallo de
-- red deja la rotación pendiente; si el plugin sí la aplicó, su siguiente
-- heartbeat (con el token nuevo) la confirma. Así un sitio nunca queda sin
-- credenciales válidas.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.site_credential_rotations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id            uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  -- Credenciales nuevas: solo mientras la rotación está pendiente (se vacían al
  -- confirmar o cancelar; después viven únicamente en sites / site_tokens).
  new_token          text,
  new_signing_secret text,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'committed', 'failed')),
  attempts           integer NOT NULL DEFAULT 0,
  last_error         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_attempt_at    timestamptz,
  committed_at       timestamptz,
  commit_source      text
);

CREATE UNIQUE INDEX IF NOT EXISTS site_credential_rotations_one_pending
  ON public.site_credential_rotations (site_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS site_credential_rotations_site_status
  ON public.site_credential_rotations (site_id, status);

ALTER TABLE public.site_credential_rotations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.site_credential_rotations FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.site_credential_rotations TO service_role;

-- ---------------------------------------------------------------------------
-- Confirmar: el plugin ya usa las credenciales nuevas. Atómico e idempotente.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.commit_site_credential_rotation(p_rotation_id uuid, p_source text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.site_credential_rotations%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.site_credential_rotations WHERE id = p_rotation_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF r.status = 'committed' THEN
    RETURN true;
  END IF;
  IF r.status <> 'pending' OR r.new_token IS NULL OR r.new_signing_secret IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.sites SET api_key = r.new_signing_secret WHERE id = r.site_id;

  INSERT INTO public.site_tokens (site_id, token_hash, expires_at)
  SELECT r.site_id, r.new_token, now() + interval '365 days'
  WHERE NOT EXISTS (
    SELECT 1 FROM public.site_tokens WHERE site_id = r.site_id AND token_hash = r.new_token
  );

  -- Las credenciales anteriores dejan de valer.
  DELETE FROM public.site_tokens WHERE site_id = r.site_id AND token_hash <> r.new_token;

  UPDATE public.site_credential_rotations
     SET status = 'committed', committed_at = now(), commit_source = left(coalesce(p_source, ''), 40),
         new_token = NULL, new_signing_secret = NULL
   WHERE id = p_rotation_id;
  RETURN true;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Cancelar: SOLO cuando el plugin respondió que no aplicó la rotación.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fail_site_credential_rotation(p_rotation_id uuid, p_error text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.site_credential_rotations%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.site_credential_rotations WHERE id = p_rotation_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'pending' THEN
    RETURN false;
  END IF;

  IF r.new_token IS NOT NULL THEN
    DELETE FROM public.site_tokens WHERE site_id = r.site_id AND token_hash = r.new_token;
  END IF;

  UPDATE public.site_credential_rotations
     SET status = 'failed', last_error = left(coalesce(p_error, ''), 500),
         new_token = NULL, new_signing_secret = NULL
   WHERE id = p_rotation_id;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.commit_site_credential_rotation(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_site_credential_rotation(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_site_credential_rotation(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_site_credential_rotation(uuid, text) TO service_role;
