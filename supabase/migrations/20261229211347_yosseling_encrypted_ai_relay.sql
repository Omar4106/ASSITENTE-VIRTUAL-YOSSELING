create table public.yosseling_ai_relay_heartbeat (
  id text primary key default 'pc' check (id = 'pc'),
  seen_at timestamptz not null default now()
);
create table public.yosseling_ai_relay_jobs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  path text not null check (path in ('/v1/chat/completions','/v1/images/generations','/v1/audio/speech','/v1/audio/transcriptions')),
  request_cipher text not null check (octet_length(request_cipher) between 40 and 8500000),
  state text not null default 'pending' check (state in ('pending','claimed','done')),
  lease_id uuid,
  response_status integer check (response_status between 200 and 599),
  response_type text check (octet_length(response_type) <= 160),
  response_parts integer check (response_parts between 0 and 16),
  constraint relay_short_expiration check (expires_at > created_at - interval '10 seconds' and expires_at <= created_at + interval '3 minutes')
);
create index yosseling_ai_relay_pending_idx on public.yosseling_ai_relay_jobs (state, created_at);
create index yosseling_ai_relay_expiry_idx on public.yosseling_ai_relay_jobs (expires_at);
create table public.yosseling_ai_relay_parts (
  job_id uuid not null references public.yosseling_ai_relay_jobs(id) on delete cascade,
  part_index int not null check (part_index between 0 and 15),
  cipher text not null check (octet_length(cipher) between 38 and 3000000),
  primary key(job_id,part_index)
);
alter table public.yosseling_ai_relay_heartbeat enable row level security;
alter table public.yosseling_ai_relay_jobs enable row level security;
alter table public.yosseling_ai_relay_parts enable row level security;
alter table public.yosseling_ai_relay_heartbeat force row level security;
alter table public.yosseling_ai_relay_jobs force row level security;
alter table public.yosseling_ai_relay_parts force row level security;
revoke all on table public.yosseling_ai_relay_heartbeat, public.yosseling_ai_relay_jobs, public.yosseling_ai_relay_parts from public, anon, authenticated;
grant select, insert, update, delete on table public.yosseling_ai_relay_heartbeat, public.yosseling_ai_relay_jobs, public.yosseling_ai_relay_parts to service_role;