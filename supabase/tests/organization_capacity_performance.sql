-- Read-only performance check of public.admin_organization_summaries().
--
-- Target:
-- - Admin panel should fetch one summarized row per organization.
-- - It must not ship every profile/domain/subscription row to the browser.
--
-- Run in a test database with representative data:
--   explain (analyze, buffers)
--   select * from public.admin_organization_summaries();

EXPLAIN (ANALYZE, BUFFERS)
SELECT *
FROM public.admin_organization_summaries();
