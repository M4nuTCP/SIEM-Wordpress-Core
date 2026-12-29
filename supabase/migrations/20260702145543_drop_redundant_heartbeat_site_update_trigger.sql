-- La edge function heartbeat ya actualiza sites (last_heartbeat, plugin_version, status
-- e inactive_reason) y aborta la petición si ese UPDATE falla. Este trigger FOR EACH ROW
-- repetía el mismo UPDATE sobre la misma fila en cada heartbeat, así que es redundante.
DROP TRIGGER IF EXISTS trigger_update_site_last_heartbeat ON public.heartbeats;
DROP FUNCTION IF EXISTS public.update_site_last_heartbeat_from_heartbeat();;
