-- Agent Studio queue indexes and durable global worker health/circuit state.
create index if not exists jobhunta_agent_runs_status_updated
  on public.jobhunta_discovery_agent_runs(status, updated_at, created_at)
  where status in ('queued', 'running');

create index if not exists jobhunta_agent_tasks_user_status_due
  on public.jobhunta_discovery_agent_tasks(user_id, status, available_at);

create index if not exists jobhunta_agent_messages_created
  on public.jobhunta_discovery_agent_messages(created_at);

create index if not exists jobhunta_agent_activity_created
  on public.jobhunta_discovery_agent_activity(created_at);

create table if not exists public.jobhunta_discovery_agent_worker_status (
  id text primary key,
  status text not null default 'idle',
  last_started_at timestamptz,
  last_completed_at timestamptz,
  runs_processed integer not null default 0,
  tasks_processed integer not null default 0,
  queue_depth integer not null default 0,
  continuation_suggested boolean not null default false,
  continuation_enqueued boolean not null default false,
  cooldown_until timestamptz,
  consecutive_provider_errors integer not null default 0,
  last_error text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.jobhunta_discovery_agent_worker_status enable row level security;
revoke all on public.jobhunta_discovery_agent_worker_status from public, anon, authenticated;
grant select, insert, update, delete on public.jobhunta_discovery_agent_worker_status to service_role;
