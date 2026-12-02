-- Supabase SQL Editor에서 한 번 실행합니다. 같은 SQL을 다시 실행해도 됩니다.
-- 기존 FMS 설정(public.fms_states)이 필요합니다. 접수·제공·재고 수량은 바꾸지 않습니다.
-- 혼합 물품의 공통 영양정보 등록 제외 설정과 개인별 식단 준비 기록을 저장합니다.
begin;

create table if not exists public.fms_meal_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  provision_id text not null,
  revision bigint not null check (revision > 0),
  details jsonb not null,
  context_token text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, provision_id)
);
alter table public.fms_meal_requests add column if not exists context_token text not null default '';
alter table public.fms_meal_requests enable row level security;
-- Only the owner-scoped RPCs below can read/write this table. No client table access.
revoke all on public.fms_meal_requests from public, anon, authenticated;

create or replace function public.fms_set_product_nutrition_mode(
  p_product_id text, p_expected_policy_revision bigint, p_mode text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  document jsonb;
  product jsonb;
  product_path text[];
  product_position bigint;
  matches bigint;
  previous_revision bigint;
  next_revision bigint;
  state_revision bigint;
  saved_at timestamptz := now();
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_product_id is null or length(p_product_id) not between 1 and 200
     or p_expected_policy_revision is null or p_expected_policy_revision < 0
     or p_expected_policy_revision >= 9007199254740991
     or p_mode is null or p_mode not in ('individual','mixed') then
    raise exception 'FMS_NUTRITION_MODE_INVALID' using errcode = '22023';
  end if;
  select s.payload into document from public.fms_states s
    where s.user_id = owner_id for update;
  if not found then
    raise exception 'FMS_WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if jsonb_typeof(document #> '{records,collections,products}') is distinct from 'array' then
    raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
  end if;
  select count(*), min(e.ord) into matches, product_position
    from jsonb_array_elements(document #> '{records,collections,products}') with ordinality as e(item,ord)
    where e.item ->> 'id' = p_product_id;
  if matches = 0 then
    raise exception 'FMS_PRODUCT_NOT_FOUND' using errcode = 'P0002';
  elsif matches <> 1 then
    raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
  end if;
  product_path := array['records','collections','products',(product_position-1)::text];
  product := document #> product_path;
  if not (product ? 'nutritionPolicyRevision') then
    previous_revision := 0;
  elsif jsonb_typeof(product -> 'nutritionPolicyRevision') = 'number'
       and (product ->> 'nutritionPolicyRevision') ~ '^[0-9]{1,16}$' then
    previous_revision := (product ->> 'nutritionPolicyRevision')::bigint;
  else
    raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
  end if;
  if previous_revision <> p_expected_policy_revision then
    raise exception 'FMS_NUTRITION_POLICY_REVISION_CONFLICT' using errcode = '40001';
  end if;
  next_revision := previous_revision + 1;
  -- Keep nutrition and nutritionRevision untouched. Web whole-document saves see a
  -- new workspace revision and cannot silently overwrite this mobile setting.
  product := product || jsonb_build_object('nutritionRegistrationMode',p_mode,
    'nutritionPolicyRevision',next_revision);
  update public.fms_states s
    set payload = jsonb_set(document,product_path,product,false),
        revision = s.revision + 1, updated_at = saved_at
    where s.user_id = owner_id returning s.revision into state_revision;
  return jsonb_build_object('nutrition_policy_revision',next_revision,
    'state_revision',state_revision,'saved_at',saved_at);
end;
$$;

create or replace function public.fms_meal_contexts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  document jsonb;
  provision jsonb;
  line jsonb;
  product jsonb;
  request jsonb;
  items jsonb;
  result jsonb := '[]'::jsonb;
  matches bigint;
  line_number bigint;
  quantity text;
  allocation_token text;
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  select s.payload into document from public.fms_states s where s.user_id = owner_id;
  if not found then return result; end if;
  if jsonb_typeof(document #> '{records,collections,products}') is distinct from 'array'
     or jsonb_typeof(document #> '{records,collections,provisions}') is distinct from 'array' then
    raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
  end if;
  -- Facilities are aggregate allocations: do not treat them as one person's food.
  -- Registered/unconfirmed, cancelled and removed provisions never become meal contexts.
  for provision in select e.item from jsonb_array_elements(document #> '{records,collections,provisions}') as e(item)
    where e.item ->> 'status' = '확정' and coalesce(e.item ->> 'userId','') <> ''
      and coalesce(e.item ->> 'facilityId','') = ''
    order by e.item ->> 'date' desc, e.item ->> 'id'
  loop
    if length(coalesce(provision ->> 'id','')) not between 1 and 200
       or jsonb_typeof(provision -> 'items') is distinct from 'array' then
      raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
    end if;
    select count(*) into matches
      from jsonb_array_elements(document #> '{records,collections,provisions}') as p(item)
      where p.item ->> 'id' = provision ->> 'id';
    if matches <> 1 then
      raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
    end if;
    items := '[]'::jsonb;
    for line, line_number in select e.item, e.ord - 1
      from jsonb_array_elements(provision -> 'items') with ordinality as e(item,ord)
    loop
      if jsonb_typeof(line) is distinct from 'object' then
        raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
      end if;
      select count(*) into matches
        from jsonb_array_elements(document #> '{records,collections,products}') as p(item)
        where p.item ->> 'id' = line ->> 'productId';
      if matches <> 1 then
        raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
      end if;
      select p.item into product
        from jsonb_array_elements(document #> '{records,collections,products}') as p(item)
        where p.item ->> 'id' = line ->> 'productId';
      quantity := line ->> 'quantity';
      if quantity is null or quantity !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
        raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
      end if;
      if quantity::numeric <= 0 then
        raise exception 'FMS_INVALID_DOCUMENT' using errcode = '22023';
      end if;
      items := items || jsonb_build_array(jsonb_build_object(
        'lineKey',line_number::text,'productId',product ->> 'id',
        'name',coalesce(line ->> 'productName',product ->> 'name',''),
        'unit',coalesce(product ->> 'unit',''),'quantity',quantity,
        'mixed',coalesce(product ->> 'nutritionRegistrationMode','individual') = 'mixed'));
    end loop;
    -- Bind request detail to this precise allocation and its product units/modes.
    -- Changes to unrelated stock/products do not invalidate a person's preparation.
    -- This is an optimistic-concurrency fingerprint, not an authorization token.
    allocation_token := md5(provision::text || items::text);
    request := null;
    select jsonb_build_object('revision',r.revision,
      'details',case when r.context_token = allocation_token then r.details
        else '{"schemaVersion":1,"portions":[]}'::jsonb end,
      'updatedAt',r.updated_at,'contextChanged',r.context_token <> allocation_token)
      into request from public.fms_meal_requests r
      where r.user_id = owner_id and r.provision_id = provision ->> 'id';
    result := result || jsonb_build_array(jsonb_build_object(
      'provisionId',provision ->> 'id','date',coalesce(provision ->> 'date',''),
      'recipientName',coalesce(provision ->> 'recipientName',''),
      'contextToken',allocation_token,'items',items,'request',request));
  end loop;
  return result;
end;
$$;

drop function if exists public.fms_save_meal_request(text,bigint,jsonb);
create or replace function public.fms_save_meal_request(
  p_provision_id text, p_expected_revision bigint, p_details jsonb, p_context_token text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  context jsonb;
  portion jsonb;
  line jsonb;
  reference jsonb;
  header_row jsonb;
  required_key text;
  used_ids text[] := array[]::text[];
  quantity text;
  weight text;
  matches bigint;
  previous_revision bigint;
  next_revision bigint;
  saved_at timestamptz := now();
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_provision_id is null or length(p_provision_id) not between 1 and 200
     or p_expected_revision is null or p_expected_revision < 0
     or p_expected_revision >= 9007199254740991
     or p_context_token is null or p_context_token !~ '^[0-9a-f]{32}$'
     or p_details is null or jsonb_typeof(p_details) is distinct from 'object'
     or octet_length(p_details::text) > 262144
     or p_details -> 'schemaVersion' is distinct from '1'::jsonb
     or jsonb_typeof(p_details -> 'portions') is distinct from 'array' then
    raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
  end if;
  if jsonb_array_length(p_details -> 'portions') > 100 then
    raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
  end if;
  -- Lock the workspace before reading both provision and previous request. This also
  -- serializes concurrent request creation (there is no request row to lock yet).
  perform 1 from public.fms_states s where s.user_id = owner_id for update;
  if not found then
    raise exception 'FMS_WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select c.item into context from jsonb_array_elements(public.fms_meal_contexts()) as c(item)
    where c.item ->> 'provisionId' = p_provision_id;
  if context is null then
    raise exception 'FMS_PROVISION_NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  if context ->> 'contextToken' is distinct from p_context_token then
    raise exception 'FMS_MEAL_CONTEXT_CONFLICT' using errcode = '40001';
  end if;
  select r.revision into previous_revision from public.fms_meal_requests r
    where r.user_id = owner_id and r.provision_id = p_provision_id;
  previous_revision := coalesce(previous_revision,0);
  if previous_revision <> p_expected_revision then
    raise exception 'FMS_MEAL_REVISION_CONFLICT' using errcode = '40001';
  end if;
  for portion in select e.item from jsonb_array_elements(p_details -> 'portions') as e(item)
  loop
    if jsonb_typeof(portion) is distinct from 'object'
       or jsonb_typeof(portion -> 'id') is distinct from 'string'
       or length(portion ->> 'id') not between 1 and 100
       or jsonb_typeof(portion -> 'lineKey') is distinct from 'string'
       or (portion ->> 'lineKey') !~ '^(0|[1-9][0-9]{0,8})$'
       or jsonb_typeof(portion -> 'quantity') is distinct from 'string'
       or jsonb_typeof(portion -> 'name') is distinct from 'string'
       or length(portion ->> 'name') > 100
       or jsonb_typeof(portion -> 'kind') is distinct from 'string'
       or portion ->> 'kind' not in ('','plain','filled','pastry','rice_cake','unknown')
       or jsonb_typeof(portion -> 'weightG') is distinct from 'string'
       or not (portion ? 'reference') then
      raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
    end if;
    if (portion ->> 'id') = any(used_ids) then
      raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
    end if;
    used_ids := array_append(used_ids,portion ->> 'id');
    quantity := portion ->> 'quantity';
    weight := portion ->> 'weightG';
    if quantity !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$'
       or (weight <> '' and weight !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$') then
      raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
    end if;
    if quantity::numeric <= 0 then
      raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
    end if;
    if weight <> '' then
      if weight::numeric <= 0 then
        raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
      end if;
    end if;
    select count(*) into matches from jsonb_array_elements(context -> 'items') as e(item)
      where e.item ->> 'lineKey' = portion ->> 'lineKey' and e.item -> 'mixed' = 'true'::jsonb;
    if matches <> 1 then
      raise exception 'FMS_MEAL_LINE_NOT_AVAILABLE' using errcode = '22023';
    end if;
    reference := portion -> 'reference';
    if reference <> 'null'::jsonb then
      if jsonb_typeof(reference) is distinct from 'object' then
        raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
      end if;
      foreach required_key in array array['source_key','record_key','name','category','manufacturer','basis','title','publisher','version'] loop
        if jsonb_typeof(reference -> required_key) is distinct from 'string' then
          raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
        end if;
      end loop;
      if jsonb_typeof(reference -> 'raw_values') is distinct from 'object'
         or jsonb_typeof(reference -> 'headers') is distinct from 'object'
         or jsonb_typeof(reference #> '{headers,rows}') is distinct from 'object' then
        raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
      end if;
      if exists(select 1 from jsonb_each(reference -> 'raw_values') e where jsonb_typeof(e.value) <> 'string') then
        raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
      end if;
      for header_row in select e.value from jsonb_each(reference #> '{headers,rows}') e loop
        if jsonb_typeof(header_row) is distinct from 'object' then
          raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
        end if;
        if exists(select 1 from jsonb_each(header_row) e where jsonb_typeof(e.value) <> 'string') then
          raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
        end if;
      end loop;
      if reference ? 'source_updated_date' and jsonb_typeof(reference -> 'source_updated_date') not in ('null','string') then
        raise exception 'FMS_MEAL_REQUEST_INVALID' using errcode = '22023';
      end if;
    end if;
  end loop;
  -- Partial identification is valid. Only enforce the upper bound, using the FMS
  -- allocation unit (개/봉/상자/etc.), never an assumed number of pieces in a pack.
  for line in select e.item from jsonb_array_elements(context -> 'items') as e(item) loop
    if coalesce((select sum((p.item ->> 'quantity')::numeric)
      from jsonb_array_elements(p_details -> 'portions') as p(item)
      where p.item ->> 'lineKey' = line ->> 'lineKey'),0) > (line ->> 'quantity')::numeric then
      raise exception 'FMS_MEAL_QUANTITY_EXCEEDED' using errcode = '22023';
    end if;
  end loop;
  next_revision := previous_revision + 1;
  insert into public.fms_meal_requests(user_id,provision_id,revision,details,context_token,updated_at)
    values(owner_id,p_provision_id,next_revision,p_details,p_context_token,saved_at)
    on conflict(user_id,provision_id) do update
      set revision = excluded.revision, details = excluded.details,
          context_token = excluded.context_token, updated_at = excluded.updated_at;
  return jsonb_build_object('revision',next_revision,'updated_at',saved_at);
end;
$$;

revoke all on function public.fms_set_product_nutrition_mode(text,bigint,text) from public, anon, authenticated;
revoke all on function public.fms_meal_contexts() from public, anon, authenticated;
revoke all on function public.fms_save_meal_request(text,bigint,jsonb,text) from public, anon, authenticated;
grant execute on function public.fms_set_product_nutrition_mode(text,bigint,text) to authenticated;
grant execute on function public.fms_meal_contexts() to authenticated;
grant execute on function public.fms_save_meal_request(text,bigint,jsonb,text) to authenticated;
notify pgrst, 'reload schema';
commit;
