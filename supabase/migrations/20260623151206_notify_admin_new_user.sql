-- Aviso por email al administrador de la instancia (ADMIN_NOTIFY_EMAIL) cada vez que se crea un usuario.
-- Dispara la edge function notify-new-user via pg_net (asincrono, no bloquea el alta).

-- 1. Secreto compartido en Vault (idempotente)
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'new_user_notify_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'new_user_notify_secret',
      'Shared secret: DB trigger notify_admin_new_user -> notify-new-user edge fn'
    );
  end if;
end $$;

-- 2. RPC para que la edge function lea el secreto esperado (solo service_role)
create or replace function public.get_new_user_notify_secret()
returns text
language sql
security definer
set search_path = public
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where name = 'new_user_notify_secret'
  limit 1;
$$;

revoke all on function public.get_new_user_notify_secret() from public;
revoke all on function public.get_new_user_notify_secret() from anon;
revoke all on function public.get_new_user_notify_secret() from authenticated;
grant execute on function public.get_new_user_notify_secret() to service_role;

-- 3. Funcion trigger: llama a la edge function por HTTP asincrono (pg_net)
create or replace function public.notify_admin_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret text;
begin
  begin
    select decrypted_secret into v_secret
    from vault.decrypted_secrets
    where name = 'new_user_notify_secret'
    limit 1;

    perform public.siemwp_invoke_function(
      'notify-new-user',
      jsonb_build_object(
        'user_id', NEW.user_id,
        'email', NEW.email,
        'full_name', NEW.full_name,
        'is_demo', NEW.is_demo,
        'organization_id', NEW.organization_id,
        'created_at', NEW.created_at
      ),
      false,
      5000,
      jsonb_build_object('x-notify-secret', coalesce(v_secret, ''))
    );
  exception when others then
    raise warning 'notify_admin_new_user failed: %', sqlerrm;
  end;
  return NEW;
end;
$$;

-- Es una funcion de trigger: no debe ser invocable via API (PostgREST rpc).
-- Revocar EXECUTE no afecta al disparo del trigger (lo ejecuta el sistema).
revoke all on function public.notify_admin_new_user() from public;
revoke all on function public.notify_admin_new_user() from anon;
revoke all on function public.notify_admin_new_user() from authenticated;

-- 4. Trigger AFTER INSERT en profiles (todo registro pasa por aqui)
drop trigger if exists notify_admin_new_user_trigger on public.profiles;
create trigger notify_admin_new_user_trigger
after insert on public.profiles
for each row
execute function public.notify_admin_new_user();
