-- Mandatory TOTP second factor for the global admin panel (/admin).
-- One row ("global"): the active secret and, while enrolling, a pending one,
-- both encrypted by the admin-auth function with a key derived from
-- ADMIN_PANEL_TOKEN. Only the service role touches this table.
-- To reset the authenticator (lost phone): DELETE FROM public.admin_panel_mfa;
-- the next admin login shows the QR again.
CREATE TABLE IF NOT EXISTS public.admin_panel_mfa (
  id text PRIMARY KEY,
  secret_enc text,
  pending_secret_enc text,
  pending_created_at timestamptz,
  last_counter bigint,
  enrolled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_panel_mfa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_panel_mfa FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_panel_mfa TO service_role;
