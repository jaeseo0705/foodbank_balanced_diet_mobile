-- Supabase SQL Editor에서 한 번 실행합니다. 같은 SQL을 다시 실행해도 됩니다.
-- 먼저 distribution-plan.sql과 received-items.sql이 실행되어 있어야 합니다. FMS 자료는 바꾸지 않습니다.
-- 맞춤 식단 추천(서버 함수 meal-suggestion)이 이용자 한 명에 대해 꼭 필요한 정보만 꺼내 갑니다.
--   나이: 주민등록번호 앞 두 자리와 7번째 자리(1·2 = 1900년대, 3·4 = 2000년대)로 계산한 출생연도 기준 나이
--   성별: 7번째 자리가 홀수면 남, 짝수면 여
--   특이사항, 비고, 상담내용(최근 10건): 글 속의 이용자 이름은 ○○로 바꿈
--   받은 물품: 맞춤 식단에서 확인한 물품
-- 이름, 주민등록번호, 전화번호, 주소 등 나머지 칸은 이 함수 밖으로 나가지 않습니다.
begin;

-- The person's full name, and the given name of a name of three letters or more, become ○○.
-- Phone, resident, card or account numbers and e-mail addresses typed into a note become [삭제됨].
-- (The server function removes addresses and the same numbers once more before anything is sent.)
create or replace function public.fms_mask_name(p_text text, p_name text)
returns text language sql immutable set search_path = '' as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    case when length(btrim(coalesce(p_name,''))) < 2 then coalesce(p_text,'')
      else replace(case when length(btrim(p_name)) >= 3
        then replace(coalesce(p_text,''), btrim(p_name), '○○') else coalesce(p_text,'') end,
        case when length(btrim(p_name)) >= 3 then substr(btrim(p_name), 2) else btrim(p_name) end, '○○') end,
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[삭제됨]', 'g'),
    '[0-9]{6}[- ]?[1-8][0-9]{6}', '[삭제됨]', 'g'),
    '0[0-9]{1,2}[-. )]*[0-9]{3,4}[-. ]*[0-9]{4}', '[삭제됨]', 'g'),
    '[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}[- ][0-9]{2,4}', '[삭제됨]', 'g'),
    '[0-9]{9,}', '[삭제됨]', 'g');
$$;

create or replace function public.fms_meal_profile(p_plan_id uuid, p_recipient_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  document jsonb;
  person jsonb;
  checked jsonb;
  digits text;
  century int;
  born int;
  person_name text;
begin
  if owner_id is null then
    raise exception 'FMS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_plan_id is null or length(coalesce(p_recipient_id,'')) not between 1 and 200 then
    raise exception 'FMS_MEAL_INVALID' using errcode = '22023';
  end if;
  select s.payload into document from public.fms_states s where s.user_id = owner_id;
  if not exists(select 1 from public.fms_meal_recipients(document) p where p.id = p_recipient_id) then
    raise exception 'FMS_RECIPIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  select r.items into checked from public.fms_received_items r
    where r.user_id = owner_id and r.plan_id = p_plan_id and r.recipient_id = p_recipient_id;
  if checked is null or jsonb_typeof(checked) is distinct from 'array' or jsonb_array_length(checked) = 0 then
    raise exception 'FMS_RECEIVED_NOT_CHECKED' using errcode = 'P0002';
  end if;
  select u.item into person from jsonb_array_elements(document #> '{records,collections,users}') as u(item)
    where u.item ->> 'id' = p_recipient_id limit 1;
  person_name := btrim(coalesce(person ->> 'name',''));
  digits := regexp_replace(coalesce(person ->> 'residentNumber',''), '[^0-9]', '', 'g');
  if length(digits) >= 7 then
    century := case substr(digits,7,1) when '1' then 1900 when '2' then 1900 when '3' then 2000 when '4' then 2000 end;
    if century is not null then born := century + substr(digits,1,2)::int; end if;
  end if;
  return jsonb_build_object(
    'age', case when born is null then null else extract(year from now() at time zone 'Asia/Seoul')::int - born end,
    'gender', case substr(digits,7,1) when '1' then '남' when '3' then '남' when '2' then '여' when '4' then '여' end,
    'specialNotes', public.fms_mask_name(person ->> 'specialNotes', person_name),
    'memo', public.fms_mask_name(person ->> 'memo', person_name),
    'consultations', coalesce((select jsonb_agg(jsonb_build_object('date', c.date, 'note', c.note) order by c.date desc)
      from (select coalesce(x.item ->> 'date','') as date, public.fms_mask_name(x.item ->> 'note', person_name) as note
        from jsonb_array_elements(case when jsonb_typeof(document #> '{records,collections,consultations}') = 'array'
          then document #> '{records,collections,consultations}' else '[]'::jsonb end) as x(item)
        where x.item ->> 'userId' = p_recipient_id and btrim(coalesce(x.item ->> 'note','')) <> ''
        order by coalesce(x.item ->> 'date','') desc limit 10) c), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('productId', i.item ->> 'productId', 'name', i.item ->> 'name', 'unit', i.item ->> 'unit',
        'quantity', i.item ->> 'quantity', 'actual', coalesce((select jsonb_agg(jsonb_build_object('name', a.part ->> 'name', 'quantity', a.part ->> 'quantity'))
          from jsonb_array_elements(i.item -> 'actual') as a(part)), '[]'::jsonb)))
      from jsonb_array_elements(checked) as i(item)), '[]'::jsonb));
end;
$$;

revoke all on function public.fms_mask_name(text,text) from public, anon, authenticated;
revoke all on function public.fms_meal_profile(uuid,text) from public, anon, authenticated;
grant execute on function public.fms_meal_profile(uuid,text) to authenticated;
notify pgrst, 'reload schema';
commit;
