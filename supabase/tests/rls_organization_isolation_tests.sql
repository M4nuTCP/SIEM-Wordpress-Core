-- RLS/authorization checks: isolation between organizations.
--
-- Run only against a local or scratch Supabase database, never against a live one.
--
-- Replace placeholders before running:
--   <USER_A_UUID>            authenticated user in org A
--   <USER_B_UUID>            authenticated user in org B
--   <SIEM_MANAGER_A_UUID>    siem_manager/admin in org A
--   <SITE_A_UUID>            site owned by org A/user A
--   <SITE_B_UUID>            site owned by org B/user B
--   <AUTOMATION_A_UUID>      report_automations row in org A
--   <AUTOMATION_B_UUID>      report_automations row in org B
--   <SCHEDULED_A_UUID>       scheduled_reports row for user/org A
--   <SCHEDULED_B_UUID>       scheduled_reports row for user/org B
--   <REPORT_A_UUID>          report_history row for user/org A
--   <REPORT_B_UUID>          report_history row for user/org B
--
-- The assertions intentionally raise exceptions on unexpected results. That
-- avoids false positives from manual COUNT checks or missing fixture rows.

-- ---------------------------------------------------------------------------
-- Current policies (for review). Repeated at the end of the script.
-- ---------------------------------------------------------------------------

select schemaname, tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'heartbeats',
    'mitigation_logs',
    'wordpress_alerts',
    'report_history',
    'user_subscriptions'
  )
order by tablename, policyname;

select tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'heartbeats',
    'mitigation_logs',
    'wordpress_alerts',
    'report_history',
    'user_subscriptions'
  )
  and (
    coalesce(qual, '') ~* '(^|\W)true(\W|$)'
    or coalesce(with_check, '') ~* '(^|\W)true(\W|$)'
    or coalesce(qual, '') ilike '%OR true%'
    or coalesce(with_check, '') ilike '%OR true%'
  );

select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'heartbeats',
    'mitigation_logs',
    'wordpress_alerts',
    'report_history',
    'user_subscriptions',
    'sites',
    'profiles',
    'report_automations',
    'scheduled_reports'
  )
order by table_name, ordinal_position;

-- ---------------------------------------------------------------------------
-- Fixture preconditions.
-- Run first. If this block fails, create/adjust fixtures before trusting tests.
-- ---------------------------------------------------------------------------

begin;
set local role service_role;

do $$
begin
  if not exists (select 1 from public.sites where id = '<SITE_A_UUID>'::uuid) then
    raise exception 'Missing fixture: SITE_A_UUID';
  end if;
  if not exists (select 1 from public.sites where id = '<SITE_B_UUID>'::uuid) then
    raise exception 'Missing fixture: SITE_B_UUID';
  end if;
  if not exists (select 1 from public.heartbeats where site_id = '<SITE_A_UUID>'::uuid) then
    raise exception 'Missing fixture: heartbeat for SITE_A_UUID';
  end if;
  if not exists (select 1 from public.heartbeats where site_id = '<SITE_B_UUID>'::uuid) then
    raise exception 'Missing fixture: heartbeat for SITE_B_UUID';
  end if;
  if not exists (select 1 from public.wordpress_alerts where site_id = '<SITE_A_UUID>'::uuid) then
    raise exception 'Missing fixture: wordpress_alert for SITE_A_UUID';
  end if;
  if not exists (select 1 from public.wordpress_alerts where site_id = '<SITE_B_UUID>'::uuid) then
    raise exception 'Missing fixture: wordpress_alert for SITE_B_UUID';
  end if;
  if not exists (select 1 from public.mitigation_logs where site_id = '<SITE_A_UUID>'::uuid) then
    raise exception 'Missing fixture: mitigation_log for SITE_A_UUID';
  end if;
  if not exists (select 1 from public.mitigation_logs where site_id = '<SITE_B_UUID>'::uuid) then
    raise exception 'Missing fixture: mitigation_log for SITE_B_UUID';
  end if;
  if not exists (select 1 from public.report_history where id = '<REPORT_A_UUID>'::uuid) then
    raise exception 'Missing fixture: REPORT_A_UUID';
  end if;
  if not exists (select 1 from public.report_history where id = '<REPORT_B_UUID>'::uuid) then
    raise exception 'Missing fixture: REPORT_B_UUID';
  end if;
  if not exists (select 1 from public.user_subscriptions where user_id = '<USER_B_UUID>'::uuid) then
    raise exception 'Missing fixture: subscription for USER_B_UUID';
  end if;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- Helper: each negative insert/update is wrapped so the expected RLS failure is
