-- Los tokens de Google comparten una sola fila por usuario. encrypted_value
-- contiene {access_token, refresh_token, email} cifrados juntos con AES-GCM.
create table if not exists public.secure_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connector_id text not null,
  token_type text not null check (token_type in ('refresh_token', 'oauth_state', 'api_key')),
  encrypted_value text not null check (encrypted_value ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$'),
  created_at timestamptz default now(),
  expires_at timestamptz,
  last_used_at timestamptz default now(),
  unique(user_id, connector_id, token_type)
);

alter table public.secure_tokens add column if not exists scopes text[] not null default '{}';
alter table public.secure_tokens add column if not exists needs_reauth boolean not null default false;
alter table public.secure_tokens enable row level security;
revoke all on public.secure_tokens, public.user_connectors from public, anon, authenticated;
grant select, insert, update, delete on public.secure_tokens, public.user_connectors to service_role;

-- Compatibilidad con instalaciones que probaron la primera versión de los RPC.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace
    and p.proname in ('upsert_secure_token','get_secure_token','delete_secure_token','upsert_secure_token_v2')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- Registrar la sesión y ambos conectores en una sola transacción. Nunca
-- reactivar una integración que el usuario haya deshabilitado en Ajustes.
create or replace function public.save_google_connection(
  p_user_id uuid, p_encrypted_value text, p_expires_at timestamptz,
  p_scopes text[], p_needs_reauth boolean, p_reference text
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.secure_tokens(user_id,connector_id,token_type,encrypted_value,expires_at,scopes,needs_reauth)
  values(p_user_id,'google','refresh_token',p_encrypted_value,p_expires_at,p_scopes,p_needs_reauth)
  on conflict (user_id,connector_id,token_type) do update set
    encrypted_value=excluded.encrypted_value, expires_at=excluded.expires_at,
    scopes=excluded.scopes, needs_reauth=excluded.needs_reauth, last_used_at=now();

  insert into public.user_connectors(user_id,connector_id,name,enabled,credentials,metadata)
  select p_user_id, c.id, c.name, true, p_reference, '{"mode":"google","oauth":true}'::jsonb
    from (values ('gmail','Gmail'),('calendar','Google Calendar')) as c(id,name)
  on conflict (user_id,connector_id) do update set
    credentials=excluded.credentials, metadata=excluded.metadata, updated_at=now()
    where user_connectors.metadata->>'mode' = 'google'
       or user_connectors.metadata->>'oauth' = 'true';
end $$;
revoke execute on function public.save_google_connection(uuid,text,timestamptz,text[],boolean,text) from public,anon,authenticated;
grant execute on function public.save_google_connection(uuid,text,timestamptz,text[],boolean,text) to service_role;

-- Eliminar la credencial compartida al desvincular la última aplicación de Google.
create or replace function public.cleanup_google_connection()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.metadata->>'mode' = 'google' and not exists (
    select 1 from public.user_connectors where user_id=old.user_id and metadata->>'mode'='google'
  ) then
    delete from public.secure_tokens where user_id=old.user_id and connector_id='google' and token_type='refresh_token';
  end if;
  return null;
end $$;
revoke execute on function public.cleanup_google_connection() from public,anon,authenticated;
drop trigger if exists cleanup_google_connection on public.user_connectors;
create trigger cleanup_google_connection after delete or update of metadata on public.user_connectors
for each row execute function public.cleanup_google_connection();
