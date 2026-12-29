-- Réplica mínima del esquema de SIEM WordPress para ejecutar los tests de
-- redeem_pairing en un PostgreSQL LOCAL y desechable (Docker).
--
-- Sólo se crean los objetos que necesitan las migraciones bajo prueba
-- (linking_tokens, get_domain_quota, redeem_pairing y su trigger). Las
-- migraciones REALES se cargan encima sin modificar, así que lo que se prueba es
-- el SQL que se despliega, no una copia.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions;
CREATE SCHEMA IF NOT EXISTS auth;

-- Roles de Supabase que las migraciones referencian en GRANT/REVOKE/POLICY.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END
$$;

CREATE TABLE auth.users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid()
);

-- Contexto de RLS igual que en Supabase: PostgREST vuelca los claims del JWT en
-- GUCs de sesión y auth.uid() los lee. Replicarlo permite ejecutar un UPDATE
-- REALMENTE como el rol `authenticated` de un usuario concreto.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

-- La policy real de sites la invoca; en el fixture nadie es SIEM manager.
CREATE OR REPLACE FUNCTION public.can_manage_siem(_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT false $$;

CREATE TABLE public.organizations (
    id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text
);

CREATE TABLE public.profiles (
    user_id         uuid PRIMARY KEY,
    organization_id uuid REFERENCES public.organizations(id)
);

CREATE OR REPLACE FUNCTION public.current_user_org_id() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT organization_id FROM public.profiles WHERE user_id = auth.uid()
$$;

CREATE TABLE public.membership_tiers (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tier_name text NOT NULL
);

CREATE TABLE public.user_subscriptions (
    user_id            uuid PRIMARY KEY,
    max_domains        integer,
    membership_tier_id uuid REFERENCES public.membership_tiers(id)
);

CREATE TABLE public.user_roles (
    user_id uuid NOT NULL,
    role    text NOT NULL,
    PRIMARY KEY (user_id, role)
);

CREATE TABLE public.sites (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL,
    name            text,
    domain          text,
    api_key         text NOT NULL,
    status          text NOT NULL DEFAULT 'pending',
    plugin_version  text,
    last_heartbeat  timestamptz,
    tags            text[],
    unpaired_at     timestamptz,
    unpair_reason   text,
    inactive_reason text,
    avatar_url      text,
    is_demo         boolean DEFAULT false,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Solicitudes de unión + primitivas que usa approve_join_request. Se replican
-- para poder ejercitar el camino REAL de aprobación: es uno de los escritores de
-- profiles.organization_id.
CREATE TABLE public.join_requests (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL,
    organization_id uuid NOT NULL REFERENCES public.organizations(id),
    status          text NOT NULL DEFAULT 'pending',
    reviewed_at     timestamptz,
    reviewed_by     uuid,
    created_at      timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'app_role') THEN
        CREATE TYPE public.app_role AS ENUM ('admin', 'siem_manager', 'user');
    END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.is_admin(_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = 'admin')
$$;

CREATE OR REPLACE FUNCTION public.set_user_role(_user_id uuid, _role public.app_role) RETURNS void
LANGUAGE sql AS $$
    INSERT INTO public.user_roles(user_id, role) VALUES (_user_id, _role::text)
    ON CONFLICT (user_id, role) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user::text)
$$;

CREATE TABLE public.site_tokens (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id    uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
    token_hash text NOT NULL,
    expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.heartbeats (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id           uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
    status            text,
    plugin_version    text,
    wordpress_version text,
    php_version       text,
    created_at        timestamptz NOT NULL DEFAULT now()
);

-- ─────────────── superficie REAL de escritura sobre sites ───────────────
-- Igual que en el esquema inicial, para que "escritor directo permitido por RLS"
-- y "escritor service_role" sean caminos auténticos y no una licencia del test:
--   * GRANT ALL ON TABLE sites TO anon/authenticated/service_role
--   * policy FOR UPDATE con USING y SIN WITH CHECK
--   * service_role salta RLS, como en Supabase.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.sites TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.profiles, public.user_subscriptions TO service_role;
GRANT SELECT ON TABLE public.profiles, public.user_subscriptions TO authenticated;
ALTER ROLE service_role BYPASSRLS;

ALTER TABLE public.sites ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users and SIEM managers can view sites in their org" ON public.sites
    FOR SELECT USING (
        (SELECT auth.uid()) = user_id
        OR (public.can_manage_siem((SELECT auth.uid())) AND EXISTS (
            SELECT 1 FROM public.profiles p1, public.profiles p2
            WHERE p1.user_id = (SELECT auth.uid())
              AND p2.user_id = sites.user_id
              AND p1.organization_id = p2.organization_id
              AND p1.organization_id IS NOT NULL))
    );

CREATE POLICY "Users and SIEM managers can update sites in their org" ON public.sites
    FOR UPDATE USING (
        (SELECT auth.uid()) = user_id
        OR (public.can_manage_siem((SELECT auth.uid())) AND EXISTS (
            SELECT 1 FROM public.profiles p1, public.profiles p2
            WHERE p1.user_id = (SELECT auth.uid())
              AND p2.user_id = sites.user_id
              AND p1.organization_id = p2.organization_id
              AND p1.organization_id IS NOT NULL))
    );
