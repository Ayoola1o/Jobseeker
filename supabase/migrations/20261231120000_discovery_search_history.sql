create table if not exists public.jobhunta_discovery_runs (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  industry text not null,
  country text not null default '',
  state text not null default '',
  city text not null default '',
  telemetry jsonb not null default '{}'::jsonb,
  status text not null default 'completed',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_jobhunta_discovery_runs_owner_history
  on public.jobhunta_discovery_runs (user_id, created_at desc, id desc);

alter table public.jobhunta_discovery_runs enable row level security;
revoke all on public.jobhunta_discovery_runs from public, anon, authenticated;
grant select, insert, update, delete on public.jobhunta_discovery_runs to service_role;
