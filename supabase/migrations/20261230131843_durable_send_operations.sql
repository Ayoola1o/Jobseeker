-- Keep Gmail send intent across serverless instances and restarts.
create table if not exists public.jobhunta_send_operations (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  mailbox text not null,
  request_id text not null,
  payload_hash text not null,
  recipient text not null,
  lead_id text not null default '',
  thread_id text not null default '',
  message_id_header text not null,
  status text not null default 'sending'
    check (status in ('sending','sent','rejected','unknown','resolved_sent','resolved_not_sent')),
  provider_message_id text not null default '',
  provider_thread_id text not null default '',
  outcome_code text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, mailbox, request_id)
);

create index if not exists jobhunta_send_operations_user_status_updated
  on public.jobhunta_send_operations(user_id, status, updated_at desc);

alter table public.jobhunta_send_operations enable row level security;
revoke all on public.jobhunta_send_operations from public, anon, authenticated;
grant select, insert, update, delete on public.jobhunta_send_operations to service_role;

create or replace function public.jobhunta_claim_send_operation(
  p_user_id text, p_mailbox text, p_request_id text, p_payload_hash text,
  p_recipient text, p_lead_id text, p_thread_id text, p_message_id_header text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  inserted_count integer;
  operation public.jobhunta_send_operations%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(
    p_user_id || ':' || lower(trim(p_mailbox)) || ':' || lower(trim(p_recipient)), 0));
  select * into operation from public.jobhunta_send_operations
   where user_id = p_user_id and mailbox = lower(trim(p_mailbox))
     and recipient = lower(trim(p_recipient)) and request_id <> p_request_id
     and status in ('sending','unknown')
   order by created_at desc limit 1 for update;
  if found then
    return jsonb_build_object(
      'id', operation.id, 'status', operation.status, 'claimed', false,
      'payload_matches', false, 'blocked_by', true,
      'message_id_header', operation.message_id_header,
      'provider_message_id', operation.provider_message_id,
      'provider_thread_id', operation.provider_thread_id,
      'outcome_code', operation.outcome_code);
  end if;

  insert into public.jobhunta_send_operations
    (user_id, mailbox, request_id, payload_hash, recipient, lead_id, thread_id, message_id_header)
  values
    (p_user_id, lower(trim(p_mailbox)), p_request_id, p_payload_hash,
     lower(trim(p_recipient)), p_lead_id, p_thread_id, p_message_id_header)
  on conflict (user_id, mailbox, request_id) do nothing;
  get diagnostics inserted_count = row_count;

  select * into operation
    from public.jobhunta_send_operations
   where user_id = p_user_id and mailbox = lower(trim(p_mailbox)) and request_id = p_request_id
   for update;

  return jsonb_build_object(
    'id', operation.id,
    'status', operation.status,
    'claimed', inserted_count = 1,
    'payload_matches', operation.payload_hash = p_payload_hash,
    'message_id_header', operation.message_id_header,
    'provider_message_id', operation.provider_message_id,
    'provider_thread_id', operation.provider_thread_id,
    'outcome_code', operation.outcome_code
  );
end;
$$;
revoke all on function public.jobhunta_claim_send_operation(text,text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.jobhunta_claim_send_operation(text,text,text,text,text,text,text,text) to service_role;

create or replace function public.jobhunta_finish_send_operation(
  p_user_id text, p_operation_id uuid, p_status text,
  p_provider_message_id text default '', p_provider_thread_id text default '', p_outcome_code text default ''
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare updated_count integer;
begin
  if p_status not in ('sent','rejected','unknown','resolved_sent','resolved_not_sent') then
    raise exception 'Unsupported send operation status';
  end if;
  update public.jobhunta_send_operations
     set status = p_status,
         provider_message_id = coalesce(p_provider_message_id, ''),
         provider_thread_id = coalesce(p_provider_thread_id, ''),
         outcome_code = coalesce(p_outcome_code, ''),
         updated_at = now()
   where id = p_operation_id and user_id = p_user_id
     and (status = 'sending' or (status = 'unknown' and p_status in ('resolved_sent','resolved_not_sent')));
  get diagnostics updated_count = row_count;
  return updated_count = 1;
end;
$$;
revoke all on function public.jobhunta_finish_send_operation(text,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.jobhunta_finish_send_operation(text,uuid,text,text,text,text) to service_role;
