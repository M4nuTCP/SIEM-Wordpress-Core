-- Lápidas de desconexión: que borrar un dominio desconecte de verdad el plugin.
--
-- Eliminar un dominio desde el panel (useSites.deleteSite) envía un push
-- 'remote_disconnect' al WordPress y borra site_tokens y sites. El push es
-- best-effort: si el WordPress no es alcanzable (dominio no canónico, WAF, hosting
-- caído, timeout), el plugin seguiría creyéndose conectado y latiendo contra un
-- site que ya no existe.
--
-- Esta tabla guarda la intención FUERA de `sites`, indexada por el token que el
-- plugin seguirá presentando. /heartbeat la consulta antes de rechazar y devuelve
-- 401 'site_deleted', con lo que el plugin se auto-desconecta tras 3 latidos. La
-- desconexión no depende de que Supabase alcance el WordPress: es pull, y el push
-- queda como mera aceleración.

CREATE TABLE IF NOT EXISTS public.site_disconnections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Sin FK a sites: la fila del site se borra y la lápida debe sobrevivirle.
  site_id       uuid,
  -- Clave de búsqueda desde /heartbeat: es lo único que presenta el plugin.
  token_hash    text NOT NULL,
  domain        text,
  reason        text NOT NULL DEFAULT 'site_deleted_from_siem',
  requested_by  uuid,
  requested_at  timestamptz NOT NULL DEFAULT now(),
  -- Lo sella /heartbeat cuando el plugin acusa el 401, o el push cuando el
  -- WordPress confirma. Mientras sea NULL, la desconexión sigue pendiente.
  confirmed_at  timestamptz,
  push_error    text,
  attempts      integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_site_disconnections_token
  ON public.site_disconnections USING btree (token_hash);

CREATE INDEX IF NOT EXISTS idx_site_disconnections_pending
  ON public.site_disconnections USING btree (requested_at)
  WHERE confirmed_at IS NULL;

ALTER TABLE public.site_disconnections ENABLE ROW LEVEL SECURITY;

-- Sólo el backend. El navegador escribe la lápida a través de la edge function
-- `disconnect-site`, nunca directamente: contiene el token del plugin.
DROP POLICY IF EXISTS "site_disconnections_service_role_only" ON public.site_disconnections;
CREATE POLICY "site_disconnections_service_role_only"
  ON public.site_disconnections
  FOR ALL
  USING (((SELECT auth.jwt() ->> 'role') = 'service_role'))
  WITH CHECK (((SELECT auth.jwt() ->> 'role') = 'service_role'));

REVOKE ALL ON TABLE public.site_disconnections FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.site_disconnections TO service_role;

COMMENT ON TABLE public.site_disconnections IS
  'Lápidas de desconexión. Sobreviven al borrado del site para que /heartbeat pueda responder 401 site_deleted al plugin y éste se desconecte solo, sin depender de que el push a WordPress haya llegado.';

-- Retención: una lápida confirmada hace más de 30 días ya no sirve para nada, y
-- una sin confirmar tras 90 días corresponde a un WordPress que no volverá.
CREATE OR REPLACE FUNCTION public.cleanup_site_disconnections()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public, pg_temp'
AS $function$
DECLARE
  deleted_count integer;
BEGIN
  DELETE FROM public.site_disconnections
  WHERE (confirmed_at IS NOT NULL AND confirmed_at < now() - interval '30 days')
     OR (confirmed_at IS NULL AND requested_at < now() - interval '90 days');

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$function$;

ALTER FUNCTION public.cleanup_site_disconnections() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cleanup_site_disconnections() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_site_disconnections() TO service_role;
