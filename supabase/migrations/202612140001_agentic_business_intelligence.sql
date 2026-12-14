-- Durable orchestration records for Jobhunta business investigations.
-- Existing research jobs remain the source of truth for legacy dossiers and drafts.
create table if not exists public.jobhunta_discovery_agent_runs (
  id uuid primary key,
  user_id text not null,
  business_key text not null,
  business jsonb not null,
  status text not null default 'queued' check (status in ('queued','running','complete','failed','cancelled')),
  cancellation_requested boolean not null default false,
  progress jsonb not null default '{"total":0,"completed":0,"failed":0}'::jsonb,
  settings_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), started_at timestamptz,
  updated_at timestamptz not null default now(), completed_at timestamptz
);
create index if not exists jobhunta_agent_runs_user_created on public.jobhunta_discovery_agent_runs(user_id, created_at desc);
create index if not exists jobhunta_agent_runs_due on public.jobhunta_discovery_agent_runs(status, updated_at) where status in ('queued','running');

create table if not exists public.jobhunta_discovery_agent_tasks (
  id uuid primary key,
  run_id uuid not null references public.jobhunta_discovery_agent_runs(id) on delete cascade,
  user_id text not null, task_key text not null, agent_key text not null,
  dependencies text[] not null default '{}', sequence integer not null default 0,
  status text not null default 'pending' check (status in ('pending','running','retrying','complete','failed','cancelled','skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  input jsonb not null default '{}'::jsonb, output jsonb, checkpoint jsonb,
  available_at timestamptz not null default now(), lease_until timestamptz, last_error text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), completed_at timestamptz,
  unique (run_id, task_key)
);
create index if not exists jobhunta_agent_tasks_due on public.jobhunta_discovery_agent_tasks(status, available_at, sequence);
create index if not exists jobhunta_agent_tasks_run on public.jobhunta_discovery_agent_tasks(run_id, sequence);

create table if not exists public.jobhunta_discovery_agent_messages (
  id bigint generated always as identity primary key,
  run_id uuid not null references public.jobhunta_discovery_agent_runs(id) on delete cascade,
  user_id text not null, task_id uuid references public.jobhunta_discovery_agent_tasks(id) on delete set null,
  task_key text not null default '', agent_key text not null default '', message_type text not null default 'note',
  content jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index if not exists jobhunta_agent_messages_run on public.jobhunta_discovery_agent_messages(run_id, created_at);

create table if not exists public.jobhunta_discovery_business_evidence (
  id bigint generated always as identity primary key, user_id text not null,
  run_id uuid not null references public.jobhunta_discovery_agent_runs(id) on delete cascade,
  business_key text not null, source_url text not null default '', source_type text not null default 'web',
  title text not null default '', excerpt text not null default '', observed_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists jobhunta_business_evidence_run on public.jobhunta_discovery_business_evidence(run_id, observed_at);

create table if not exists public.jobhunta_discovery_business_audits (
  run_id uuid primary key references public.jobhunta_discovery_agent_runs(id) on delete cascade,
  user_id text not null, business_key text not null, audit jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.jobhunta_discovery_business_dossiers (
  run_id uuid primary key references public.jobhunta_discovery_agent_runs(id) on delete cascade,
  user_id text not null, business_key text not null, dossier jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.jobhunta_discovery_commercial_opportunities (
  id bigint generated always as identity primary key, user_id text not null,
  run_id uuid not null references public.jobhunta_discovery_agent_runs(id) on delete cascade,
  business_key text not null, opportunity jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index if not exists jobhunta_agent_opportunities_run on public.jobhunta_discovery_commercial_opportunities(run_id, created_at);

create table if not exists public.jobhunta_discovery_outreach_drafts (
  id uuid primary key, user_id text not null,
  run_id uuid not null references public.jobhunta_discovery_agent_runs(id) on delete cascade,
  business_key text not null, recipient text not null default '', subject text not null default '', body text not null default '',
  source_refs jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft','approved','sent','rejected')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists jobhunta_agent_drafts_user on public.jobhunta_discovery_outreach_drafts(user_id, created_at desc);

create table if not exists public.jobhunta_discovery_agent_memory (
  id bigint generated always as identity primary key, user_id text not null, business_key text not null,
  memory_type text not null, content jsonb not null default '{}'::jsonb,
  source_run_id uuid references public.jobhunta_discovery_agent_runs(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists jobhunta_agent_memory_user_business on public.jobhunta_discovery_agent_memory(user_id, business_key, updated_at desc);
create table if not exists public.jobhunta_discovery_agent_activity (
  id bigint generated always as identity primary key, user_id text not null,
  run_id uuid not null references public.jobhunta_discovery_agent_runs(id) on delete cascade,
  task_key text not null default '', event_type text not null, message text not null default '',
  details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index if not exists jobhunta_agent_activity_run on public.jobhunta_discovery_agent_activity(run_id, created_at);

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'jobhunta_discovery_agent_runs','jobhunta_discovery_agent_tasks','jobhunta_discovery_agent_messages',
    'jobhunta_discovery_business_evidence','jobhunta_discovery_business_audits','jobhunta_discovery_business_dossiers',
    'jobhunta_discovery_commercial_opportunities','jobhunta_discovery_outreach_drafts',
    'jobhunta_discovery_agent_memory','jobhunta_discovery_agent_activity'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant select, insert, update, delete on public.%I to service_role', table_name);
  end loop;
end $$;
grant usage, select on sequence
  public.jobhunta_discovery_agent_messages_id_seq,
  public.jobhunta_discovery_business_evidence_id_seq,
  public.jobhunta_discovery_commercial_opportunities_id_seq,
  public.jobhunta_discovery_agent_memory_id_seq,
  public.jobhunta_discovery_agent_activity_id_seq
to service_role;

create or replace function public.jobhunta_claim_agent_task(p_task_id uuid, p_user_id text, p_lease_until timestamptz)
returns table(task_id uuid, attempts integer, status text, lease_until timestamptz)
language sql security definer set search_path = ''
as $$
  update public.jobhunta_discovery_agent_tasks as task
  set status = 'running', attempts = task.attempts + 1, lease_until = p_lease_until, updated_at = now()
  where task.id = p_task_id and task.user_id = p_user_id
    and (task.status in ('pending','retrying') or (task.status = 'running' and task.lease_until <= now()))
    and task.attempts < task.max_attempts and task.available_at <= now()
    and (task.lease_until is null or task.lease_until <= now())
    and exists (
      select 1 from public.jobhunta_discovery_agent_runs run
      where run.id = task.run_id and run.user_id = p_user_id
        and run.status in ('queued','running') and not run.cancellation_requested
    )
    and not exists (
      select 1 from unnest(task.dependencies) dependency(task_key)
      where not exists (
        select 1 from public.jobhunta_discovery_agent_tasks parent
        where parent.run_id = task.run_id and parent.task_key = dependency.task_key and parent.status = 'complete'
      )
    )
  returning task.id, task.attempts, task.status, task.lease_until;
$$;
revoke all on function public.jobhunta_claim_agent_task(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.jobhunta_claim_agent_task(uuid, text, timestamptz) to service_role;
