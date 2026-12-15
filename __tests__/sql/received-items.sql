-- Integration regression: run against a disposable Supabase-compatible database AFTER
-- schema.sql, supabase/distribution-plan.sql and supabase/received-items.sql. All fixtures are rolled back.
-- Requires the database owner role (it creates two temporary Auth accounts).
begin;
select set_config('fms_test.owner_a',gen_random_uuid()::text,true);
select set_config('fms_test.owner_b',gen_random_uuid()::text,true);
insert into auth.users(id) values (current_setting('fms_test.owner_a')::uuid),(current_setting('fms_test.owner_b')::uuid);
insert into public.fms_states(user_id,revision,payload) values
  (current_setting('fms_test.owner_a')::uuid,7,'{"records":{"collections":{"products":[],"users":[
    {"id":"u1","name":"가","birthDate":"1950-01-01","status":"지원","phone":"010"},{"id":"u2","name":"나","birthDate":"1951-01-01","status":"지원"},
    {"id":"u3","name":"나","birthDate":"1960-01-01"},{"id":"u4","name":"다","status":"제외"},{"id":"u5","name":"라","status":"지원","endDate":"2020-01-01"},
    {"id":"u6","name":"마","status":"지원","anonymized":true}]}}}'::jsonb),
  (current_setting('fms_test.owner_b')::uuid,1,'{"records":{"collections":{"users":[{"id":"u1","name":"다른 계정","status":"지원"}]}}}'::jsonb);
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner_a'),true);
set local role authenticated;
do $$
declare
  plan uuid := '00000000-0000-4000-8000-000000000001';
  bread jsonb := '{"productId":"bread","name":"빵","unit":"개","quantity":"3","actual":[{"id":"a","name":"단팥빵","quantity":"2","weightG":"100","reference":null},{"id":"b","name":"크림빵","quantity":"1","weightG":"","reference":null}]}';
  tofu jsonb := '{"productId":"tofu","name":"두부","unit":"모","quantity":"1","actual":[]}';
  result jsonb;
  rejected jsonb;
  person text;
begin
  perform public.fms_save_distribution_plan(plan,0,'2026-12-18','[{"productId":"bread","name":"빵","unit":"개","quantity":"3","expiryDate":"","deadlineType":""}]');
  result := public.fms_received_items(plan);
  if result -> 'recipients' <> '[{"id":"u1","name":"가","note":""},{"id":"u2","name":"나","note":"1951-01-01"},{"id":"u3","name":"나","note":"1960-01-01"}]'::jsonb
     or result -> 'received' <> '[]'::jsonb then raise exception 'unexpected recipients: %', result; end if;
  result := public.fms_save_received_items(plan,'u1',0,jsonb_build_array(bread,tofu));
  if result ->> 'revision' is distinct from '1' then raise exception 'received items not saved'; end if;
  result := public.fms_received_items(plan);
  if result #>> '{received,0,recipientId}' <> 'u1' or result #>> '{received,0,items,0,actual,0,name}' <> '단팥빵' then raise exception 'received items not listed'; end if;
  if public.fms_received_items('00000000-0000-4000-8000-000000000009') -> 'received' <> '[]'::jsonb then raise exception 'other plan listed'; end if;
  begin
    perform public.fms_save_received_items(plan,'u1',0,jsonb_build_array(tofu));
    raise exception 'duplicate first save accepted';
  exception when serialization_failure then
    if sqlerrm <> 'FMS_RECEIVED_REVISION_CONFLICT' then raise; end if;
  end;
  foreach person in array array['u4','u5','u6','nobody'] loop
    begin
      perform public.fms_save_received_items(plan,person,0,jsonb_build_array(tofu));
      raise exception 'unsupported recipient accepted: %', person;
    exception when no_data_found then
      if sqlerrm <> 'FMS_RECIPIENT_NOT_FOUND' then raise; end if;
    end;
  end loop;
  begin
    perform public.fms_save_received_items('00000000-0000-4000-8000-000000000009','u2',0,jsonb_build_array(tofu));
    raise exception 'missing plan accepted';
  exception when no_data_found then
    if sqlerrm <> 'FMS_PLAN_NOT_FOUND' then raise; end if;
  end;
  for rejected in select e.item from jsonb_array_elements(jsonb_build_array('[]'::jsonb,'{}'::jsonb,jsonb_build_array(tofu,tofu),jsonb_build_array(tofu - 'actual'),
    jsonb_build_array(tofu || '{"quantity":"0"}'),jsonb_build_array(bread || '{"quantity":"2"}'),jsonb_build_array(jsonb_set(bread,'{actual,0,name}','" "')),
    jsonb_build_array(jsonb_set(bread,'{actual,0,quantity}','"0"')),jsonb_build_array(jsonb_set(bread,'{actual,0,reference}','{}')),jsonb_build_array(bread #- '{actual,0,weightG}'))) as e(item)
  loop
    begin
      perform public.fms_save_received_items(plan,'u2',0,rejected);
      raise exception 'invalid items accepted: %', rejected;
    exception when invalid_parameter_value then
      if sqlerrm <> 'FMS_RECEIVED_INVALID' then raise; end if;
    end;
  end loop;
  perform public.fms_save_received_items(plan,'u2',0,jsonb_build_array(tofu));
  perform public.fms_delete_received_items(plan,'u2',1);
  perform public.fms_save_received_items(plan,'u3',0,jsonb_build_array(tofu));
  begin
    perform 1 from public.fms_received_items;
    raise exception 'direct table read permitted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.fms_meal_recipients('{}');
    raise exception 'helper is callable by clients';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
-- Deleting or anonymizing a person in FMS removes the record on the next read.
update public.fms_states set payload = payload #- '{records,collections,users,2}' where user_id = current_setting('fms_test.owner_a')::uuid;
set local role authenticated;
select public.fms_received_items('00000000-0000-4000-8000-000000000001') is not null;
reset role;
do $$
begin
  if (select string_agg(recipient_id,',') from public.fms_received_items where user_id = current_setting('fms_test.owner_a')::uuid) is distinct from 'u1' then raise exception 'deleted recipient left a record'; end if;
  if (select revision from public.fms_states where user_id = current_setting('fms_test.owner_a')::uuid) <> 7 then raise exception 'FMS data changed'; end if;
end;
$$;
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner_b'),true);
set local role authenticated;
do $$
begin
  if public.fms_received_items('00000000-0000-4000-8000-000000000001') -> 'received' <> '[]'::jsonb then raise exception 'other owner record leaked'; end if;
  begin
    perform public.fms_save_received_items('00000000-0000-4000-8000-000000000001','u1',0,'[{"productId":"x","name":"x","unit":"개","quantity":"1","actual":[]}]');
    raise exception 'other owner plan accepted';
  exception when no_data_found then null;
  end;
end;
$$;
reset role;
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner_a'),true);
set local role authenticated;
select public.fms_delete_distribution_plan('00000000-0000-4000-8000-000000000001',1) is not null;
reset role;
do $$
begin
  if exists(select 1 from public.fms_received_items where user_id = current_setting('fms_test.owner_a')::uuid) then raise exception 'plan deletion left records'; end if;
end;
$$;
rollback;
