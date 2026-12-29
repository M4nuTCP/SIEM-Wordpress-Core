-- Pruebas de 20261017120000_mfa_aal2_rls (2FA en la API REST).
--
-- Se ejecutan como `postgres` en un Postgres DESECHABLE con imagen
-- public.ecr.aws/supabase/postgres:17.6.1.136, después de aplicar todas las
-- migraciones del repo (y los stubs de auth/storage/cron si no hay GoTrue).
-- Simulan sesiones con request.jwt.claims {sub, role, aal}.
-- Resultado esperado:
--   R1/R3/R4/R5 todo visible; R2 (2FA en aal1) 0 filas salvo perfil/rol propios
--   y rpc_page=ERR:mfa_required; W1/W3 0 filas, W2 ERROR RLS, W4a-c mfa_required;
--   W5/W6 OK; S1 service_role ve todo; S2 anon sin permiso; P1 una política por tabla protegida.
-- Sin la migración, R2/W1-W4 no están restringidos.
\set ON_ERROR_STOP 0
\pset pager off
\pset format unaligned
\pset tuples_only on
-- Fixtures como postgres. Org A: ownerA SIN 2FA. Org C: ownerC CON TOTP verificado + memberC sin 2FA.
-- enrolling: factor sin verificar.
insert into auth.users (id, email, aud, role) values
 ('11111111-1111-1111-1111-111111111111','ownerA@t','authenticated','authenticated'),
 ('33333333-3333-3333-3333-333333333333','ownerC@t','authenticated','authenticated'),
 ('44444444-4444-4444-4444-444444444444','memberC@t','authenticated','authenticated'),
 ('55555555-5555-5555-5555-555555555555','enrolling@t','authenticated','authenticated');
insert into public.organizations (id, name, siem_id) values
 ('0a0a0a0a-0000-0000-0000-00000000000a','Org A','SIEM-A'),
 ('0c0c0c0c-0000-0000-0000-00000000000c','Org C','SIEM-C');
-- The sign-up trigger already created these profiles; only service_role may change the organization.
select set_config('request.jwt.claim.role', 'service_role', false);
insert into public.profiles (user_id, email, full_name, organization_id) values
 ('11111111-1111-1111-1111-111111111111','ownerA@t','A','0a0a0a0a-0000-0000-0000-00000000000a'),
 ('33333333-3333-3333-3333-333333333333','ownerC@t','C','0c0c0c0c-0000-0000-0000-00000000000c'),
 ('44444444-4444-4444-4444-444444444444','memberC@t','MC','0c0c0c0c-0000-0000-0000-00000000000c'),
 ('55555555-5555-5555-5555-555555555555','enrolling@t','E','0a0a0a0a-0000-0000-0000-00000000000a')
 on conflict (user_id) do update set organization_id = excluded.organization_id;
select set_config('request.jwt.claim.role', '', false);
delete from public.user_roles where user_id in ('11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555');
insert into public.user_roles (user_id, role) values
 ('11111111-1111-1111-1111-111111111111','admin'),('33333333-3333-3333-3333-333333333333','admin'),
 ('44444444-4444-4444-4444-444444444444','siem_manager'),('55555555-5555-5555-5555-555555555555','siem_manager');
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values
 (gen_random_uuid(),'33333333-3333-3333-3333-333333333333','totp','verified',now(),now()),
 (gen_random_uuid(),'55555555-5555-5555-5555-555555555555','totp','unverified',now(),now());
insert into public.sites (id,user_id,organization_id,domain,name,environment,status,api_key,pair_code) values
 ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','0a0a0a0a-0000-0000-0000-00000000000a','https://a.test','A','production','active','key-a','PAIRA001'),
 ('cccccccc-0000-0000-0000-000000000001','33333333-3333-3333-3333-333333333333','0c0c0c0c-0000-0000-0000-00000000000c','https://c.test','C','production','active','key-c','PAIRC001');
