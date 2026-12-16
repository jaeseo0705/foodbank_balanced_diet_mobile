import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { redact, outgoing, readMealPlan, claudeRequest, handle, planFrom, repeated, notReceived, MODEL } = await import('../supabase/functions/meal-suggestion/index.ts');

const profile = () => ({ age: 79, gender: '여', specialNotes: '당뇨. 연락처 010-1234-5678, 서울시 강남구 역삼로 12길 5, 101동 1203호', memo: '이가 약함 a.b@c.kr',
  consultations: [{ date: '2026-12-10', note: '혈당 관리 중. 주민번호 470312-2123456' }, { date: '2026-12-01', note: '' }],
  items: [{ productId: 'p1', name: '즉석밥', unit: '개', quantity: '3', actual: [] }, { productId: 'p2', name: '빵', unit: '개', quantity: '2', actual: [{ name: '단팥빵', quantity: '2' }] }] });
const plan = { summary: '혈당을 고려한 식단', leftovers: ['퍼플 3개'], days: [{ meals: [{ time: '아침', short: '즉석밥 김치', menu: '즉석밥과 김치', uses: ['즉석밥 1개'], extra: [], steps: ['데운다'] }, { time: '간식', short: '', menu: ' ', uses: [], extra: [], steps: [] }] }],
  cautions: [{ title: '단 것 줄이기', reason: '단팥빵은 반 개씩' }], staffNotes: ['약 시간은 병원에 확인하도록 안내'] };

