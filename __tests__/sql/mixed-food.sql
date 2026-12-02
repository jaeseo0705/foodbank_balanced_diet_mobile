-- Integration regression: run against a disposable Supabase-compatible database
-- AFTER schema.sql and supabase/mixed-food.sql. All fixtures are rolled back.
-- Requires the database owner role (it creates two temporary Auth accounts).
begin;
select set_config('fms_test.owner_a',gen_random_uuid()::text,true);
select set_config('fms_test.owner_b',gen_random_uuid()::text,true);
insert into auth.users(id) values
  (current_setting('fms_test.owner_a')::uuid),
  (current_setting('fms_test.owner_b')::uuid);
insert into public.fms_states(user_id,revision,payload) values
  (current_setting('fms_test.owner_a')::uuid,1,
   '{"records":{"collections":{"products":[
     {"id":"bread","name":"빵","unit":"개","nutrition":{"test":"keep"}},
     {"id":"milk","name":"우유","unit":"개"}],"provisions":[
     {"id":"given","date":"2026-12-02","status":"확정","userId":"person-a","recipientName":"A","items":[{"productId":"bread","quantity":3},{"productId":"milk","quantity":1}]},
     {"id":"pending","date":"2026-12-02","status":"등록","userId":"person-a","items":[{"productId":"bread","quantity":3}]},
     {"id":"cancelled","date":"2026-12-02","status":"취소","userId":"person-a","items":[{"productId":"bread","quantity":3}]},
     {"id":"facility","date":"2026-12-02","status":"확정","facilityId":"facility-a","items":[{"productId":"bread","quantity":100}]}]}}}'::jsonb),
  (current_setting('fms_test.owner_b')::uuid,1,
   '{"records":{"collections":{"products":[{"id":"bread","name":"다른 계정 빵","unit":"개"}],"provisions":[]}}}'::jsonb);
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner_a'),true);
set local role authenticated;
do $$
declare result jsonb;
begin
  result := public.fms_set_product_nutrition_mode('bread',0,'mixed');
  if result ->> 'nutrition_policy_revision' is distinct from '1' or result ->> 'state_revision' is distinct from '2' then
    raise exception 'policy revisions did not increment';
  end if;
  begin
    perform public.fms_set_product_nutrition_mode('bread',0,'individual');
    raise exception 'stale policy write accepted';
  exception when serialization_failure then
    if sqlerrm <> 'FMS_NUTRITION_POLICY_REVISION_CONFLICT' then raise; end if;
  end;
  result := public.fms_meal_contexts();
  if jsonb_array_length(result) is distinct from 1 or result #>> '{0,provisionId}' is distinct from 'given'
     or result #>> '{0,items,0,mixed}' is distinct from 'true' then
    raise exception 'unconfirmed/cancelled/facility context leaked';
  end if;
  perform set_config('fms_test.context_token',result #>> '{0,contextToken}',true);
  -- Identifying one of three breads is valid; names and weight are optional.
  result := public.fms_save_meal_request('given',0,
    '{"schemaVersion":1,"portions":[{"id":"one","lineKey":"0","quantity":"1","name":"","kind":"unknown","weightG":"","reference":null}]}'::jsonb,current_setting('fms_test.context_token'));
  if result ->> 'revision' is distinct from '1' then raise exception 'request not saved'; end if;
  begin
    perform public.fms_save_meal_request('given',0,'{"schemaVersion":1,"portions":[]}'::jsonb,current_setting('fms_test.context_token'));
    raise exception 'stale meal write accepted';
  exception when serialization_failure then
    if sqlerrm <> 'FMS_MEAL_REVISION_CONFLICT' then raise; end if;
  end;
  begin
    perform public.fms_save_meal_request('given',1,
      '{"schemaVersion":1,"portions":[{"id":"one","lineKey":"0","quantity":"2","name":"","kind":"","weightG":"","reference":null},{"id":"two","lineKey":"0","quantity":"2","name":"","kind":"","weightG":"","reference":null}]}'::jsonb,current_setting('fms_test.context_token'));
    raise exception 'combined quantity exceeded allocation';
  exception when invalid_parameter_value then
    if sqlerrm <> 'FMS_MEAL_QUANTITY_EXCEEDED' then raise; end if;
  end;
  begin
    perform public.fms_save_meal_request('given',1,
      '{"schemaVersion":1,"portions":[{"id":"one","lineKey":"1","quantity":"1","name":"","kind":"","weightG":"","reference":null}]}'::jsonb,current_setting('fms_test.context_token'));
    raise exception 'individual product accepted mixed detail';
  exception when invalid_parameter_value then
    if sqlerrm <> 'FMS_MEAL_LINE_NOT_AVAILABLE' then raise; end if;
  end;
  begin
    perform 1 from public.fms_meal_requests;
    raise exception 'direct request table read permitted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
do $$
begin
  if (select payload #>> '{records,collections,products,0,nutrition,test}' from public.fms_states
      where user_id = current_setting('fms_test.owner_a')::uuid) is distinct from 'keep' then
    raise exception 'setting erased existing nutrition';
  end if;
  if (select payload #>> '{records,collections,provisions,0,items,0,quantity}' from public.fms_states
      where user_id = current_setting('fms_test.owner_a')::uuid) is distinct from '3' then
    raise exception 'meal save changed allocation quantity';
  end if;
end;
$$;
-- A request on one allocation must not carry into the next allocation's null slot.
update public.fms_states set payload = jsonb_set(payload,
  '{records,collections,provisions}',(payload #> '{records,collections,provisions}') ||
  '[{"id":"second","date":"2026-12-01","status":"확정","userId":"person-a","items":[{"productId":"bread","quantity":2}]}]'::jsonb,false)
  where user_id = current_setting('fms_test.owner_a')::uuid;
set local role authenticated;
do $$
declare result jsonb;
begin
  result := public.fms_meal_contexts();
  if jsonb_array_length(result) is distinct from 2 or result #>> '{0,request,revision}' is distinct from '1'
     or result #>> '{1,provisionId}' is distinct from 'second' or result #> '{1,request}' is distinct from 'null'::jsonb then
    raise exception 'request carried over between contexts';
  end if;
end;
$$;
reset role;
update public.fms_states set payload = payload #- '{records,collections,provisions,4}'
  where user_id = current_setting('fms_test.owner_a')::uuid;
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner_b'),true);
set local role authenticated;
do $$
begin
  if public.fms_meal_contexts() is distinct from '[]'::jsonb then raise exception 'other owner context leaked'; end if;
  begin
    perform public.fms_save_meal_request('given',0,'{"schemaVersion":1,"portions":[]}'::jsonb,current_setting('fms_test.context_token'));
    raise exception 'other owner allocation accepted';
  exception when no_data_found then
    if sqlerrm <> 'FMS_PROVISION_NOT_AVAILABLE' then raise; end if;
  end;
end;
$$;
reset role;
-- A changed allocation must require an explicit refresh/review. Reading a stale
-- request hides its detail without erasing the original saved evidence.
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner_a'),true);
update public.fms_states set payload = jsonb_set(payload,
  '{records,collections,provisions,0,items,0,quantity}','4'::jsonb,false)
  where user_id = current_setting('fms_test.owner_a')::uuid;
set local role authenticated;
do $$
declare result jsonb;
begin
  result := public.fms_meal_contexts();
  if result #>> '{0,request,revision}' is distinct from '1'
     or result #>> '{0,request,contextChanged}' is distinct from 'true'
     or result #> '{0,request,details,portions}' is distinct from '[]'::jsonb then
    raise exception 'changed allocation reused old portions';
  end if;
  begin
    perform public.fms_save_meal_request('given',1,'{"schemaVersion":1,"portions":[]}'::jsonb,current_setting('fms_test.context_token'));
    raise exception 'stale allocation token accepted';
  exception when serialization_failure then
    if sqlerrm <> 'FMS_MEAL_CONTEXT_CONFLICT' then raise; end if;
  end;
end;
$$;
reset role;
do $$
begin
  if (select details #>> '{portions,0,quantity}' from public.fms_meal_requests
    where user_id = current_setting('fms_test.owner_a')::uuid and provision_id = 'given') is distinct from '1' then
    raise exception 'context read erased original evidence';
  end if;
end;
$$;
-- Reordering the same lines cannot bind bread detail to the milk's index.
update public.fms_states set payload = jsonb_set(payload,
  '{records,collections,provisions,0,items}',
  '[{"productId":"milk","quantity":1},{"productId":"bread","quantity":3}]'::jsonb,false)
  where user_id = current_setting('fms_test.owner_a')::uuid;
set local role authenticated;
do $$
begin
  begin
    perform public.fms_save_meal_request('given',1,'{"schemaVersion":1,"portions":[]}'::jsonb,current_setting('fms_test.context_token'));
    raise exception 'reordered allocation token accepted';
  exception when serialization_failure then
    if sqlerrm <> 'FMS_MEAL_CONTEXT_CONFLICT' then raise; end if;
  end;
end;
$$;
reset role;
-- A registration-mode change also requires the old preparation to be reviewed.
update public.fms_states set payload = jsonb_set(jsonb_set(payload,
  '{records,collections,provisions,0,items}',
  '[{"productId":"bread","quantity":3},{"productId":"milk","quantity":1}]'::jsonb,false),
  '{records,collections,products,0,nutritionRegistrationMode}','"individual"'::jsonb,false)
  where user_id = current_setting('fms_test.owner_a')::uuid;
set local role authenticated;
do $$
begin
  begin
    perform public.fms_save_meal_request('given',1,'{"schemaVersion":1,"portions":[]}'::jsonb,current_setting('fms_test.context_token'));
    raise exception 'changed product mode token accepted';
  exception when serialization_failure then
    if sqlerrm <> 'FMS_MEAL_CONTEXT_CONFLICT' then raise; end if;
  end;
end;
$$;
reset role;
-- A previously saved request must also become unavailable after cancellation.
update public.fms_states set payload = jsonb_set(payload,
  '{records,collections,provisions,0,status}','"취소"'::jsonb,false)
  where user_id = current_setting('fms_test.owner_a')::uuid;
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner_a'),true);
set local role authenticated;
do $$
begin
  if public.fms_meal_contexts() is distinct from '[]'::jsonb then raise exception 'cancelled request context visible'; end if;
  begin
    perform public.fms_save_meal_request('given',1,'{"schemaVersion":1,"portions":[]}'::jsonb,current_setting('fms_test.context_token'));
    raise exception 'cancelled allocation accepted';
  exception when no_data_found then
    if sqlerrm <> 'FMS_PROVISION_NOT_AVAILABLE' then raise; end if;
  end;
end;
$$;
reset role;
set local role anon;
do $$
begin
  begin
    perform public.fms_meal_contexts();
    raise exception 'anonymous RPC execution permitted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
rollback;
