-- Token del canal Core -> plugin: saber cuál usa de verdad cada WordPress.
--
-- Un sitio puede tener varios site_tokens vigentes (emparejamientos repetidos,
-- reintentos). El heartbeat acepta cualquiera, pero el plugin solo guarda UNO y
-- en las llamadas de Core al WordPress (push-mitigation, on-demand-sync,
-- sync-hardening, login delegado…) compara la cabecera x-siemwp-token con ese; con
-- otro token el WordPress responde 401 rest_forbidden. Elegir el más reciente por
-- created_at no garantiza que sea el que el plugin conserva.
--
-- Aditiva: columna nullable + índice. Ningún dato se modifica y ningún token se
-- caduca aquí. El heartbeat la va rellenando y las funciones de push eligen el
-- token visto más recientemente (con created_at como desempate y para los NULL).

ALTER TABLE public.site_tokens
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

COMMENT ON COLUMN public.site_tokens.last_seen_at IS
  'Última vez que el plugin presentó este token a Core (heartbeat o push aceptado). Las llamadas Core -> WordPress usan el token con last_seen_at más reciente.';

CREATE INDEX IF NOT EXISTS idx_site_tokens_site_last_seen
  ON public.site_tokens (site_id, last_seen_at DESC NULLS LAST, created_at DESC);
