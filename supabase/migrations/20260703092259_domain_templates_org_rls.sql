-- Alinea las políticas RLS de domain_templates con report_templates: pasa de
-- UPDATE/DELETE "solo el creador" (auth.uid() = user_id) a "cualquier miembro de
-- la organización" (organization_id = current_user_org_id()).
--
-- Motivo: SELECT/INSERT ya son por organización; con UPDATE/DELETE owner-only los
-- miembros verían plantillas de dominio de sus compañeros sin poder editarlas ni
-- marcarlas por defecto. Así la gestión es coherente con la de reportes.
--
-- Cambio puramente de autorización; no toca datos ni el esquema.

DROP POLICY IF EXISTS "Users can update own templates" ON "public"."domain_templates";
DROP POLICY IF EXISTS "Users can delete own templates" ON "public"."domain_templates";

CREATE POLICY "Users can update their org templates"
  ON "public"."domain_templates"
  FOR UPDATE
  TO "authenticated"
  USING (("organization_id" = "public"."current_user_org_id"()));

CREATE POLICY "Users can delete their org templates"
  ON "public"."domain_templates"
  FOR DELETE
  TO "authenticated"
  USING (("organization_id" = "public"."current_user_org_id"()));
