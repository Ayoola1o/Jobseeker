create table if not exists public.jobhunta_discovery_notification_scheduler (
  id text primary key,
  lease_until timestamptz not null default '-infinity'
);

alter table public.jobhunta_discovery_notification_scheduler enable row level security;
revoke all on public.jobhunta_discovery_notification_scheduler from public, anon, authenticated;
grant select, update on public.jobhunta_discovery_notification_scheduler to service_role;

insert into public.jobhunta_discovery_notification_scheduler (id)
values ('global') on conflict (id) do nothing;
