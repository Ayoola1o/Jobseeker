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
  select * into operation
    from public.jobhunta_send_operations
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
    'id', operation.id, 'status', operation.status, 'claimed', inserted_count = 1,
    'payload_matches', operation.payload_hash = p_payload_hash,
    'message_id_header', operation.message_id_header,
    'provider_message_id', operation.provider_message_id,
    'provider_thread_id', operation.provider_thread_id, 'outcome_code', operation.outcome_code);
end;
$$;
revoke all on function public.jobhunta_claim_send_operation(text,text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.jobhunta_claim_send_operation(text,text,text,text,text,text,text,text) to service_role;