-- handled as success. Unexpected success raises an exception.
-- ---------------------------------------------------------------------------

-- Anon must not read target tables.
begin;
set local role anon;
do $$
begin
  if (select count(*) from public.heartbeats) <> 0 then
    raise exception 'anon can read heartbeats';
  end if;
  if (select count(*) from public.mitigation_logs) <> 0 then
    raise exception 'anon can read mitigation_logs';
  end if;
  if (select count(*) from public.wordpress_alerts) <> 0 then
    raise exception 'anon can read wordpress_alerts';
  end if;
  if (select count(*) from public.report_history) <> 0 then
    raise exception 'anon can read report_history';
  end if;
  if (select count(*) from public.user_subscriptions) <> 0 then
    raise exception 'anon can read user_subscriptions';
  end if;
end $$;
rollback;

-- User A must not see org/site B resources.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  if exists (select 1 from public.heartbeats where site_id = '<SITE_B_UUID>'::uuid) then
    raise exception 'USER_A can read SITE_B heartbeats';
  end if;
  if exists (select 1 from public.wordpress_alerts where site_id = '<SITE_B_UUID>'::uuid) then
    raise exception 'USER_A can read SITE_B wordpress_alerts';
  end if;
  if exists (select 1 from public.mitigation_logs where site_id = '<SITE_B_UUID>'::uuid) then
    raise exception 'USER_A can read SITE_B mitigation_logs';
  end if;
  if exists (select 1 from public.report_history where id = '<REPORT_B_UUID>'::uuid) then
    raise exception 'USER_A can read REPORT_B';
  end if;
  if exists (select 1 from public.report_history where user_id = '<USER_B_UUID>'::uuid and sites_filter is null) then
    raise exception 'USER_A can read USER_B report_history with null sites_filter';
  end if;
  if exists (select 1 from public.report_history where user_id = '<USER_B_UUID>'::uuid and cardinality(sites_filter) = 0) then
    raise exception 'USER_A can read USER_B report_history with empty sites_filter';
  end if;
  if exists (select 1 from public.report_history where automation_id = '<AUTOMATION_B_UUID>'::uuid) then
    raise exception 'USER_A can read REPORT_B by foreign automation_id';
  end if;
  if exists (select 1 from public.report_history where scheduled_report_id = '<SCHEDULED_B_UUID>'::uuid) then
    raise exception 'USER_A can read REPORT_B by foreign scheduled_report_id';
  end if;
  if exists (select 1 from public.user_subscriptions where user_id = '<USER_B_UUID>'::uuid) then
    raise exception 'USER_A can read USER_B subscription';
  end if;
end $$;
rollback;

-- SIEM manager in org A is scoped to org A, not global.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<SIEM_MANAGER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  if exists (select 1 from public.mitigation_logs where site_id = '<SITE_B_UUID>'::uuid) then
    raise exception 'SIEM_MANAGER_A can read SITE_B mitigation_logs';
  end if;
end $$;
rollback;

-- Authenticated clients must not directly insert system-owned tables.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  insert into public.heartbeats (site_id, status)
  values ('<SITE_A_UUID>'::uuid, 'online');
  raise exception 'USER_A could insert heartbeats';
exception
  when insufficient_privilege or check_violation then null;
end $$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  insert into public.mitigation_logs (site_id, ip_address, action)
  values ('<SITE_A_UUID>'::uuid, '127.0.0.1'::inet, 'blocked');
  raise exception 'USER_A could insert mitigation_logs';
exception
  when insufficient_privilege or check_violation then null;
end $$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  insert into public.wordpress_alerts (site_id, alert_type, title, severity)
  values ('<SITE_A_UUID>'::uuid, 'test', 'blocked insert test', 'low');
  raise exception 'USER_A could insert wordpress_alerts';
