-- Tokens de conexión asistida ("Conectar automáticamente") panel → plugin WP.
--
-- El panel emite un token opaco de un solo uso y TTL corto que viaja en la URL
-- de wp-admin del cliente; el plugin lo canjea contra pair-plugin para
-- emparejarse sin copiar Site ID + Pair Code a mano. Aquí vive SOLO el hash
-- (hash-at-rest) más la auditoría de quién/cuándo/para qué sitio/desde qué IP.
-- Escritura: solo service_role (edge functions issue-linking-token y
-- pair-plugin). Lectura: miembros de la organización del sitio (o el emisor).
--
-- Migración puramente aditiva: nueva tabla + RLS. No toca datos existentes.

CREATE TABLE IF NOT EXISTS "public"."linking_tokens" (
    "id"                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "site_id"           uuid NOT NULL REFERENCES "public"."sites"("id") ON DELETE CASCADE,
    "organization_id"   uuid REFERENCES "public"."organizations"("id") ON DELETE SET NULL,
    "issued_by"         uuid REFERENCES "auth"."users"("id") ON DELETE SET NULL,
    "token_hash"        text NOT NULL UNIQUE,
    "status"            text NOT NULL DEFAULT 'issued'
                          CHECK ("status" = ANY (ARRAY['issued','redeemed','expired','revoked'])),
    "issued_at"         timestamptz NOT NULL DEFAULT now(),
    "expires_at"        timestamptz NOT NULL,
    "redeemed_at"       timestamptz,
    "issue_ip"          inet,
    "redeem_ip"         inet,
    "issue_user_agent"  text,
    "redeem_user_agent" text,
    "metadata"          jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS "idx_linking_tokens_site" ON "public"."linking_tokens" ("site_id");
CREATE INDEX IF NOT EXISTS "idx_linking_tokens_org" ON "public"."linking_tokens" ("organization_id");
-- Sostiene el rate-limit por emisor en ventana temporal de issue-linking-token.
CREATE INDEX IF NOT EXISTS "idx_linking_tokens_issued_by_at" ON "public"."linking_tokens" ("issued_by", "issued_at");

ALTER TABLE "public"."linking_tokens" ENABLE ROW LEVEL SECURITY;

-- Solo lectura para miembros de la organización dueña del sitio (o el emisor).
-- Sin políticas de INSERT/UPDATE/DELETE: la escritura queda restringida a
-- service_role (las edge functions), que hace bypass de RLS.
CREATE POLICY "Org members can view linking tokens"
  ON "public"."linking_tokens"
  FOR SELECT
  TO "authenticated"
  USING (
    ("organization_id" IS NOT NULL AND "organization_id" = "public"."current_user_org_id"())
    OR "issued_by" = "auth"."uid"()
  );
