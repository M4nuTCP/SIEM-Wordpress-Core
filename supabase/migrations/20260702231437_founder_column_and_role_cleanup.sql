-- Fundador explícito por organización (inferirlo por created_at ASC entre los
-- miembros actuales es frágil ante empates y borrados).
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS founder_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- Backfill: el admin con el perfil más antiguo de cada org; si no hay admin,
-- el miembro más antiguo (misma aproximación que usaba el código).
UPDATE public.organizations o
SET founder_user_id = pick.user_id
FROM (
  SELECT DISTINCT ON (p.organization_id) p.organization_id, p.user_id
  FROM public.profiles p
  LEFT JOIN public.user_roles r ON r.user_id = p.user_id AND r.role = 'admin'
  WHERE p.organization_id IS NOT NULL
  ORDER BY p.organization_id, (r.user_id IS NULL), p.created_at ASC
) pick
WHERE o.id = pick.organization_id AND o.founder_user_id IS NULL;

-- Al crear una organización nueva, el fundador se fija en create-organization
-- (edge function). Guard adicional: si queda NULL, current behaviour (fallback
-- por created_at en el código) sigue funcionando.

-- El trigger de alta asigna siem_manager directamente (el rol 'user' está en
-- desuso y las funciones RLS no lo reconocen). NO se lee organization_id/role de
-- raw_user_meta_data a propósito: esa metadata la controla el cliente. Los
-- flujos server-side (create-team-member) asignan org y rol
-- explícitamente con service role tras crear el usuario.
CREATE OR REPLACE FUNCTION public.create_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (user_id, email, full_name)
    VALUES (NEW.id, NEW.email, COALESCE(NEW.raw_user_meta_data->>'full_name', ''));

    -- Primer usuario de una BD limpia (previews/local) => admin
    IF (SELECT COUNT(*) FROM auth.users) = 1 THEN
        INSERT INTO public.user_roles (user_id, role)
        VALUES (NEW.id, 'admin')
        ON CONFLICT (user_id, role) DO NOTHING;
    ELSE
        INSERT INTO public.user_roles (user_id, role)
        VALUES (NEW.id, 'siem_manager')
        ON CONFLICT (user_id, role) DO NOTHING;
    END IF;

    RETURN NEW;
END;
$$;

-- Migrar los roles 'user' existentes a siem_manager
UPDATE public.user_roles SET role = 'siem_manager' WHERE role = 'user'
  AND NOT EXISTS (SELECT 1 FROM public.user_roles r2 WHERE r2.user_id = user_roles.user_id AND r2.role = 'siem_manager');
DELETE FROM public.user_roles WHERE role = 'user';
