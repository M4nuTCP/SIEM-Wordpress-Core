\set ON_ERROR_STOP on
-- Read-only preview by default. Apply deliberately with psql -v apply=true.
-- Run as the migration owner, only against an explicitly approved database.
BEGIN;
CREATE TEMP TABLE alert_group_candidates ON COMMIT DROP AS
SELECT g.id, g.status AS previous_status, g.alert_count AS previous_count,
       s.aggregate_status, s.member_count
FROM public.manual_alert_groups g
CROSS JOIN LATERAL public.alert_group_member_state(g.id) s
WHERE g.auto_group_kind IN ('similar_alerts', 'auto_resolve_on_block')
  AND (g.status IS DISTINCT FROM s.aggregate_status OR g.alert_count IS DISTINCT FROM s.member_count)
ORDER BY g.id LIMIT 1000;

TABLE alert_group_candidates;
\if :{?apply}
  \if :apply
    SELECT public.reconcile_alert_groups(array_agg(id)) FROM alert_group_candidates;
    SELECT g.id, c.previous_status, g.status AS effective_status, g.alert_count
    FROM alert_group_candidates c JOIN public.manual_alert_groups g USING (id) ORDER BY g.id;
    COMMIT;
  \else
    ROLLBACK;
  \endif
\else
  ROLLBACK;
\endif
