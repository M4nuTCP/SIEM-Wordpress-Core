-- Administradores de la PLATAFORMA SIEM WordPress, distintos del rol 'admin' (dueño de
-- una organización): el rol 'admin' solo manda dentro de su propia organización.
CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;

-- Solo el backend (service_role) puede ver o modificar la tabla: nadie puede auto-concederse staff.
DROP POLICY IF EXISTS platform_admins_service_all ON public.platform_admins;
CREATE POLICY platform_admins_service_all ON public.platform_admins
  FOR ALL TO public
  USING  (((( SELECT auth.jwt() AS jwt) ->> 'role'::text) = 'service_role'::text))
  WITH CHECK (((( SELECT auth.jwt() AS jwt) ->> 'role'::text) = 'service_role'::text));

-- Helper para políticas RLS (SECURITY DEFINER: lee la tabla saltándose su propia RLS).
CREATE OR REPLACE FUNCTION public.is_platform_admin(_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _user_id)
$$;

-- RPC sin argumentos para el frontend (el cliente no puede leer platform_admins directamente).
CREATE OR REPLACE FUNCTION public.current_user_is_platform_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT public.is_platform_admin(auth.uid())
$$;

-- Platform admins are added by the instance operator, e.g.:
--   INSERT INTO public.platform_admins (user_id) VALUES ('<auth.users.id>');