insert into public.alerts (event_uuid, dedup_key, site_id, domain, event_type, severity, summary, description, remediation, occurred_at, detected_at, status)
values (gen_random_uuid(),'ka','aaaaaaaa-0000-0000-0000-000000000001','https://a.test','test','high','s','d','{}'::jsonb,now(),now(),'open'),
       (gen_random_uuid(),'kc','cccccccc-0000-0000-0000-000000000001','https://c.test','test','high','s','d','{}'::jsonb,now(),now(),'open');
insert into public.user_notifications (user_id, title, notification_type) values ('33333333-3333-3333-3333-333333333333','t','info');

create or replace function pg_temp.as_user(uid uuid, aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub',uid,'role','authenticated','aal',aal)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('role','authenticated', true);
end $$;

-- Lecturas en una línea: sites/alerts/orgs/perfil propio/perfiles/rol propio/notificaciones/RPCs.
create or replace function pg_temp.reads(label text) returns text language plpgsql as $$
declare r text; n_rpc text; n_metrics text; n_smtp text; ok text;
begin
  begin select count(*)::text into n_rpc from public.get_siem_alerts_page(); exception when others then n_rpc := 'ERR:' || sqlerrm; end;
  begin select count(*)::text into n_metrics from public.get_sites_alert_metrics(); exception when others then n_metrics := 'ERR:' || sqlerrm; end;
  begin select count(*)::text into n_smtp from public.get_smtp_account_options(); exception when others then n_smtp := 'ERR:' || sqlerrm; end;
  begin execute 'select public.session_mfa_satisfied()::text' into ok; exception when others then ok := 'n/a'; end;
  select format('%s | sites=%s alerts=%s orgs=%s own_profile=%s profiles=%s own_role=%s notif=%s rpc_page=%s rpc_sites_metrics=%s smtp_opts=%s mfa_ok=%s',
    label,
    (select count(*) from public.sites), (select count(*) from public.alerts),
    (select count(*) from public.organizations),
    (select count(*) from public.profiles where user_id = auth.uid()),
    (select count(*) from public.profiles),
    (select count(*) from public.user_roles where user_id = auth.uid()),
    (select count(*) from public.user_notifications),
    n_rpc, n_metrics, n_smtp, ok) into r;
  return r;
end $$;

\echo '=== R1 ownerA sin 2FA, aal1 (esperado: todo visible, sin cambios)'
begin; select pg_temp.as_user('11111111-1111-1111-1111-111111111111','aal1'); select pg_temp.reads('R1'); rollback;
\echo '=== R2 ownerC CON 2FA, aal1 (esperado: 0 en todo salvo own_profile=1 own_role=1; rpc_page=ERR mfa_required)'
begin; select pg_temp.as_user('33333333-3333-3333-3333-333333333333','aal1'); select pg_temp.reads('R2'); rollback;
\echo '=== R3 ownerC CON 2FA, aal2 (esperado: todo visible)'
begin; select pg_temp.as_user('33333333-3333-3333-3333-333333333333','aal2'); select pg_temp.reads('R3'); rollback;
\echo '=== R4 memberC sin 2FA, aal1, en org cuyo admin tiene 2FA (esperado: todo visible; el 2FA es por usuario)'
begin; select pg_temp.as_user('44444444-4444-4444-4444-444444444444','aal1'); select pg_temp.reads('R4'); rollback;
\echo '=== R5 usuario con factor SIN verificar (enrolando), aal1 (esperado: todo visible)'
begin; select pg_temp.as_user('55555555-5555-5555-5555-555555555555','aal1'); select pg_temp.reads('R5'); rollback;

\echo '=== W1 ownerC aal1 UPDATE sites.name (esperado: 0 filas)'
begin; select pg_temp.as_user('33333333-3333-3333-3333-333333333333','aal1');
with u as (update public.sites set name='hack' where id='cccccccc-0000-0000-0000-000000000001' returning 1) select 'W1 rows=' || count(*) from u; rollback;
\echo '=== W2 ownerC aal1 INSERT notification_rules (esperado: ERROR row-level security)'
begin; select pg_temp.as_user('33333333-3333-3333-3333-333333333333','aal1');
do $$ begin insert into public.organization_settings (organization_id, setting_key, setting_value) values ('0c0c0c0c-0000-0000-0000-00000000000c','w2','{}'::jsonb); raise notice 'W2 insert OK'; exception when others then raise notice 'W2 ERR %', sqlerrm; end $$; rollback;
\echo '=== W3 ownerC aal1 UPDATE profiles propio (esperado: 0 filas)'
begin; select pg_temp.as_user('33333333-3333-3333-3333-333333333333','aal1');
with u as (update public.profiles set full_name='x' where user_id=auth.uid() returning 1) select 'W3 rows=' || count(*) from u; rollback;
\echo '=== W4 ownerC aal1 RPCs que escriben (esperado: mfa_required x3)'
begin; select pg_temp.as_user('33333333-3333-3333-3333-333333333333','aal1');
do $$ begin
 begin perform public.set_member_role('44444444-4444-4444-4444-444444444444','admin'); raise notice 'W4a set_member_role OK'; exception when others then raise notice 'W4a ERR %', sqlerrm; end;
 begin perform public.mark_all_notifications_read('33333333-3333-3333-3333-333333333333'); raise notice 'W4b mark_all OK'; exception when others then raise notice 'W4b ERR %', sqlerrm; end;
 begin perform public.schedule_alerts_deletion_for_site('cccccccc-0000-0000-0000-000000000001'); raise notice 'W4c schedule_deletion OK'; exception when others then raise notice 'W4c ERR %', sqlerrm; end;
end $$;
rollback;
\echo '=== W5 ownerC aal2 mismas escrituras (esperado: OK)'
begin; select pg_temp.as_user('33333333-3333-3333-3333-333333333333','aal2');
with u as (update public.sites set name='ok' where id='cccccccc-0000-0000-0000-000000000001' returning 1) select 'W5 sites rows=' || count(*) from u;
do $$ begin
 begin insert into public.organization_settings (organization_id, setting_key, setting_value) values ('0c0c0c0c-0000-0000-0000-00000000000c','w5','{}'::jsonb); raise notice 'W5 insert OK'; exception when others then raise notice 'W5 insert ERR %', sqlerrm; end;
 begin perform public.set_member_role('44444444-4444-4444-4444-444444444444','admin'); raise notice 'W5a set_member_role OK'; exception when others then raise notice 'W5a ERR %', sqlerrm; end;
 begin perform public.mark_all_notifications_read('33333333-3333-3333-3333-333333333333'); raise notice 'W5b mark_all OK'; exception when others then raise notice 'W5b ERR %', sqlerrm; end;
 begin perform public.schedule_alerts_deletion_for_site('cccccccc-0000-0000-0000-000000000001'); raise notice 'W5c schedule_deletion OK'; exception when others then raise notice 'W5c ERR %', sqlerrm; end;
end $$;
rollback;
\echo '=== W6 ownerA sin 2FA aal1 escrituras (esperado: OK)'
begin; select pg_temp.as_user('11111111-1111-1111-1111-111111111111','aal1');
with u as (update public.sites set name='ok' where id='aaaaaaaa-0000-0000-0000-000000000001' returning 1) select 'W6 sites rows=' || count(*) from u;
with u as (update public.profiles set full_name='ok' where user_id=auth.uid() returning 1) select 'W6 profile rows=' || count(*) from u;
rollback;
\echo '=== S1 service_role (Edge Functions): ve todo'
begin; set local role service_role; select 'S1 sites=' || count(*) || ' alerts=' || (select count(*) from public.alerts) from public.sites; rollback;
\echo '=== S2 anon: session_mfa_satisfied no ejecutable'
begin; set local role anon; do $$ begin perform public.session_mfa_satisfied(); raise notice 'S2 anon PUEDE ejecutar'; exception when others then raise notice 'S2 anon ERR %', sqlerrm; end $$; rollback;
\echo '=== P1 políticas restrictivas creadas'
select 'P1 restrictive=' || count(*) from pg_policies where schemaname='public' and permissive='RESTRICTIVE' and policyname like 'mfa_aal2%';
