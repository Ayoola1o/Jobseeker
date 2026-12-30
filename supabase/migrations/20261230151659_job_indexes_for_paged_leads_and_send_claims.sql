create index if not exists idx_jobhunta_leads_user_updated_id
  on public.jobhunta_leads (user_id, updated_at desc, id desc);
drop index if exists public.idx_jobhunta_leads_user_id;

create index if not exists jobhunta_send_operations_pending_recipient
  on public.jobhunta_send_operations (user_id, mailbox, recipient, created_at desc)
  where status in ('sending', 'unknown');

drop index if exists public.jobhunta_agent_runs_due;