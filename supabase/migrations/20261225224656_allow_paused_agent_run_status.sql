-- Match the run status constraint to the pause/resume behavior in the Agent Studio app.
alter table public.jobhunta_discovery_agent_runs
  drop constraint if exists jobhunta_discovery_agent_runs_status_check;

alter table public.jobhunta_discovery_agent_runs
  add constraint jobhunta_discovery_agent_runs_status_check
  check (status in ('queued', 'running', 'paused', 'complete', 'failed', 'cancelled'));
