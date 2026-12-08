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
create index if not exists idx_jobhunta_leads_user_id on public.jobhunta_leads (user_id, updated_at desc);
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

create index if not exists idx_jobhunta_discovery_runs_user
  on public.jobhunta_discovery_runs (user_id, created_at desc);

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
