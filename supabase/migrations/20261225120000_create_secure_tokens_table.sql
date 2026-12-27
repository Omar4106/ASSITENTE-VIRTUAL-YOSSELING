-- Migration: Create secure tokens table for sensitive OAuth tokens
-- This migration creates a separate table for storing refresh tokens and other sensitive data
-- that should not be exposed in user_metadata or visible in the UI.

-- Create the secure_tokens table
create table public.secure_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null,
  connector_id text not null,
  token_type text not null check (token_type in ('refresh_token', 'oauth_state', 'api_key')),
  encrypted_value text not null, -- AES-256-GCM encrypted token
  created_at timestamp with time zone default now(),
  expires_at timestamp with time zone,
  last_used_at timestamp with time zone default now(),
  unique(user_id, connector_id, token_type)
);

-- Create RLS policy
alter table public.secure_tokens enable row level security;

create policy "Users can read their own secure tokens"
  on public.secure_tokens
  for select
  using (auth.uid() = user_id);

create policy "Users can insert their own secure tokens"
  on public.secure_tokens
  for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own secure tokens"
  on public.secure_tokens
  for update
  using (auth.uid() = user_id);

create policy "Users can delete their own secure tokens"
  on public.secure_tokens
  for delete
  using (auth.uid() = user_id);

-- Create indexes for performance
create index idx_secure_tokens_user_id on public.secure_tokens(user_id);
create index idx_secure_tokens_connector_id on public.secure_tokens(connector_id);
create index idx_secure_tokens_token_type on public.secure_tokens(token_type);
create index idx_secure_tokens_expires_at on public.secure_tokens(expires_at);

-- Create function to upsert a secure token
create or replace function public.upsert_secure_token(
  p_user_id uuid,
  p_connector_id text,
  p_token_type text,
  p_encrypted_value text,
  p_expires_at timestamp with time zone default null
)
returns boolean
language plpgsql
Security Definer
as $$
begin
  insert into secure_tokens (user_id, connector_id, token_type, encrypted_value, expires_at)
  values (p_user_id, p_connector_id, p_token_type, p_encrypted_value, p_expires_at)
  on conflict (user_id, connector_id, token_type)
  do update set
    encrypted_value = excluded.encrypted_value,
    expires_at = excluded.expires_at,
    last_used_at = now();
  return true;
exception
  when others then
    return false;
end;
$$;

-- Create function to get a secure token
create or replace function public.get_secure_token(
  p_user_id uuid,
  p_connector_id text,
  p_token_type text
)
returns table(encrypted_value text, expires_at timestamp with time zone, last_used_at timestamp with time zone)
language plpgsql
Security Definer
as $$
begin
  return query
    select st.encrypted_value, st.expires_at, st.last_used_at
    from secure_tokens st
    where st.user_id = p_user_id
      and st.connector_id = p_connector_id
      and st.token_type = p_token_type;

  -- Update last used time
  update secure_tokens
  set last_used_at = now()
  where user_id = p_user_id
    and connector_id = p_connector_id
    and token_type = p_token_type;
end;
$$;

-- Create function to delete a secure token
create or replace function public.delete_secure_token(
  p_user_id uuid,
  p_connector_id text,
  p_token_type text
)
returns boolean
language plpgsql
Security Definer
as $$
begin
  delete from secure_tokens
  where user_id = p_user_id
    and connector_id = p_connector_id
    and token_type = p_token_type;
  return true;
exception
  when others then
    return false;
end;
$$;

-- Comment on table
comment on table public.secure_tokens is 'Secure storage for sensitive OAuth tokens and API keys. Values are encrypted with AES-256-GCM.';