exception
  when insufficient_privilege or check_violation then null;
end $$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  insert into public.user_subscriptions (user_id, max_domains)
  values ('<USER_A_UUID>'::uuid, 99);
  raise exception 'USER_A could insert user_subscriptions';
exception
  when insufficient_privilege or check_violation then null;
end $$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  update public.user_subscriptions
  set max_domains = 99
  where user_id = '<USER_A_UUID>'::uuid;
  if found then
    raise exception 'USER_A could update user_subscriptions';
  end if;
end $$;
rollback;

-- Report history foreign-scope writes must be blocked.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  insert into public.report_history (user_id, name, report_type, sites_filter)
  values ('<USER_A_UUID>'::uuid, 'blocked foreign site report', 'security', array['<SITE_B_UUID>']);
  raise exception 'USER_A could insert report_history with SITE_B';
exception
  when insufficient_privilege or check_violation then null;
end $$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  insert into public.report_history (user_id, automation_id, name, report_type, sites_filter)
  values ('<USER_A_UUID>'::uuid, '<AUTOMATION_B_UUID>'::uuid, 'blocked foreign automation report', 'security', null);
  raise exception 'USER_A could insert report_history with AUTOMATION_B';
exception
  when insufficient_privilege or check_violation then null;
end $$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  insert into public.report_history (user_id, scheduled_report_id, name, report_type, sites_filter)
  values ('<USER_A_UUID>'::uuid, '<SCHEDULED_B_UUID>'::uuid, 'blocked foreign scheduled report', 'security', null);
  raise exception 'USER_A could insert report_history with SCHEDULED_B';
exception
  when insufficient_privilege or check_violation then null;
end $$;
rollback;

-- Positive tests for owned/org A resources.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
begin
  if not exists (select 1 from public.heartbeats where site_id = '<SITE_A_UUID>'::uuid) then
    raise exception 'USER_A cannot read SITE_A heartbeats';
  end if;
  if not exists (select 1 from public.wordpress_alerts where site_id = '<SITE_A_UUID>'::uuid) then
    raise exception 'USER_A cannot read SITE_A wordpress_alerts';
  end if;
  if not exists (select 1 from public.mitigation_logs where site_id = '<SITE_A_UUID>'::uuid) then
    raise exception 'USER_A cannot read SITE_A mitigation_logs';
  end if;
end $$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '<USER_A_UUID>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
insert into public.report_history (user_id, name, report_type, sites_filter)
values ('<USER_A_UUID>'::uuid, 'own report with null sites filter', 'security', null);
insert into public.report_history (user_id, name, report_type, sites_filter)
values ('<USER_A_UUID>'::uuid, 'own report with empty sites filter', 'security', array[]::text[]);
insert into public.report_history (user_id, name, report_type, sites_filter)
values ('<USER_A_UUID>'::uuid, 'own report with owned site', 'security', array['<SITE_A_UUID>']);
rollback;

begin;
set local role service_role;
insert into public.heartbeats (site_id, status)
values ('<SITE_A_UUID>'::uuid, 'online');
insert into public.mitigation_logs (site_id, ip_address, action)
values ('<SITE_A_UUID>'::uuid, '127.0.0.1'::inet, 'blocked');
rollback;

-- ---------------------------------------------------------------------------
-- Policies in place. No table should have an unrestricted client policy.
-- ---------------------------------------------------------------------------

select schemaname, tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'heartbeats',
    'mitigation_logs',
    'wordpress_alerts',
    'report_history',
    'user_subscriptions'
  )
order by tablename, policyname;

-- Expected: zero rows, except policies that are intentionally public.
select tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'heartbeats',
    'mitigation_logs',
    'wordpress_alerts',
    'report_history',
    'user_subscriptions'
  )
  and (
    coalesce(qual, '') ~* '(^|\W)true(\W|$)'
    or coalesce(with_check, '') ~* '(^|\W)true(\W|$)'
    or coalesce(qual, '') ilike '%OR true%'
    or coalesce(with_check, '') ilike '%OR true%'
  );
