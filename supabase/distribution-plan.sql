-- Supabase SQL Editor에서 한 번 실행합니다. 같은 SQL을 다시 실행해도 됩니다.
-- 기존 FMS 설정(public.fms_states)이 필요합니다. 접수·제공·재고 수량은 바꾸지 않습니다.
-- 앱의 '배분' 화면에서 만든 배분안(배분일, 물품, 1인당 수량)을 계정별로 저장합니다.
begin;

create table if not exists public.fms_distribution_plans (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  plan_date date not null,
  items jsonb not null,
  revision bigint not null check (revision > 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.fms_distribution_plans enable row level security;
-- Only the owner-scoped RPCs below can read/write this table. No client table access.
revoke all on public.fms_distribution_plans from public, anon, authenticated;

create or replace function public.fms_list_distribution_plans()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'revision',p.revision,
      'date',to_char(p.plan_date,'YYYY-MM-DD'),'items',p.items,'updatedAt',p.updated_at)
      order by p.plan_date desc, p.updated_at desc)
    from public.fms_distribution_plans p where p.user_id = owner_id),'[]'::jsonb);
end;
$$;

create or replace function public.fms_save_distribution_plan(
  p_plan_id uuid, p_expected_revision bigint, p_plan_date text, p_items jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  item jsonb;
  text_key text;
  used_ids text[] := array[]::text[];
  day date;
  previous_revision bigint;
  next_revision bigint;
  saved_at timestamptz := now();
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_plan_id is null or p_expected_revision is null or p_expected_revision < 0
     or p_expected_revision >= 9007199254740991
     or p_plan_date is null or p_plan_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or p_items is null or jsonb_typeof(p_items) is distinct from 'array'
     or octet_length(p_items::text) > 65536 then
    raise exception 'FMS_PLAN_INVALID' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'FMS_PLAN_INVALID' using errcode = '22023';
  end if;
  begin
    day := p_plan_date::date;
  exception when others then
    raise exception 'FMS_PLAN_INVALID' using errcode = '22023';
  end;
  for item in select e.item from jsonb_array_elements(p_items) as e(item) loop
    if jsonb_typeof(item) is distinct from 'object' then
      raise exception 'FMS_PLAN_INVALID' using errcode = '22023';
    end if;
    foreach text_key in array array['productId','name','unit','quantity','expiryDate','deadlineType'] loop
      if jsonb_typeof(item -> text_key) is distinct from 'string' or length(item ->> text_key) > 300 then
        raise exception 'FMS_PLAN_INVALID' using errcode = '22023';
      end if;
    end loop;
    if length(item ->> 'productId') not between 1 and 200 or (item ->> 'productId') = any(used_ids)
       or (item ->> 'quantity') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$'
       or (item ->> 'expiryDate') !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$' then
      raise exception 'FMS_PLAN_INVALID' using errcode = '22023';
    end if;
    if (item ->> 'quantity')::numeric <= 0 then
      raise exception 'FMS_PLAN_INVALID' using errcode = '22023';
    end if;
    used_ids := array_append(used_ids,item ->> 'productId');
  end loop;
  -- Lock the workspace row first so that two first saves of one plan are serialized.
  perform 1 from public.fms_states s where s.user_id = owner_id for update;
  if not found then
    raise exception 'FMS_WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select p.revision into previous_revision from public.fms_distribution_plans p
    where p.user_id = owner_id and p.id = p_plan_id;
  if coalesce(previous_revision,0) <> p_expected_revision then
    raise exception 'FMS_PLAN_REVISION_CONFLICT' using errcode = '40001';
  end if;
  next_revision := p_expected_revision + 1;
  insert into public.fms_distribution_plans(user_id,id,plan_date,items,revision,updated_at)
    values(owner_id,p_plan_id,day,p_items,next_revision,saved_at)
    on conflict(user_id,id) do update
      set plan_date = excluded.plan_date, items = excluded.items,
          revision = excluded.revision, updated_at = excluded.updated_at;
  return jsonb_build_object('revision',next_revision,'updated_at',saved_at);
end;
$$;

create or replace function public.fms_delete_distribution_plan(p_plan_id uuid, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  removed uuid;
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  delete from public.fms_distribution_plans p
    where p.user_id = owner_id and p.id = p_plan_id and p.revision = p_expected_revision
    returning p.id into removed;
  if removed is null then
    raise exception 'FMS_PLAN_REVISION_CONFLICT' using errcode = '40001';
  end if;
  return jsonb_build_object('deleted',removed);
end;
$$;

revoke all on function public.fms_list_distribution_plans() from public, anon, authenticated;
revoke all on function public.fms_save_distribution_plan(uuid,bigint,text,jsonb) from public, anon, authenticated;
revoke all on function public.fms_delete_distribution_plan(uuid,bigint) from public, anon, authenticated;
grant execute on function public.fms_list_distribution_plans() to authenticated;
grant execute on function public.fms_save_distribution_plan(uuid,bigint,text,jsonb) to authenticated;
grant execute on function public.fms_delete_distribution_plan(uuid,bigint) to authenticated;
notify pgrst, 'reload schema';
commit;
