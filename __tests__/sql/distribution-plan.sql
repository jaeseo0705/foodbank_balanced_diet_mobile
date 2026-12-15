-- Integration regression: run against a disposable Supabase-compatible database
-- AFTER schema.sql and supabase/distribution-plan.sql. All fixtures are rolled back.
-- Requires the database owner role (it creates two temporary Auth accounts).
begin;
select set_config('fms_test.owner_a',gen_random_uuid()::text,true);
select set_config('fms_test.owner_b',gen_random_uuid()::text,true);
insert into auth.users(id) values (current_setting('fms_test.owner_a')::uuid),(current_setting('fms_test.owner_b')::uuid);
insert into public.fms_states(user_id,revision,payload) values
  (current_setting('fms_test.owner_a')::uuid,7,'{"records":{"collections":{"products":[],"provisions":[]}}}'::jsonb),
  (current_setting('fms_test.owner_b')::uuid,1,'{"records":{"collections":{"products":[]}}}'::jsonb);
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner_a'),true);
set local role authenticated;
do $$
declare
  plan uuid := '00000000-0000-4000-8000-000000000001';
  other uuid := '00000000-0000-4000-8000-000000000002';
  tofu jsonb := '{"productId":"tofu","name":"두부","unit":"모","quantity":"1","expiryDate":"2026-12-20","deadlineType":"소비기한"}';
  rice jsonb := '{"productId":"rice","name":"쌀","unit":"kg","quantity":"0.5","expiryDate":"","deadlineType":""}';
  result jsonb;
  rejected jsonb;
  bad_date text;
begin
  if public.fms_list_distribution_plans() is distinct from '[]'::jsonb then raise exception 'new account already has plans'; end if;
  result := public.fms_save_distribution_plan(plan,0,'2026-12-18',jsonb_build_array(tofu,rice));
  if result ->> 'revision' is distinct from '1' then raise exception 'plan not saved'; end if;
  perform public.fms_save_distribution_plan(other,0,'2026-12-23',jsonb_build_array(rice));
  result := public.fms_list_distribution_plans();
  if jsonb_array_length(result) <> 2 or result #>> '{0,date}' <> '2026-12-23' or result #>> '{1,items,0,name}' <> '두부' then raise exception 'plans not listed newest first'; end if;
  -- A retried first save and a stale edit are both refused.
  begin
    perform public.fms_save_distribution_plan(plan,0,'2026-12-18',jsonb_build_array(tofu));
    raise exception 'duplicate first save accepted';
  exception when serialization_failure then
    if sqlerrm <> 'FMS_PLAN_REVISION_CONFLICT' then raise; end if;
  end;
  result := public.fms_save_distribution_plan(plan,1,'2026-12-19',jsonb_build_array(tofu));
  if result ->> 'revision' is distinct from '2' then raise exception 'plan not updated'; end if;
  for rejected in select e.item from jsonb_array_elements(jsonb_build_array('[]'::jsonb,'{}'::jsonb,'[1]'::jsonb,jsonb_build_array(tofu,tofu),
    jsonb_build_array(tofu || '{"quantity":"0"}'),jsonb_build_array(tofu || '{"quantity":"-1"}'),jsonb_build_array(tofu || '{"quantity":1}'),
    jsonb_build_array(tofu || '{"productId":""}'),jsonb_build_array(tofu || '{"expiryDate":"soon"}'),jsonb_build_array(tofu - 'unit'))) as e(item)
  loop
    begin
      perform public.fms_save_distribution_plan(plan,2,'2026-12-18',rejected);
      raise exception 'invalid items accepted: %', rejected;
    exception when invalid_parameter_value then
      if sqlerrm <> 'FMS_PLAN_INVALID' then raise; end if;
    end;
  end loop;
  foreach bad_date in array array['2026-02-30','18/12/2026',''] loop
    begin
      perform public.fms_save_distribution_plan(plan,2,bad_date,jsonb_build_array(tofu));
      raise exception 'invalid date accepted: %', bad_date;
    exception when invalid_parameter_value then
      if sqlerrm <> 'FMS_PLAN_INVALID' then raise; end if;
    end;
  end loop;
  begin
    perform public.fms_delete_distribution_plan(plan,1);
    raise exception 'stale delete accepted';
  exception when serialization_failure then
    if sqlerrm <> 'FMS_PLAN_REVISION_CONFLICT' then raise; end if;
  end;
  perform public.fms_delete_distribution_plan(other,1);
  if jsonb_array_length(public.fms_list_distribution_plans()) <> 1 then raise exception 'plan not deleted'; end if;
  begin
    perform 1 from public.fms_distribution_plans;
    raise exception 'direct plan table read permitted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
do $$
begin
  if (select revision from public.fms_states where user_id = current_setting('fms_test.owner_a')::uuid) <> 7 then raise exception 'plan save changed FMS data'; end if;
end;
$$;
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner_b'),true);
set local role authenticated;
do $$
begin
  if public.fms_list_distribution_plans() is distinct from '[]'::jsonb then raise exception 'other owner plan leaked'; end if;
  begin
    perform public.fms_delete_distribution_plan('00000000-0000-4000-8000-000000000001',2);
    raise exception 'other owner plan deleted';
  exception when serialization_failure then null;
  end;
end;
$$;
reset role;
set local role anon;
do $$
begin
  begin
    perform public.fms_list_distribution_plans();
    raise exception 'anonymous plan access permitted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
rollback;
