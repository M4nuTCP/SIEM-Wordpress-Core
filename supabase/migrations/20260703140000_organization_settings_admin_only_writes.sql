-- Escritura de organization_settings solo para administradores de la org.
--
-- Las políticas de INSERT/UPDATE/DELETE exigen pertenencia a la organización y
-- además el rol admin, igual que siem_credentials. La política de SELECT ("Users can
-- view own org settings") no cambia: la lectura sigue disponible para todos los
-- miembros de la organización.
--
-- Las edge functions escriben estos settings con service-role (ignora RLS), así
-- que no se ven afectadas.

DROP POLICY IF EXISTS "Admins can manage org settings" ON "public"."organization_settings";
DROP POLICY IF EXISTS "Admins can update org settings" ON "public"."organization_settings";
DROP POLICY IF EXISTS "Admins can delete org settings" ON "public"."organization_settings";

CREATE POLICY "Admins can manage org settings" ON "public"."organization_settings"
  FOR INSERT TO "authenticated"
  WITH CHECK (
    "public"."is_admin"((SELECT "auth"."uid"() AS "uid"))
    AND ("organization_id" = "public"."current_user_org_id"())
  );

CREATE POLICY "Admins can update org settings" ON "public"."organization_settings"
  FOR UPDATE TO "authenticated"
  USING (
    "public"."is_admin"((SELECT "auth"."uid"() AS "uid"))
    AND ("organization_id" = "public"."current_user_org_id"())
  )
  WITH CHECK (
    "public"."is_admin"((SELECT "auth"."uid"() AS "uid"))
    AND ("organization_id" = "public"."current_user_org_id"())
  );

CREATE POLICY "Admins can delete org settings" ON "public"."organization_settings"
  FOR DELETE TO "authenticated"
  USING (
    "public"."is_admin"((SELECT "auth"."uid"() AS "uid"))
    AND ("organization_id" = "public"."current_user_org_id"())
  );