test('phone, resident and card numbers, e-mail and addresses are removed, while dates and amounts stay', () => {
  const out = redact('전화 02-123-4567 / (02)1234-5678 / 010 1234 5678, 470312-2123456, 1234-5678-9012-3456, 110123456789, x@y.com, 부산광역시 해운대구 우동 1408, 행복로 25번길 3, 2026-12-01 방문, 쌀 2kg 3개, 하루 2회');
  for (const leak of ['4567', '5678', '2123456', '9012', '123456789', 'x@y', '해운대구 우동 1408', '행복로 25']) assert.equal(out.includes(leak), false, leak);
  for (const kept of ['2026-12-01 방문', '쌀 2kg 3개', '하루 2회']) assert.ok(out.includes(kept), kept);
});
test('only age, gender, notes, consultations and received items are sent, without any identifier', () => {
  const data = outgoing({ ...profile(), name: '김영희', residentNumber: '470312-2123456', phone: '010-1', id: 'u1' }, { p1: { A001: 300, A009: 5.04, A002: 10 } });
  assert.deepEqual(Object.keys(data).sort(), ['age', 'consultations', 'gender', 'items', 'memo', 'specialNotes']);
  const text = JSON.stringify(data);
  for (const leak of ['김영희', 'u1', '470312', '010-', '역삼로', '1203호', 'a.b@c']) assert.equal(text.includes(leak), false, leak);
  assert.equal(data.age, 79); assert.equal(data.gender, '여'); assert.equal(data.consultations.length, 1);
  assert.deepEqual(data.items[0].perUnit, { '열량(kcal)': 300, '단백질(g)': 5, '나트륨(mg)': 10 }); assert.deepEqual(data.items[1].parts, ['단팥빵 2개']);
  assert.equal(outgoing({ ...profile(), age: 300, gender: 'x' }, {}).age, null);
  const request = claudeRequest(data); assert.equal(request.model, MODEL); assert.deepEqual(request.tool_choice, { type: 'auto' }); assert.equal(request.model, 'claude-opus-5-5'); assert.deepEqual(request.output_config, { effort: 'medium' }); assert.equal(request.thinking, undefined); assert.equal(request.max_tokens, 32000); assert.equal(request.tools[0].name, 'meal_plan');
  assert.ok(request.messages[0].content.includes('즉석밥 3개')); assert.equal(request.messages[0].content.includes('김영희'), false);
});
test("Claude's answer is checked and trimmed; an empty or malformed answer is rejected", () => {
  const read = readMealPlan(plan); assert.equal(read.days[0].meals.length, 1); assert.equal(read.days[0].meals[0].time, '아침'); assert.equal(read.days[0].day, '1일차');
  assert.deepEqual(read.cautions, [{ title: '단 것 줄이기', reason: '단팥빵은 반 개씩' }]); assert.deepEqual(read.leftovers, ['퍼플 3개']); assert.deepEqual(read.staffNotes, ['약 시간은 병원에 확인하도록 안내']);
  assert.equal(readMealPlan({ ...plan, days: Array.from({ length: 9 }, () => plan.days[0]) }).days.length, 7);
  assert.equal(readMealPlan({ summary: 's', days: [{ meals: [{ time: '점심', menu: '덮밥' }] }] }).days[0].meals[0].short, '덮밥');
  assert.equal(readMealPlan({ days: plan.days }).summary, '');
  for (const bad of [null, {}, { summary: 'x', days: [] }, { summary: 'x', days: [{ meals: [] }] }]) assert.throws(() => readMealPlan(bad), /AI_ANSWER_INVALID/);
});
test('the server reads the profile with the caller login, previews without calling Claude, and keeps the key on the server', async () => {
  const calls = [];
  const send = async (url, options) => { calls.push([url, options]); return url.includes('anthropic') ? new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'meal_plan', input: plan }] })) : new Response(JSON.stringify(profile())); };
  const env = name => ({ SUPABASE_URL: 'https://x.supabase.co', ANTHROPIC_API_KEY: 'secret-key' })[name];
  const call = (mode, extra = {}) => handle(new Request('https://f/meal', { method: 'POST', headers: { Authorization: 'Bearer user-jwt', apikey: 'pub' }, body: JSON.stringify({ mode, planId: 'plan', recipientId: 'u1', nutrition: {}, ...extra }) }), env, send);
  const preview = await (await call('preview')).json();
  assert.equal(calls.length, 1); assert.equal(calls[0][0], 'https://x.supabase.co/rest/v1/rpc/fms_meal_profile'); assert.equal(calls[0][1].headers.Authorization, 'Bearer user-jwt');
  assert.deepEqual(JSON.parse(calls[0][1].body), { p_plan_id: 'plan', p_recipient_id: 'u1' }); assert.equal(preview.outgoing.age, 79); assert.equal(preview.plan, undefined);
  const suggested = await (await call('suggest')).json();
  assert.equal(calls[2][0], 'https://api.anthropic.com/v1/messages'); assert.equal(calls[2][1].headers['x-api-key'], 'secret-key');
  assert.equal(JSON.stringify(suggested).includes('secret-key'), false); assert.equal(suggested.plan.summary, '혈당을 고려한 식단');
  assert.equal((await call('other')).status, 400);
  const noKey = await handle(new Request('https://f', { method: 'POST', body: JSON.stringify({ mode: 'suggest', planId: 'p', recipientId: 'u' }) }), name => name === 'SUPABASE_URL' ? 'https://x' : undefined, send);
  assert.deepEqual(await noKey.json(), { error: 'AI_KEY_MISSING' });
  const notChecked = await handle(new Request('https://f', { method: 'POST', body: JSON.stringify({ mode: 'preview', planId: 'p', recipientId: 'u' }) }), env, async () => new Response(JSON.stringify({ message: 'FMS_RECEIVED_NOT_CHECKED' }), { status: 404 }));
  assert.deepEqual(await notChecked.json(), { error: 'FMS_RECEIVED_NOT_CHECKED' });
});
const { readMealSuggestion } = await import('../src/lib/mealSuggestion.ts');
test('the app accepts only a well-formed preview or meal plan', () => {
  const outgoing = { age: null, gender: null, specialNotes: '', memo: '', consultations: [], items: [{ name: '빵', unit: '개', quantity: '1', parts: [], perUnit: {} }] };
  assert.deepEqual(readMealSuggestion({ outgoing }, 'preview'), { outgoing });
  assert.throws(() => readMealSuggestion({ outgoing }, 'suggest'), /형식/);
  const good = { summary: 's', leftovers: [], staffNotes: [], cautions: [{ title: 't', reason: 'r' }], days: [{ day: '1일차', meals: [{ time: '아침', short: 'm', menu: 'm', uses: [], extra: [], steps: [] }] }] };
  assert.equal(readMealSuggestion({ outgoing, plan: good }, 'suggest').plan.summary, 's');
  assert.throws(() => readMealSuggestion({ outgoing, plan: { ...good, cautions: ['옛 형식'] } }, 'suggest'), /형식/);
  assert.throws(() => readMealSuggestion({ outgoing: { ...outgoing, items: [{ name: 1 }] } }, 'preview'), /형식/);
});
test('the plan is taken from the tool call, or from JSON written as text', () => {
  assert.equal(planFrom([{ type: 'text', text: '네' }, { type: 'tool_use', name: 'meal_plan', input: plan }]).summary, plan.summary);
  assert.equal(planFrom([{ type: 'text', text: '식단입니다.\n```json\n' + JSON.stringify(plan) + '\n```' }]).summary, plan.summary);
  assert.equal(planFrom([{ type: 'text', text: '죄송합니다' }]), null); assert.equal(planFrom(undefined), null);
});
const { mealPlanHtml } = await import('../src/lib/mealPrint.ts');
test('the printable page has large letters, the meals and nothing that was sent to the AI; text is escaped', () => {
  const html = mealPlanHtml(readMealPlan(plan), '김<b>영희</b> & 이', '12월 18일 (금)');
  assert.ok(html.includes('이렇게 먹으면 좋아요')); assert.ok(html.includes('김&lt;b&gt;영희&lt;/b&gt; &amp; 이 님')); assert.equal(html.includes('혈당을 고려한 식단'), false); assert.ok(html.includes('즉석밥과 김치')); assert.ok(html.includes('단팥빵은 반 개씩'));
  assert.ok(/font-size: 18pt/.test(html)); assert.equal(/상담|특이사항|비고|약 시간/.test(html), false); assert.equal(html.includes('<table'), false); assert.ok(html.includes('남는 식품: 퍼플 3개')); assert.ok(html.indexOf('주의할 점') < html.indexOf('1일차'));
});
test('a plan that repeats the same menu is flagged for staff', () => {
  const m = (time, menu) => ({ time, short: menu, menu, uses: [menu], extra: [], steps: [] });
  const days = menus => ({ summary: '', leftovers: [], cautions: [], staffNotes: [], days: menus.map((row, i) => ({ day: `${i + 1}일차`, meals: row.map((menu, j) => m(['아침', '점심', '저녁'][j], menu)) })) });
  assert.equal(repeated(days([['베이글', '제육 덮밥'], ['누룽지', '제육 볶음밥'], ['베이글', '제육 쌈']])), false);
  assert.equal(repeated(days([['베이글', '제육 덮밥'], ['누룽지', '제육덮밥']])), true);  // same lunch on consecutive days
  assert.equal(repeated(days([['죽'], ['밥'], ['죽'], ['국'], ['죽']])), true);           // more than twice
  const withUses = uses => ({ summary: '', leftovers: [], cautions: [], staffNotes: [], days: uses.map((u, i) => ({ day: `${i + 1}일차`, meals: [{ ...m('저녁', `메뉴${i}`), uses: u }] })) });
  assert.equal(repeated(withUses([['경관식 1캔'], ['경관식 1캔', '밥'], ['경관식 1캔']])), true);  // same drink every dinner, three days
  assert.equal(repeated(withUses([['경관식 1캔'], ['누룽지'], ['경관식 1캔']])), false);
  const anyMeal = rows => ({ summary: '', leftovers: [], cautions: [], staffNotes: [], days: rows.map((row, i) => ({ day: `${i + 1}일차`, meals: row.map(([time, use], j) => ({ ...m(time, `메뉴${i}${j}`), uses: use ? [use] : [] })) })) });
  assert.equal(repeated(anyMeal([[['점심', '제육 1/7']], [['저녁', '제육 1/7']], [['점심', '제육볶음 1/7'], ['아침', '베이글 1개']]])), false); // different words: '제육' vs '제육볶음'
  assert.equal(repeated(anyMeal([[['점심', '제육 1/7']], [['저녁', '제육 1/7']], [['아침', '제육 1/7']]])), false); // the same food at different meals is fine
  assert.equal(repeated(anyMeal([[['아침', '야쿠르트 1개']], [['점심', '야쿠르트 1개']], [['저녁', '야쿠르트 1개']]])), false); // a drink a day is fine
  assert.equal(repeated(anyMeal([[['아침', ''], ['저녁', '제육 1/7']]])), true);  // a meal without received food
  assert.equal(repeated(days([['베이글', '밥']])), true);                                // "밥" as the centre of a meal
  assert.equal(repeated({ ...days([['베이글'], ['누룽지']]), days: [0, 1].map(i => ({ day: `${i + 1}일차`, meals: [{ ...m('점심', `상${i}`), short: '제육볶음', uses: [`u${i}`] }] })) }), true); // same lunch centre two days running
  const kim = shorts => ({ summary: '', leftovers: [], cautions: [], staffNotes: [], days: shorts.map((sh, i) => ({ day: `${i + 1}일차`, meals: [{ ...m('저녁', sh) }] })) });
  assert.equal(repeated(kim(['김치볶음밥', '제육볶음', '김치찌개'])), false);
  assert.equal(repeated(kim(['김치볶음밥', '김치찌개'])), true);           // kimchi dish two days running
  assert.equal(repeated(kim(['김치볶음밥', '제육', '김치찌개', '콜리', '김치전'])), true); // more than twice
});
test('food that was neither received nor basic is reported, so tofu or eggs are never assumed', () => {
  const data = outgoing(profile(), {});
  const meal = (uses, extra) => ({ summary: '', leftovers: [], cautions: [], staffNotes: [], days: [{ day: '1일차', meals: [{ time: '점심', short: 'x', menu: 'x', uses, extra, steps: [] }] }] });
  assert.deepEqual(notReceived(meal(['즉석밥 1개', '단팥빵 1개'], ['밥 2/3공기', '김치 조금', '간장 1숟가락']), data), []);
  assert.deepEqual(notReceived(meal(['두부 반 모'], ['달걀 2개', '밥 1공기']), data), ['두부', '달걀']);
});
