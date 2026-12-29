-- Misma visibilidad que la policy anterior ("míos OR misma organización"), pero usando la
-- columna denormalizada: comparación contra InitPlan, sin subqueries por fila.
DROP POLICY IF EXISTS sites_select ON public.sites;
CREATE POLICY sites_select ON public.sites FOR SELECT USING (
  ((SELECT auth.uid()) = user_id)
  OR (organization_id IS NOT NULL
      AND organization_id = (SELECT public.current_user_org_id()))
);;
