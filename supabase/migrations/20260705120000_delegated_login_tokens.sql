-- Tabla de auditoría/estado para el login delegado panel → wp-admin.
--
-- Guarda SOLO el hash del token de un solo uso (el token opaco vive un instante
-- en la URL y nunca se persiste). Modela quién/cuándo/a qué sitio/desde qué IP,
-- que es el requisito SIEM del flujo. Escritura: solo service_role (las edge
-- functions). Lectura: miembros de la organización del sitio.
--
-- Migración puramente aditiva: nueva tabla + RLS. No toca datos existentes.

CREATE TABLE IF NOT EXISTS "public"."delegated_login_tokens" (
    "id"                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "site_id"           uuid NOT NULL REFERENCES "public"."sites"("id") ON DELETE CASCADE,
    "organization_id"   uuid REFERENCES "public"."organizations"("id") ON DELETE SET NULL,
    "issued_by"         uuid REFERENCES "auth"."users"("id") ON DELETE SET NULL,
    "token_hash"        text NOT NULL UNIQUE,
    "status"            text NOT NULL DEFAULT 'issued'
                          CHECK ("status" = ANY (ARRAY['issued','redeemed','expired','revoked','failed_push','replay_detected'])),
    "target_wp_user_id" integer,
    "target_wp_login"   text,
    "issued_at"         timestamptz NOT NULL DEFAULT now(),
    "expires_at"        timestamptz NOT NULL,
    "redeemed_at"       timestamptz,
    "issue_ip"          inet,
    "redeem_ip"         inet,
    "issue_user_agent"  text,
    "redeem_user_agent" text,
    "correlation_id"    text,
    "metadata"          jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS "idx_delegated_login_tokens_site" ON "public"."delegated_login_tokens" ("site_id");
CREATE INDEX IF NOT EXISTS "idx_delegated_login_tokens_org" ON "public"."delegated_login_tokens" ("organization_id");
CREATE INDEX IF NOT EXISTS "idx_delegated_login_tokens_correlation" ON "public"."delegated_login_tokens" ("correlation_id");

ALTER TABLE "public"."delegated_login_tokens" ENABLE ROW LEVEL SECURITY;

-- Solo lectura para miembros de la organización dueña del sitio (o el emisor).
-- Sin políticas de INSERT/UPDATE/DELETE: la escritura queda restringida a
-- service_role (las edge functions), que hace bypass de RLS.
CREATE POLICY "Org members can view delegated login tokens"
  ON "public"."delegated_login_tokens"
  FOR SELECT
  TO "authenticated"
  USING (
    ("organization_id" IS NOT NULL AND "organization_id" = "public"."current_user_org_id"())
    OR "issued_by" = "auth"."uid"()
  );
