create role yosseling_relay_executor nologin noinherit nobypassrls;
grant yosseling_relay_executor to postgres;
grant usage on schema public, extensions to yosseling_relay_executor;
grant select,insert,update,delete on public.yosseling_ai_relay_heartbeat,public.yosseling_ai_relay_jobs,public.yosseling_ai_relay_parts to yosseling_relay_executor;
create policy relay_executor_heartbeat on public.yosseling_ai_relay_heartbeat for all to yosseling_relay_executor using (true) with check (true);
create policy relay_executor_jobs on public.yosseling_ai_relay_jobs for all to yosseling_relay_executor using (true) with check (true);
create policy relay_executor_parts on public.yosseling_ai_relay_parts for all to yosseling_relay_executor using (true) with check (true);

create schema yosseling_relay_internal;
revoke all on schema yosseling_relay_internal from public;
grant usage on schema yosseling_relay_internal to yosseling_relay_executor, anon;
create table yosseling_relay_internal.credential (id text primary key check (id='server'), secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'));
revoke all on yosseling_relay_internal.credential from public,anon,authenticated;
grant select on yosseling_relay_internal.credential to yosseling_relay_executor;

create function yosseling_relay_internal.rpc(action text, args jsonb, secret text)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare out_json jsonb;
 job_id_value uuid;
 lease_value uuid;
 index_value int;
 parts_value int;
 status_value int;
 content_type_value text;
begin
 -- Independent 256-bit server secret: no Supabase service-role key or caller-supplied SQL.
 if secret is null or secret !~ '^[0-9a-f]{64}$' or not exists (
  select 1 from yosseling_relay_internal.credential as c where c.id='server'
    and c.secret_hash=encode(extensions.digest(secret,'sha256'),'hex')
 ) then raise exception 'Unauthorized relay' using errcode='42501'; end if;
 if args is null or jsonb_typeof(args) <> 'object' then raise exception 'Invalid relay arguments' using errcode='22023'; end if;
 if action in ('claim','check_claim','insert_part','list_parts','complete','insert_job','get_job','get_part','delete_job') then
   if coalesce(args->>'id','') !~ '^[0-9a-fA-F-]{36}$' then raise exception 'Invalid job' using errcode='22023'; end if;
   job_id_value := (args->>'id')::uuid;
 end if;
 if action in ('claim','check_claim','insert_part','list_parts','complete') then
   if coalesce(args->>'leaseId','') !~ '^[0-9a-fA-F-]{36}$' then raise exception 'Invalid lease' using errcode='22023'; end if;
   lease_value := (args->>'leaseId')::uuid;
 end if;
 if action in ('insert_part','get_part') then
   index_value := (args->>'index')::int;
   if index_value is null or index_value not between 0 and 15 then raise exception 'Invalid part index' using errcode='22023'; end if;
 end if;

 case action
 when 'heartbeat' then
  insert into public.yosseling_ai_relay_heartbeat(id,seen_at) values ('pc',now()) on conflict(id) do update set seen_at=excluded.seen_at;
  return '[]'::jsonb;
 when 'get_heartbeat' then
  select jsonb_agg(to_jsonb(x)) into out_json from (select seen_at from public.yosseling_ai_relay_heartbeat where id='pc') x;
 when 'cleanup' then
  delete from public.yosseling_ai_relay_jobs where expires_at<=now(); return '[]'::jsonb;
 when 'peek' then
  select jsonb_agg(to_jsonb(x)) into out_json from (select id from public.yosseling_ai_relay_jobs where state='pending' and expires_at>now() order by created_at limit 1) x;
 when 'claim' then
  with x as (update public.yosseling_ai_relay_jobs set state='claimed',lease_id=lease_value where id=job_id_value and state='pending' and expires_at>now() returning id,path,request_cipher,lease_id)
  select jsonb_agg(to_jsonb(x)) into out_json from x;
 when 'check_claim' then
  select jsonb_agg(to_jsonb(x)) into out_json from (select id,path from public.yosseling_ai_relay_jobs where id=job_id_value and lease_id=lease_value and state='claimed' and expires_at>now()) x;
 when 'insert_part' then
  if octet_length(coalesce(args->>'cipher','')) not between 38 and 3000000 then raise exception 'Invalid encrypted part' using errcode='22023'; end if;
  with x as (insert into public.yosseling_ai_relay_parts(job_id,part_index,cipher)
    select id,index_value,args->>'cipher' from public.yosseling_ai_relay_jobs where id=job_id_value and lease_id=lease_value and state='claimed' and expires_at>now()
    on conflict(job_id,part_index) do nothing returning job_id as id)
  select jsonb_agg(to_jsonb(x)) into out_json from x;
 when 'list_parts' then
  select jsonb_agg(to_jsonb(x) order by x.part_index) into out_json from (select p.part_index from public.yosseling_ai_relay_parts p join public.yosseling_ai_relay_jobs j on j.id=p.job_id where j.id=job_id_value and j.lease_id=lease_value and j.state='claimed' and j.expires_at>now()) x;
 when 'complete' then
  status_value := (args->>'status')::int; parts_value := (args->>'parts')::int; content_type_value := args->>'contentType';
  if status_value is null or (status_value<>200 and status_value not between 400 and 599) or parts_value is null or parts_value not between 1 and 16
     or content_type_value is null or octet_length(content_type_value)>160 then raise exception 'Invalid relay completion' using errcode='22023'; end if;
  with x as (update public.yosseling_ai_relay_jobs j set state='done',response_status=status_value,response_type=content_type_value,response_parts=parts_value
    where j.id=job_id_value and j.lease_id=lease_value and j.state='claimed' and j.expires_at>now()
      and (select count(*)=parts_value and min(p.part_index)=0 and max(p.part_index)=parts_value-1 from public.yosseling_ai_relay_parts p where p.job_id=j.id)
    returning j.id)
  select jsonb_agg(to_jsonb(x)) into out_json from x;
 when 'insert_job' then
  with x as (insert into public.yosseling_ai_relay_jobs(id,path,request_cipher,expires_at) values(job_id_value,args->>'path',args->>'requestCipher',least((args->>'expiresAt')::timestamptz,now()+interval '2 minutes')) returning id)
  select jsonb_agg(to_jsonb(x)) into out_json from x;
 when 'get_job' then
  select jsonb_agg(to_jsonb(x)) into out_json from (select id,path,state,response_status,response_type,response_parts from public.yosseling_ai_relay_jobs where id=job_id_value and expires_at>now()) x;
 when 'get_part' then
  select jsonb_agg(to_jsonb(x)) into out_json from (select p.part_index,p.cipher from public.yosseling_ai_relay_parts p join public.yosseling_ai_relay_jobs j on j.id=p.job_id where j.id=job_id_value and p.part_index=index_value and j.state='done' and j.expires_at>now()) x;
 when 'delete_job' then
  delete from public.yosseling_ai_relay_jobs where id=job_id_value; return '[]'::jsonb;
 else raise exception 'Invalid relay operation' using errcode='22023';
 end case;
 return coalesce(out_json,'[]'::jsonb);
end
$body$;
grant create on schema yosseling_relay_internal to yosseling_relay_executor;
alter function yosseling_relay_internal.rpc(text,jsonb,text) owner to yosseling_relay_executor;
revoke create on schema yosseling_relay_internal from yosseling_relay_executor;
revoke all on function yosseling_relay_internal.rpc(text,jsonb,text) from public,authenticated;
grant execute on function yosseling_relay_internal.rpc(text,jsonb,text) to anon;

create function public.yosseling_ai_relay_rpc(action text,args jsonb,secret text)
returns jsonb language sql security invoker set search_path='' as $wrapper$
 select yosseling_relay_internal.rpc(action,args,secret)
$wrapper$;
revoke all on function public.yosseling_ai_relay_rpc(text,jsonb,text) from public,authenticated;
grant execute on function public.yosseling_ai_relay_rpc(text,jsonb,text) to anon;