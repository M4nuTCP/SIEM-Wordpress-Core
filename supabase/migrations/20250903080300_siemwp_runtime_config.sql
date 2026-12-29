-- =============================================================================
-- Runtime configuration for database -> Edge Function calls (pg_net).
--
-- Nothing deployment-specific (project URL, keys, shared secrets) lives in the
-- migrations. Triggers and pg_cron jobs call public.siemwp_invoke_function(),
-- which reads its configuration from Supabase Vault at call time:
--
--   siemwp_functions_url   Base URL of the Edge Functions, no trailing slash.
--                          Hosted:  https://<project-ref>.supabase.co/functions/v1
--                          Local:   http://host.docker.internal:54321/functions/v1
--   siemwp_cron_secret     Same value as the CRON_SECRET Edge Function secret.
--   siemwp_anon_key        (optional) project anon/publishable key, sent as the
--                          Authorization bearer when the function gateway
--                          verifies JWTs.
--
-- Create them once per deployment (never commit the values):
--   SELECT vault.create_secret('https://<ref>.supabase.co/functions/v1', 'siemwp_functions_url');
--   SELECT vault.create_secret('<CRON_SECRET>', 'siemwp_cron_secret');
--   SELECT vault.create_secret('<ANON_KEY>', 'siemwp_anon_key');
--
-- When siemwp_functions_url is missing the call is skipped with a WARNING, so
-- applying the migrations never fails on a fresh database.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.siemwp_vault_secret(_name text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
  v_value text;
BEGIN
  SELECT decrypted_secret INTO v_value
  FROM vault.decrypted_secrets
  WHERE name = _name
  ORDER BY created_at DESC
  LIMIT 1;
  RETURN NULLIF(v_value, '');
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.siemwp_vault_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.siemwp_vault_secret(text) TO service_role;

CREATE OR REPLACE FUNCTION public.siemwp_invoke_function(
  _function text,
  _body jsonb DEFAULT '{}'::jsonb,
  _use_cron_secret boolean DEFAULT false,
  _timeout_ms integer DEFAULT 5000,
  _extra_headers jsonb DEFAULT '{}'::jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_base    text;
  v_anon    text;
  v_cron    text;
  v_headers jsonb := jsonb_build_object('Content-Type', 'application/json');
BEGIN
  v_base := public.siemwp_vault_secret('siemwp_functions_url');
  IF v_base IS NULL THEN
    RAISE WARNING 'siemwp_invoke_function(%): Vault secret siemwp_functions_url is not configured; call skipped', _function;
    RETURN NULL;
  END IF;

  v_anon := public.siemwp_vault_secret('siemwp_anon_key');
  IF v_anon IS NOT NULL THEN
    v_headers := v_headers || jsonb_build_object('Authorization', 'Bearer ' || v_anon, 'apikey', v_anon);
  END IF;

  IF _use_cron_secret THEN
    v_cron := public.siemwp_vault_secret('siemwp_cron_secret');
    IF v_cron IS NULL THEN
      RAISE WARNING 'siemwp_invoke_function(%): Vault secret siemwp_cron_secret is not configured; call skipped', _function;
      RETURN NULL;
    END IF;
    v_headers := v_headers || jsonb_build_object('x-cron-secret', v_cron);
  END IF;

  RETURN net.http_post(
    url := rtrim(v_base, '/') || '/' || _function,
    headers := v_headers || COALESCE(_extra_headers, '{}'::jsonb),
    body := COALESCE(_body, '{}'::jsonb),
    timeout_milliseconds := _timeout_ms
  );
END;
$$;

REVOKE ALL ON FUNCTION public.siemwp_invoke_function(text, jsonb, boolean, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.siemwp_invoke_function(text, jsonb, boolean, integer, jsonb) TO service_role;
