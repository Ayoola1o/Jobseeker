begin;

-- Run this in your Supabase SQL Editor (https://supabase.com/dashboard/project/_/sql)

create table if not exists public.jobhunta_users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  name text not null default '',
  password_hash text not null,
  tier text not null default 'basic',
  results_today integer not null default 0,
  searches_today integer not null default 0,
  emails_today integer not null default 0,
  usage_date text not null default '',
  created_at timestamptz not null default now()
);

alter table public.jobhunta_users add column if not exists results_today integer not null default 0;

create index if not exists idx_jobhunta_users_email on public.jobhunta_users (email);

create table if not exists public.jobhunta_workspace (
  id text primary key default 'default',
  settings jsonb not null default '{}'::jsonb,
  auth jsonb,
  thread_owners jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.jobhunta_leads (
  id text primary key,
  user_id text not null default 'default',
  name text not null,
  industry text default '',
  city text default '',
  address text default '',
  email text default '',
  phone text default '',
  website text default '',
  source text default '',
  platform text default '',
  rating text default '',
  open_hours text default '',
  search_rank integer,
  classification text default '',
  due text default '',
  about text default '',
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Existing single-user records stay in the private legacy workspace.
alter table public.jobhunta_leads add column if not exists user_id text not null default 'default';

create index if not exists idx_jobhunta_leads_updated_at on public.jobhunta_leads (updated_at desc);
create index if not exists idx_jobhunta_leads_user_updated_id on public.jobhunta_leads (user_id, updated_at desc, id desc);
create index if not exists idx_jobhunta_leads_city on public.jobhunta_leads (city);
create index if not exists idx_jobhunta_leads_industry on public.jobhunta_leads (industry);

revoke all on public.jobhunta_users, public.jobhunta_workspace, public.jobhunta_leads from anon, authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on public.jobhunta_users, public.jobhunta_workspace, public.jobhunta_leads to service_role;

alter table public.jobhunta_users enable row level security;
alter table public.jobhunta_workspace enable row level security;
alter table public.jobhunta_leads enable row level security;
drop policy if exists "Allow workspace access" on public.jobhunta_workspace;
drop policy if exists "Allow leads access" on public.jobhunta_leads;

create or replace function public.jobhunta_save_workspace(workspace jsonb, lead_rows jsonb, removed_ids text[])
returns void
language plpgsql
set search_path = ''
as $$
declare
  owner_id text := workspace ->> 'id';
begin
  insert into public.jobhunta_workspace (id, settings, auth, thread_owners, updated_at)
  select id, settings, auth, thread_owners, updated_at
  from jsonb_populate_record(null::public.jobhunta_workspace, workspace)
  on conflict (id) do update set
    settings = excluded.settings, auth = excluded.auth,
    thread_owners = excluded.thread_owners || jobhunta_workspace.thread_owners,
    updated_at = excluded.updated_at;

  delete from public.jobhunta_leads where user_id = owner_id and id = any(removed_ids);

  insert into public.jobhunta_leads (
    id, user_id, name, industry, city, address, email, phone, website, source,
    platform, rating, open_hours, search_rank, classification, due, about, data, updated_at
  )
  select id, user_id, name, industry, city, address, email, phone, website, source,
    platform, rating, open_hours, search_rank, classification, due, about, data, updated_at
  from jsonb_populate_recordset(null::public.jobhunta_leads, lead_rows)
  where user_id = owner_id
  on conflict (id) do update set
    name = excluded.name, industry = excluded.industry, city = excluded.city,
    address = excluded.address, email = excluded.email, phone = excluded.phone,
    website = excluded.website, source = excluded.source, platform = excluded.platform,
    rating = excluded.rating, open_hours = excluded.open_hours, search_rank = excluded.search_rank,
    classification = excluded.classification, due = excluded.due, about = excluded.about,
    data = excluded.data, updated_at = excluded.updated_at
  where jobhunta_leads.user_id = owner_id;
end;
$$;

revoke all on function public.jobhunta_save_workspace(jsonb, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.jobhunta_save_workspace(jsonb, jsonb, text[]) to service_role;

create or replace function public.jobhunta_register_outreach(workspace_id text, thread_id text, registration jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.jobhunta_workspace (id, thread_owners)
  values (workspace_id, jsonb_build_object(thread_id, registration))
  on conflict (id) do update set
    thread_owners = jsonb_set(public.jobhunta_workspace.thread_owners, array[thread_id],
      case when jsonb_typeof(public.jobhunta_workspace.thread_owners -> thread_id) = 'object'
        then public.jobhunta_workspace.thread_owners -> thread_id else '{}'::jsonb end
        || registration, true);
$$;

revoke all on function public.jobhunta_register_outreach(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.jobhunta_register_outreach(text, text, jsonb) to service_role;

create table if not exists public.jobhunta_discovery_schedules (
  id uuid primary key,
  user_id text not null,
  industry text not null,
  city text not null,
  profile jsonb not null default '{}'::jsonb,
  cadence text not null check (cadence in ('daily', 'weekly')),
  enabled boolean not null default true,
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  last_status text,
  lease_until timestamptz,
  unique (user_id, industry, city)
);

create index if not exists jobhunta_discovery_schedules_due
  on public.jobhunta_discovery_schedules (next_run_at) where enabled;

create table if not exists public.jobhunta_discovery_matches (
  user_id text not null,
  fingerprint text not null,
  schedule_id uuid not null references public.jobhunta_discovery_schedules(id) on delete cascade,
  business jsonb not null,
  reasons jsonb not null,
  state text not null default 'new' check (state in ('new', 'saved', 'dismissed')),
  created_at timestamptz not null default now(),
  primary key (user_id, fingerprint)
);

create index if not exists jobhunta_discovery_matches_inbox
  on public.jobhunta_discovery_matches (user_id, state, created_at desc);

alter table public.jobhunta_discovery_schedules enable row level security;
alter table public.jobhunta_discovery_matches enable row level security;
revoke all on public.jobhunta_discovery_schedules, public.jobhunta_discovery_matches from anon, authenticated;
grant select, insert, update on public.jobhunta_discovery_schedules, public.jobhunta_discovery_matches to service_role;

alter table public.jobhunta_discovery_schedules
  add column if not exists prepare_matches boolean not null default false;

create table if not exists public.jobhunta_discovery_research_jobs (
  user_id text not null,
  fingerprint text not null,
  business jsonb not null,
  stage text not null default 'queued' check (stage in ('queued', 'evidence', 'ready', 'review', 'failed', 'cancelled', 'sent')),
  research_mode text not null default 'standard' check (research_mode in ('standard', 'deep')),
  evidence jsonb,
  dossier jsonb,
  attempts integer not null default 0,
  next_run_at timestamptz not null default now(),
  lease_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, fingerprint)
);

alter table public.jobhunta_discovery_research_jobs
  add column if not exists research_mode text not null default 'standard' check (research_mode in ('standard', 'deep')),
  add column if not exists updated_at timestamptz not null default now();

create index if not exists jobhunta_discovery_research_due
  on public.jobhunta_discovery_research_jobs(next_run_at) where stage in ('queued', 'evidence');
create index if not exists jobhunta_discovery_research_user_updated
  on public.jobhunta_discovery_research_jobs(user_id, updated_at desc);

alter table public.jobhunta_discovery_research_jobs enable row level security;
revoke all on public.jobhunta_discovery_research_jobs from public, anon, authenticated;
grant select, insert, update on public.jobhunta_discovery_research_jobs to service_role;

create table if not exists public.jobhunta_discovery_research_batches (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  folder_name text not null,
  mode text not null default 'standard' check (mode in ('standard', 'deep')),
  status text not null default 'active' check (status in ('active', 'paused')),
  items jsonb not null default '[]'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_jobhunta_research_batches_user
  on public.jobhunta_discovery_research_batches (user_id, created_at desc);

alter table public.jobhunta_discovery_research_batches enable row level security;
revoke all on public.jobhunta_discovery_research_batches from public, anon, authenticated;
grant select, insert, update, delete on public.jobhunta_discovery_research_batches to service_role;

create or replace function public.jobhunta_enqueue_research_matches()
returns void
language sql
set search_path = ''
as $$
  insert into public.jobhunta_discovery_research_jobs (user_id, fingerprint, business)
  select m.user_id, m.fingerprint, m.business
  from public.jobhunta_discovery_matches m
  join public.jobhunta_discovery_schedules s on s.id = m.schedule_id and s.user_id = m.user_id
  where m.state in ('new', 'saved') and s.enabled and s.prepare_matches
    and not exists (
      select 1 from public.jobhunta_discovery_research_jobs j
      where j.user_id = m.user_id and j.fingerprint = m.fingerprint
    )
  order by m.created_at
  limit 40
  on conflict (user_id, fingerprint) do nothing;
$$;

revoke all on function public.jobhunta_enqueue_research_matches() from public, anon, authenticated;
grant execute on function public.jobhunta_enqueue_research_matches() to service_role;

create table if not exists public.jobhunta_discovery_research_preferences (
  user_id text primary key,
  run_time time not null default '11:00',
  time_zone text not null default 'Africa/Lagos',
  daily_limit integer not null default 20 check (daily_limit >= 1 and daily_limit <= 500),
  runs_today integer not null default 0 check (runs_today >= 0),
  runs_on date,
  paused boolean not null default false,
  default_mode text not null default 'standard' check (default_mode in ('standard', 'deep')),
  max_retries integer not null default 3 check (max_retries >= 1 and max_retries <= 10),
  retry_backoff_minutes integer not null default 15 check (retry_backoff_minutes >= 1 and retry_backoff_minutes <= 240),
  last_run_on date,
  lease_until timestamptz
);

alter table public.jobhunta_discovery_research_preferences
  add column if not exists daily_limit integer not null default 20 check (daily_limit >= 1 and daily_limit <= 500),
  add column if not exists runs_today integer not null default 0 check (runs_today >= 0),
  add column if not exists runs_on date,
  add column if not exists paused boolean not null default false,
  add column if not exists default_mode text not null default 'standard' check (default_mode in ('standard', 'deep')),
  add column if not exists max_retries integer not null default 3 check (max_retries >= 1 and max_retries <= 10),
  add column if not exists retry_backoff_minutes integer not null default 15 check (retry_backoff_minutes >= 1 and retry_backoff_minutes <= 240);

alter table public.jobhunta_discovery_research_preferences enable row level security;
revoke all on public.jobhunta_discovery_research_preferences from public, anon, authenticated;
grant select, insert, update on public.jobhunta_discovery_research_preferences to service_role;

create or replace function public.jobhunta_claim_research_workspace()
returns table (owner_id text, run_on date, claimed_until timestamptz)
language sql
set search_path = ''
as $$
  with pending as (
    select j.user_id, min(j.next_run_at) as oldest_job
    from public.jobhunta_discovery_research_jobs j
    where j.stage in ('queued', 'evidence') and j.next_run_at <= now()
      and (j.lease_until is null or j.lease_until <= now())
    group by j.user_id
  ), due as (
    select p.user_id, local_clock.local_now::date as run_on,
      coalesce(s.run_time, time '11:00') as run_time,
      coalesce(s.time_zone, 'Africa/Lagos') as time_zone
    from pending p
    left join public.jobhunta_discovery_research_preferences s on s.user_id = p.user_id
    cross join lateral (select now() at time zone coalesce(s.time_zone, 'Africa/Lagos') as local_now) local_clock
    where coalesce(s.paused, false) = false
      and local_clock.local_now::time >= coalesce(s.run_time, time '11:00')
      and (case when s.runs_on = local_clock.local_now::date then coalesce(s.runs_today, 0) else 0 end) < coalesce(s.daily_limit, 20)
      and (s.lease_until is null or s.lease_until <= now())
    order by p.oldest_job, p.user_id
    limit 1
  ), claimed as (
    insert into public.jobhunta_discovery_research_preferences as preferences (user_id, run_time, time_zone, lease_until)
    select d.user_id, d.run_time, d.time_zone, now() + interval '4 minutes' from due d
    on conflict (user_id) do update set lease_until = excluded.lease_until
    where coalesce(preferences.paused, false) = false
      and (preferences.lease_until is null or preferences.lease_until <= now())
      and (case when preferences.runs_on = (now() at time zone preferences.time_zone)::date then coalesce(preferences.runs_today, 0) else 0 end) < coalesce(preferences.daily_limit, 20)
      and (now() at time zone preferences.time_zone)::time >= preferences.run_time
    returning preferences.user_id, preferences.time_zone, preferences.lease_until
  )
  select c.user_id, (now() at time zone c.time_zone)::date, c.lease_until from claimed c;
$$;

revoke all on function public.jobhunta_claim_research_workspace() from public, anon, authenticated;
grant execute on function public.jobhunta_claim_research_workspace() to service_role;

-- Multi-Platform Discovery Runs, Query History, Website Inspections & Platform Detections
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

create table if not exists public.jobhunta_discovery_query_history (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references public.jobhunta_discovery_runs(id) on delete cascade,
  user_id text not null,
  query text not null,
  provider text not null,
  platform_id text not null default '',
  results_count integer not null default 0,
  verified_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_jobhunta_discovery_query_history_user
  on public.jobhunta_discovery_query_history (user_id, created_at desc);

create table if not exists public.jobhunta_website_inspections (
  id uuid primary key default gen_random_uuid(),
  domain_key text unique not null,
  canonical_url text not null,
  business_name text not null default '',
  page_types jsonb not null default '[]'::jsonb,
  discovered_pages jsonb not null default '[]'::jsonb,
  forms jsonb not null default '[]'::jsonb,
  location_evidence jsonb not null default '{}'::jsonb,
  verification_status text not null default 'unverified',
  relevance_score integer not null default 0,
  inspected_at timestamptz not null default now()
);

create index if not exists idx_jobhunta_website_inspections_domain
  on public.jobhunta_website_inspections (domain_key, inspected_at desc);

create table if not exists public.jobhunta_platform_detections (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid references public.jobhunta_website_inspections(id) on delete cascade,
  domain_key text not null,
  platform_id text not null,
  platform_name text not null,
  category text not null,
  usage_role text not null default 'hosted_website',
  confidence integer not null default 0 check (confidence >= 0 and confidence <= 100),
  is_custom_domain boolean not null default false,
  evidence jsonb not null default '[]'::jsonb,
  detected_at timestamptz not null default now(),
  unique (domain_key, platform_id)
);

create index if not exists idx_jobhunta_platform_detections_lookup
  on public.jobhunta_platform_detections (platform_id, confidence desc);

alter table public.jobhunta_discovery_runs enable row level security;
alter table public.jobhunta_discovery_query_history enable row level security;
alter table public.jobhunta_website_inspections enable row level security;
alter table public.jobhunta_platform_detections enable row level security;
revoke all on public.jobhunta_discovery_runs, public.jobhunta_discovery_query_history, public.jobhunta_website_inspections, public.jobhunta_platform_detections from public, anon, authenticated;
grant select, insert, update, delete on public.jobhunta_discovery_runs, public.jobhunta_discovery_query_history, public.jobhunta_website_inspections, public.jobhunta_platform_detections to service_role;

commit;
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

-- Durable Gmail send intent, also installed by the ordered migration.
create table if not exists public.jobhunta_send_operations (
  id uuid primary key default gen_random_uuid(), user_id text not null, mailbox text not null,
  request_id text not null, payload_hash text not null, recipient text not null,
  lead_id text not null default '', thread_id text not null default '', message_id_header text not null,
  status text not null default 'sending' check (status in ('sending','sent','rejected','unknown','resolved_sent','resolved_not_sent')),
  provider_message_id text not null default '', provider_thread_id text not null default '',
  outcome_code text not null default '', created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), unique (user_id, mailbox, request_id)
);
create index if not exists jobhunta_send_operations_user_status_updated
  on public.jobhunta_send_operations(user_id, status, updated_at desc);
create index if not exists jobhunta_send_operations_pending_recipient
  on public.jobhunta_send_operations(user_id, mailbox, recipient, created_at desc)
  where status in ('sending', 'unknown');
alter table public.jobhunta_send_operations enable row level security;
revoke all on public.jobhunta_send_operations from public, anon, authenticated;
grant select, insert, update, delete on public.jobhunta_send_operations to service_role;

create or replace function public.jobhunta_claim_send_operation(
  p_user_id text, p_mailbox text, p_request_id text, p_payload_hash text,
  p_recipient text, p_lead_id text, p_thread_id text, p_message_id_header text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare inserted_count integer; operation public.jobhunta_send_operations%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(
    p_user_id || ':' || lower(trim(p_mailbox)) || ':' || lower(trim(p_recipient)), 0));
  select * into operation from public.jobhunta_send_operations
    where user_id = p_user_id and mailbox = lower(trim(p_mailbox))
      and recipient = lower(trim(p_recipient)) and request_id <> p_request_id
      and status in ('sending','unknown')
    order by created_at desc limit 1 for update;
  if found then
    return jsonb_build_object('id', operation.id, 'status', operation.status,
      'claimed', false, 'payload_matches', false, 'blocked_by', true,
      'message_id_header', operation.message_id_header,
      'provider_message_id', operation.provider_message_id,
      'provider_thread_id', operation.provider_thread_id, 'outcome_code', operation.outcome_code);
  end if;
  insert into public.jobhunta_send_operations
    (user_id, mailbox, request_id, payload_hash, recipient, lead_id, thread_id, message_id_header)
  values (p_user_id, lower(trim(p_mailbox)), p_request_id, p_payload_hash,
    lower(trim(p_recipient)), p_lead_id, p_thread_id, p_message_id_header)
  on conflict (user_id, mailbox, request_id) do nothing;
  get diagnostics inserted_count = row_count;
  select * into operation from public.jobhunta_send_operations
    where user_id = p_user_id and mailbox = lower(trim(p_mailbox)) and request_id = p_request_id for update;
  return jsonb_build_object('id', operation.id, 'status', operation.status,
    'claimed', inserted_count = 1, 'payload_matches', operation.payload_hash = p_payload_hash,
    'message_id_header', operation.message_id_header, 'provider_message_id', operation.provider_message_id,
    'provider_thread_id', operation.provider_thread_id, 'outcome_code', operation.outcome_code);
end; $$;
revoke all on function public.jobhunta_claim_send_operation(text,text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.jobhunta_claim_send_operation(text,text,text,text,text,text,text,text) to service_role;

create or replace function public.jobhunta_finish_send_operation(
  p_user_id text, p_operation_id uuid, p_status text,
  p_provider_message_id text default '', p_provider_thread_id text default '', p_outcome_code text default ''
) returns boolean language plpgsql security definer set search_path = '' as $$
declare updated_count integer;
begin
  if p_status not in ('sent','rejected','unknown','resolved_sent','resolved_not_sent') then
    raise exception 'Unsupported send operation status';
  end if;
  update public.jobhunta_send_operations set status = p_status,
    provider_message_id = coalesce(p_provider_message_id, ''),
    provider_thread_id = coalesce(p_provider_thread_id, ''), outcome_code = coalesce(p_outcome_code, ''), updated_at = now()
    where id = p_operation_id and user_id = p_user_id
      and (status = 'sending' or (status = 'unknown' and p_status in ('resolved_sent','resolved_not_sent')));
  get diagnostics updated_count = row_count;
  return updated_count = 1;
end; $$;
revoke all on function public.jobhunta_finish_send_operation(text,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.jobhunta_finish_send_operation(text,uuid,text,text,text,text) to service_role;

alter table public.jobhunta_discovery_runs
  add column if not exists background jsonb,
  add column if not exists lease_until timestamptz,
  add column if not exists next_run_at timestamptz;

create index if not exists idx_jobhunta_discovery_background_due
  on public.jobhunta_discovery_runs (next_run_at)
  where background is not null and status in ('queued', 'running');

create or replace function public.jobhunta_save_background_results(
  p_run_id uuid, p_owner text, p_lease timestamptz, p_day text, p_limit integer, p_leads jsonb
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  account public.jobhunta_users%rowtype;
  candidate public.jobhunta_leads%rowtype;
  used integer;
  saved text[] := array[]::text[];
  changed integer;
begin
  perform 1 from public.jobhunta_discovery_runs
    where id = p_run_id and user_id = p_owner and status = 'running'
      and lease_until = p_lease and lease_until > now() and background is not null
    for update;
  if not found then
    raise exception 'Background search lease no longer belongs to this worker';
  end if;

  select * into strict account from public.jobhunta_users where id = p_owner::uuid for update;
  used := case when account.usage_date = p_day then greatest(0, account.results_today) else 0 end;

  for candidate in select * from jsonb_populate_recordset(null::public.jobhunta_leads, p_leads)
  loop
    exit when p_limit is not null and used >= p_limit;
    if candidate.user_id is distinct from p_owner or left(candidate.id, length(p_owner) + 1) is distinct from p_owner || ':' then
      raise exception 'Background result owner does not match the run';
    end if;
    insert into public.jobhunta_leads select candidate.*
      on conflict (id) do nothing;
    get diagnostics changed = row_count;
    if changed = 1 then
      used := used + 1;
      saved := array_append(saved, candidate.id);
    end if;
  end loop;

  if cardinality(saved) > 0 then
    update public.jobhunta_users set
      searches_today = case when usage_date = p_day then searches_today else 0 end,
      emails_today = case when usage_date = p_day then emails_today else 0 end,
      usage_date = p_day,
      results_today = used
    where id = account.id;
    update public.jobhunta_discovery_runs set
      background = jsonb_set(background, '{savedCount}', to_jsonb(
        coalesce((background ->> 'savedCount')::integer, 0) + cardinality(saved)
      )),
      updated_at = now()
    where id = p_run_id;
  end if;

  return jsonb_build_object('ids', saved, 'limited', p_limit is not null and used >= p_limit);
end;
$$;

revoke all on function public.jobhunta_save_background_results(uuid,text,timestamptz,text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.jobhunta_save_background_results(uuid,text,timestamptz,text,integer,jsonb) to service_role;

create table if not exists public.jobhunta_discovery_notification_scheduler (
  id text primary key,
  lease_until timestamptz not null default '-infinity'
);

alter table public.jobhunta_discovery_notification_scheduler enable row level security;
revoke all on public.jobhunta_discovery_notification_scheduler from public, anon, authenticated;
grant select, update on public.jobhunta_discovery_notification_scheduler to service_role;

insert into public.jobhunta_discovery_notification_scheduler (id)
values ('global') on conflict (id) do nothing;
