# Alert groups: how the state is calculated

The panel shows related alerts in groups. There are three kinds:

| `auto_group_kind` | Created by | State |
|---|---|---|
| `similar_alerts` | The backend, when several similar alerts arrive | Derived from its members |
| `auto_resolve_on_block` | The backend, when a block resolves the alerts of an address | Derived from its members |
| empty (manual group) | A user | Set by the user |

## Rules for automatic groups

- If any member is open, the group is **open**.
- If none is open and at least one is acknowledged, the group is **in progress** (stored as `acknowledged`).
- If every member is resolved, the group is **resolved**.
- A group with no members stays open.

The rule is applied in PostgreSQL by statement-level triggers, in the same transaction that changes an alert or a membership. It covers single and bulk changes, automatic resolution after a block, heartbeat recovery, alerts shared by several groups, and deletions. A client cannot write a state or a counter that hides an open member.

The dates of a group change only when its state really changes. A retry does not move the resolution date, and reopening clears the closing dates.

## Resolving and reopening a group

Resolving a group resolves its open and in-progress members and marks them with the reason `group_cascade`. Reopening the group only reverts the members with that mark. Alerts that were resolved one by one, in bulk or automatically stay resolved. If nothing can be reopened, the group stays resolved; the function returns the effective state and the panel shows that one.

## Permissions

- `set_manual_alert_group_status` can be executed only by `authenticated`. It requires a session, a group of the caller's organization and access to every member.
- Adding an alert to a group requires that the caller can see that alert through row level security.
- `resolve_alerts_after_auto_block` can be executed only by `service_role`. Resolution, membership and audit are one transaction: they all happen or none does.
- The internal helper functions cannot be executed by any client role.

## Notes for contributors

- Lock order is always alerts first, then groups, with `FOR NO KEY UPDATE`. Keep that order in new code to avoid deadlocks.
- The logic is in `supabase/migrations/20260925120000_auto_alert_group_state.sql`. The migration does not rewrite existing groups.
- To recalculate existing groups, run `scripts/reconcile-auto-alert-groups.sql` with `psql`. By default it lists up to 1,000 groups that would change and rolls back; `-v apply=true` saves the change. It can be repeated safely and does not touch alerts or manual groups.

## Tests

```bash
node --test tests/autoAlertGroups.test.mjs            # no database needed
node --test tests/autoAlertGroups.postgres.test.mjs   # disposable PostgreSQL only
```

The second file replaces the schema of the database it connects to. It is skipped unless `SIEMWP_SQL_TEST=1`, and it accepts only a local server and the database `siemwp_sql_test`. The commands to create one are in [CONTRIBUTING.md](../CONTRIBUTING.md#sql-tests).
