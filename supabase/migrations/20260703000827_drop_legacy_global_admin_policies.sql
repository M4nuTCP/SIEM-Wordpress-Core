-- profiles / user_roles: el acceso de administrador se limita a la propia organización.
-- Se eliminan las políticas sin ámbito de organización y las redundantes; quedan las
-- políticas por organización (profiles_select/update/delete_admin, user_roles_*).

-- profiles
DROP POLICY IF EXISTS "Admins can view all profiles"      ON public.profiles;  -- SELECT is_admin global
DROP POLICY IF EXISTS "Admins can create profiles"        ON public.profiles;  -- INSERT is_admin global
DROP POLICY IF EXISTS "Users can view their own profile"  ON public.profiles;  -- redundante con profiles_select
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles; -- redundante con profiles_update

-- profiles_insert: un admin solo puede crear perfiles en su propia organización.
DROP POLICY IF EXISTS "profiles_insert" ON public.profiles;
CREATE POLICY "profiles_insert" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin(( SELECT auth.uid() AS uid))
    AND organization_id = public.current_user_org_id()
  );

-- user_roles
DROP POLICY IF EXISTS "Admins can manage roles"       ON public.user_roles;  -- ALL is_admin global
DROP POLICY IF EXISTS "Admins can view all roles"     ON public.user_roles;  -- SELECT is_admin global
DROP POLICY IF EXISTS "Users can view their own roles" ON public.user_roles; -- redundante con user_roles_select
