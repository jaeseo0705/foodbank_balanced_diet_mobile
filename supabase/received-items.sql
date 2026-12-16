-- Supabase SQL Editor에서 한 번 실행합니다. 같은 SQL을 다시 실행해도 됩니다.
-- 먼저 distribution-plan.sql이 실행되어 있어야 합니다. 접수·제공·재고 수량과 배분안은 바꾸지 않습니다.
-- 앱의 '맞춤 식단'에서 확인한, 식단을 요청한 이용자가 실제로 받은 물품을 배분안별로 저장합니다.
-- 물품이 0개인 기록은 '식단을 요청했지만 받은 물품은 아직 확인하지 않음'을 뜻합니다.
begin;

create table if not exists public.fms_received_items (
  user_id uuid not null,
  plan_id uuid not null,
  recipient_id text not null,
  items jsonb not null,
  revision bigint not null check (revision > 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, plan_id, recipient_id),
  -- Deleting a plan also deletes what was confirmed from it.
  foreign key (user_id, plan_id) references public.fms_distribution_plans(user_id, id) on delete cascade
);
alter table public.fms_received_items enable row level security;
-- Only the owner-scoped RPCs below can read/write this table. No client table access.
revoke all on public.fms_received_items from public, anon, authenticated;

-- Supported recipients only. Nothing but the ID and name leaves the server, plus the
-- birth date when two people on the list share a name.
create or replace function public.fms_meal_recipients(p_document jsonb)
returns table(id text, name text, note text) language sql stable set search_path = '' as $$
  with people as (
    select u.item ->> 'id' as id, btrim(coalesce(u.item ->> 'name','')) as name, coalesce(u.item ->> 'birthDate','') as born
    from jsonb_array_elements(case when jsonb_typeof(p_document #> '{records,collections,users}') = 'array'
      then p_document #> '{records,collections,users}' else '[]'::jsonb end) as u(item)
    where length(coalesce(u.item ->> 'id','')) between 1 and 200 and btrim(coalesce(u.item ->> 'name','')) <> ''
      and coalesce(u.item ->> 'status','지원') = '지원' and coalesce(u.item ->> 'anonymized','false') <> 'true'
      and (coalesce(u.item ->> 'endDate','') = '' or u.item ->> 'endDate' >= to_char(now() at time zone 'Asia/Seoul','YYYY-MM-DD'))
  )
  select p.id, p.name, case when count(*) over (partition by p.name) > 1 then p.born else '' end from people p;
$$;

create or replace function public.fms_received_items(p_plan_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  document jsonb;
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  select s.payload into document from public.fms_states s where s.user_id = owner_id;
  -- A recipient deleted or anonymized in FMS must not leave a record behind here.
  if jsonb_typeof(document #> '{records,collections,users}') = 'array' then
    delete from public.fms_received_items r where r.user_id = owner_id and not exists (
      select 1 from jsonb_array_elements(document #> '{records,collections,users}') as u(item)
      where u.item ->> 'id' = r.recipient_id and coalesce(u.item ->> 'anonymized','false') <> 'true');
  end if;
  return jsonb_build_object(
    'recipients',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'note',p.note) order by p.name,p.note,p.id)
      from public.fms_meal_recipients(document) p),'[]'::jsonb),
    'received',coalesce((select jsonb_agg(jsonb_build_object('recipientId',r.recipient_id,'revision',r.revision,'items',r.items,'updatedAt',r.updated_at))
      from public.fms_received_items r where r.user_id = owner_id and r.plan_id = p_plan_id),'[]'::jsonb));
end;
$$;

create or replace function public.fms_save_received_items(
  p_plan_id uuid, p_recipient_id text, p_expected_revision bigint, p_items jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  document jsonb;
  item jsonb;
  part jsonb;
  reference jsonb;
  text_key text;
  used_ids text[] := array[]::text[];
  total numeric;
  previous_revision bigint;
  next_revision bigint;
  saved_at timestamptz := now();
  number_text constant text := '^[0-9]{1,12}(\.[0-9]{1,6})?$';
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_plan_id is null or length(coalesce(p_recipient_id,'')) not between 1 and 200
     or p_expected_revision is null or p_expected_revision < 0 or p_expected_revision >= 9007199254740991
     or p_items is null or jsonb_typeof(p_items) is distinct from 'array' or octet_length(p_items::text) > 524288 then
    raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) not between 0 and 50 then
    raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
  end if;
  for item in select e.item from jsonb_array_elements(p_items) as e(item) loop
    if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(item -> 'actual') is distinct from 'array' then
      raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
    end if;
    foreach text_key in array array['productId','name','unit','quantity'] loop
      if jsonb_typeof(item -> text_key) is distinct from 'string' or length(item ->> text_key) > 300 then
        raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
      end if;
    end loop;
    if length(item ->> 'productId') not between 1 and 200 or (item ->> 'productId') = any(used_ids)
       or (item ->> 'quantity') !~ number_text or jsonb_array_length(item -> 'actual') > 20 then
      raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
    end if;
    if (item ->> 'quantity')::numeric <= 0 then
      raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
    end if;
    used_ids := array_append(used_ids,item ->> 'productId');
    total := 0;
    for part in select e.item from jsonb_array_elements(item -> 'actual') as e(item) loop
      if jsonb_typeof(part) is distinct from 'object' or not (part ? 'reference') then
        raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
      end if;
      foreach text_key in array array['id','name','quantity','weightG'] loop
        if jsonb_typeof(part -> text_key) is distinct from 'string' then
          raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
        end if;
      end loop;
      if length(part ->> 'id') not between 1 and 100 or length(btrim(part ->> 'name')) not between 1 and 100
         or (part ->> 'quantity') !~ number_text or (part ->> 'weightG' <> '' and (part ->> 'weightG') !~ number_text) then
        raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
      end if;
      if (part ->> 'quantity')::numeric <= 0 then
        raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
      end if;
      total := total + (part ->> 'quantity')::numeric;
      reference := part -> 'reference';
      if reference <> 'null'::jsonb then
        if jsonb_typeof(reference) is distinct from 'object' or jsonb_typeof(reference -> 'raw_values') is distinct from 'object'
           or jsonb_typeof(reference #> '{headers,rows}') is distinct from 'object' then
          raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
        end if;
        foreach text_key in array array['source_key','record_key','name','category','manufacturer','basis','title','publisher','version'] loop
          if jsonb_typeof(reference -> text_key) is distinct from 'string' then
            raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
          end if;
        end loop;
      end if;
    end loop;
    if total > (item ->> 'quantity')::numeric then
      raise exception 'FMS_RECEIVED_INVALID' using errcode = '22023';
    end if;
  end loop;
  -- Lock the workspace row first so that two first saves for one person are serialized.
  select s.payload into document from public.fms_states s where s.user_id = owner_id for update;
  if not found then
    raise exception 'FMS_WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not exists(select 1 from public.fms_distribution_plans p where p.user_id = owner_id and p.id = p_plan_id) then
    raise exception 'FMS_PLAN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not exists(select 1 from public.fms_meal_recipients(document) p where p.id = p_recipient_id) then
    raise exception 'FMS_RECIPIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  select r.revision into previous_revision from public.fms_received_items r
    where r.user_id = owner_id and r.plan_id = p_plan_id and r.recipient_id = p_recipient_id;
  if coalesce(previous_revision,0) <> p_expected_revision then
    raise exception 'FMS_RECEIVED_REVISION_CONFLICT' using errcode = '40001';
  end if;
  next_revision := p_expected_revision + 1;
  insert into public.fms_received_items(user_id,plan_id,recipient_id,items,revision,updated_at)
    values(owner_id,p_plan_id,p_recipient_id,p_items,next_revision,saved_at)
    on conflict(user_id,plan_id,recipient_id) do update
      set items = excluded.items, revision = excluded.revision, updated_at = excluded.updated_at;
  return jsonb_build_object('revision',next_revision,'updated_at',saved_at);
end;
$$;

create or replace function public.fms_delete_received_items(p_plan_id uuid, p_recipient_id text, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  delete from public.fms_received_items r
    where r.user_id = owner_id and r.plan_id = p_plan_id and r.recipient_id = p_recipient_id and r.revision = p_expected_revision;
  if not found then
    raise exception 'FMS_RECEIVED_REVISION_CONFLICT' using errcode = '40001';
  end if;
  return jsonb_build_object('deleted',true);
end;
$$;

revoke all on function public.fms_meal_recipients(jsonb) from public, anon, authenticated;
revoke all on function public.fms_received_items(uuid) from public, anon, authenticated;
revoke all on function public.fms_save_received_items(uuid,text,bigint,jsonb) from public, anon, authenticated;
revoke all on function public.fms_delete_received_items(uuid,text,bigint) from public, anon, authenticated;
grant execute on function public.fms_received_items(uuid) to authenticated;
grant execute on function public.fms_save_received_items(uuid,text,bigint,jsonb) to authenticated;
grant execute on function public.fms_delete_received_items(uuid,text,bigint) to authenticated;
notify pgrst, 'reload schema';
commit;
