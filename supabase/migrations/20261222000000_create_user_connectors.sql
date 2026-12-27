-- Conectores de usuario con credenciales cifradas (AES-256-GCM en el servidor)
-- y bitácora de auditoría de ejecuciones.

create table if not exists public.user_connectors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connector_id text not null check (char_length(connector_id) between 1 and 72),
  name text,
  enabled boolean not null default false,
  -- Payload cifrado con ENCRYPTION_KEY (formato v1.<iv>.<tag>.<ciphertext>).
  -- El servidor nunca guarda secretos en claro ni los expone en logs.
  credentials text not null,
  -- Metadatos no secretos: spec de conectores personalizados, etc.
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, connector_id)
);

create index if not exists user_connectors_user_id_idx
  on public.user_connectors (user_id);

create index if not exists user_connectors_user_enabled_idx
  on public.user_connectors (user_id, enabled);

alter table public.user_connectors enable row level security;

-- RLS: cada usuario autenticado solo puede leer/escribir sus propios conectores.
-- Las rutas server-side usan la service_role key (que omite RLS) para descifrar
-- y ejecutar acciones; el navegador nunca accede directamente a la tabla.
drop policy if exists "user_connectors_select_own" on public.user_connectors;
create policy "user_connectors_select_own"
  on public.user_connectors for select
  using (auth.uid() = user_id);

drop policy if exists "user_connectors_insert_own" on public.user_connectors;
create policy "user_connectors_insert_own"
  on public.user_connectors for insert
  with check (auth.uid() = user_id);

drop policy if exists "user_connectors_update_own" on public.user_connectors;
create policy "user_connectors_update_own"
  on public.user_connectors for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_connectors_delete_own" on public.user_connectors;
create policy "user_connectors_delete_own"
  on public.user_connectors for delete
  using (auth.uid() = user_id);

-- Trigger para mantener updated_at al día en cualquier actualización.
create or replace function public.set_user_connectors_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_user_connectors_updated_at on public.user_connectors;
create trigger trg_user_connectors_updated_at
  before update on public.user_connectors
  for each row execute function public.set_user_connectors_updated_at();

-- Auditoría de acciones de conectores (solo service role escribe; sin políticas
-- para anon/authenticated, así que RLS bloquea cualquier lectura desde el cliente).
create table if not exists public.connector_audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  connector_id text not null,
  action text not null,
  ok boolean not null default false,
  status_code integer,
  error_code text,
  duration_ms integer,
  ip text,
  user_agent text,
  param_keys jsonb not null default '[]'::jsonb,
  source text,
  created_at timestamptz not null default now()
);

create index if not exists connector_audit_logs_user_created_idx
  on public.connector_audit_logs (user_id, created_at desc);

create index if not exists connector_audit_logs_connector_created_idx
  on public.connector_audit_logs (connector_id, created_at desc);

alter table public.connector_audit_logs enable row level security;
