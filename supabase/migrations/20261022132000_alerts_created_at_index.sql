-- Disk IO: pages of alerts ordered by created_at (PostgREST, RLS-scoped) need an
-- index; without it the whole table is sorted to temp files on every page.
CREATE INDEX IF NOT EXISTS idx_alerts_created_at ON public.alerts USING btree (created_at);
