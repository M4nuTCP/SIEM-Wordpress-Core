-- Retirada de la tabla public.alert_groups, parte final.
--
-- 20260711132135 quitó sus referencias de las funciones y de supabase_realtime; la
-- tabla no tiene lectores ni escritores. La agrupación vigente vive en
-- manual_alert_groups + manual_alert_group_members.
--
-- Sin CASCADE a propósito: si existiera algún dependiente inesperado, es
-- preferible que el DROP falle a arrastrarlo en silencio. Índices, policies RLS y
-- grants propios caen con la tabla.

DROP TABLE IF EXISTS public.alert_groups;
