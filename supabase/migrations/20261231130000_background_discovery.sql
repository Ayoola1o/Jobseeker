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
