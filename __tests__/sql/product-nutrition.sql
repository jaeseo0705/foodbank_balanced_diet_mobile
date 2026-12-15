-- Integration regression: run against a disposable Supabase-compatible database
-- AFTER schema.sql and supabase/product-nutrition.sql. All fixtures are rolled back.
-- Requires the database owner role (it creates a temporary Auth account).
begin;
select set_config('fms_test.owner',gen_random_uuid()::text,true);
insert into auth.users(id) values (current_setting('fms_test.owner')::uuid);
insert into public.fms_states(user_id,revision,payload) values (current_setting('fms_test.owner')::uuid,1,
  '{"records":{"collections":{"products":[{"id":"kimchi","name":"무김치","unit":"개"},{"id":"fish","name":"생선","unit":"kg"}],"donations":[{"id":"keep"}]}}}'::jsonb);
select set_config('request.jwt.claim.sub',current_setting('fms_test.owner'),true);
set local role authenticated;
do $$
declare
  reference jsonb := '{"schemaVersion":1,"origin":"reference","valueBasis":"label","packageStatus":"entered","fmsUnit":"개",
    "package":{"quantity":"300","unit":"g"},"basis":{"type":"per_quantity","quantity":"100","unit":"g"},"required":[{"code":"A001","value":"35"}],"additional":[],
    "source":{"basis":{"type":"per_quantity","quantity":"100","unit":"g"},"required":[],"additional":[]}}';
  unknown jsonb := reference || '{"packageStatus":"unknown","package":{"quantity":"","unit":"g"}}';
  converted jsonb := (reference - 'packageStatus') || '{"valueBasis":"fms_unit","basis":{"type":"total_package","quantity":"300","unit":"g"}}';
  whole jsonb := reference || '{"fmsUnit":"kg","package":{"quantity":"1","unit":"kg"},"preparation":{"state":"whole","wastePercent":"66.3"}}';
  accepted jsonb;
  rejected jsonb;
  revision bigint := 0;
  stored jsonb;
begin
  -- Entered, estimated and unknown amounts, older converted totals and labels are all valid.
  foreach accepted in array array[reference, reference || '{"packageStatus":"estimated"}', unknown, converted, converted - 'valueBasis',
      (reference - 'packageStatus') || '{"origin":"photo"}', (reference - 'packageStatus') || '{"origin":"manual"}'] loop
    perform public.fms_save_product_nutrition('kimchi',revision,'개',accepted);
    revision := revision + 1;
    select s.payload #> '{records,collections,products,0,nutrition}' into stored from public.fms_states s;
    if stored #> '{package}' is distinct from accepted #> '{package}' or stored #> '{required}' is distinct from accepted #> '{required}'
       or stored -> 'packageStatus' is distinct from accepted -> 'packageStatus' then
      raise exception 'stored values changed: %', accepted;
    end if;
  end loop;
  perform public.fms_save_product_nutrition('fish',0,'kg',whole);
  foreach rejected in array array[
      unknown || '{"package":{"quantity":"100","unit":"g"}}',          -- unknown never carries a number
      reference || '{"package":{"quantity":"","unit":"g"}}',           -- an entered amount is required
      reference || '{"packageStatus":"guess"}', reference || '{"packageStatus":null}',
      unknown || '{"origin":"photo"}', reference || '{"origin":"manual","packageStatus":"estimated"}',
      reference || '{"basis":{"type":"per_quantity"}}', reference || '{"basis":{"type":"per_serving"}}',
      converted || '{"packageStatus":"unknown","package":{"quantity":"","unit":"g"}}',
      reference || '{"preparation":{"state":"half","wastePercent":"10"}}', reference || '{"preparation":{"state":"whole"}}',
      reference || '{"preparation":{"state":"whole","wastePercent":"0"}}', reference || '{"preparation":{"state":"whole","wastePercent":"100"}}',
      reference || '{"preparation":null}', reference || '{"origin":"photo","preparation":{"state":"whole","wastePercent":"10"}}'] loop
    begin
      perform public.fms_save_product_nutrition('kimchi',revision,'개',rejected);
      raise exception 'invalid nutrition accepted: %', rejected using errcode = 'P0001';
    exception when invalid_parameter_value then
      if sqlerrm <> 'FMS_NUTRITION_INVALID' then raise; end if;
    end;
  end loop;
  begin
    perform public.fms_save_product_nutrition('kimchi',0,'개',reference);
    raise exception 'stale nutrition write accepted';
  exception when serialization_failure then
    if sqlerrm <> 'FMS_NUTRITION_REVISION_CONFLICT' then raise; end if;
  end;
  perform public.fms_delete_product_nutrition('kimchi',revision,'개');
  select s.payload into stored from public.fms_states s;
  if stored #> '{records,collections,products,0}' ? 'nutrition' or stored #>> '{records,collections,products,1,nutrition,preparation,state}' is distinct from 'whole'
     or stored #>> '{records,collections,donations,0,id}' is distinct from 'keep' then
    raise exception 'deletion touched other data';
  end if;
end;
$$;
reset role;
rollback;
