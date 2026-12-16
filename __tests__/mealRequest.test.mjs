import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { itemsFromPlan, leftOut, needsActual, unnamedQuantity, validateReceived, trimReceived, actualSummary, referenceWeight, estimateActual, readReceivedItems } = await import('../src/lib/receivedItems.ts');
const { createFmsClient } = await import('../src/lib/fmsCloud.ts');
const reference = { source_key: 'mfds_processed', record_key: 'bread1', name: '유사 빵', category: '빵류', manufacturer: '', basis: '100g', title: '가공식품 DB', publisher: '식품의약품안전처', version: '2026-10-29',
  headers: { rows: { '1': { A: '에너지(kcal)', B: '단백질(g)', C: '나트륨(mg)', D: '당류(g)' } } }, raw_values: { A: '300', B: '0', C: '', D: 'Tr' } };
const planId = '00000000-0000-4000-8000-000000000001';
const plan = { id: planId, revision: 1, date: '2026-12-18', updatedAt: '', items: [['bread', '빵', '개', '3'], ['tofu', '두부', '모', '1']].map(([productId, name, unit, quantity]) => ({ productId, name, unit, quantity, expiryDate: '', deadlineType: '' })) };
const part = (values = {}) => ({ id: 'part1', name: '단팥빵', quantity: '1', weightG: '', reference: null, ...values });
const bread = (quantity, ...actual) => ({ productId: 'bread', name: '빵', unit: '개', quantity, actual });
const session = { access_token: 'jwt', refresh_token: 'refresh', expires_in: 3600, user: { id: 'u1' } };
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });

test('a plan fills the first draft and what staff take out can be put back', () => {
  const items = itemsFromPlan(plan);
  assert.deepEqual(items[0], bread('3')); assert.deepEqual(leftOut(plan, items), []);
  assert.deepEqual(leftOut(plan, [items[1], { ...bread('1'), productId: 'other' }]).map(item => item.name), ['빵']);
});
test('only mixed products and products without nutrition ask what was actually received', () => {
  assert.equal(needsActual({ mixed: true, nutrition: {} }), true); assert.equal(needsActual({ mixed: false }), true);
  assert.equal(needsActual({ mixed: false, nutrition: {} }), false); assert.equal(needsActual(undefined), false);
});
test('naming is optional and partial, and named quantities share the received quantity exactly', () => {
  for (const item of [bread('3'), bread('3', part()), bread('3', part({ quantity: '2' }), part({ id: 'b', name: '크림빵' })), bread('0.3', part({ quantity: '0.1' }), part({ id: 'b', quantity: '0.2' }))]) assert.doesNotThrow(() => validateReceived([item]));
  assert.equal(unnamedQuantity('3', [part()]), '2'); assert.equal(unnamedQuantity('0.3', [part({ quantity: '0.1' }), part({ quantity: '0.2' })]), '0'); assert.equal(unnamedQuantity('1', [part({ quantity: '2' })]), undefined);
  assert.equal(actualSummary(bread('3', part({ quantity: '2' }), part({ id: 'b', name: '크림빵' }))), '단팥빵 2개, 크림빵 1개'); assert.equal(actualSummary(bread('3', part())), '단팥빵 1개, 나머지 2개'); assert.equal(actualSummary(bread('3')), '');
  assert.throws(() => validateReceived([bread('3', part({ quantity: '2' }), part({ id: 'b', quantity: '2' }))]), /많습니다/);
  assert.throws(() => validateReceived([bread('3', part({ name: ' ' }))]), /물품명/); assert.throws(() => validateReceived([]), /추가/); assert.throws(() => validateReceived([bread('1'), bread('1')]), /두 번/);
});
for (const value of ['0', '-1', 'NaN', '1e2', '1.0000001', '', '9999999999999']) test(`quantity ${JSON.stringify(value)} cannot be saved`, () => {
  assert.throws(() => validateReceived([bread(value)])); assert.throws(() => validateReceived([bread('3', part({ quantity: value }))]));
});
test('a name alone does not manufacture nutrient values; a reference and a weight are both needed', () => {
  for (const value of [part(), part({ weightG: '80' }), part({ reference })]) assert.equal(estimateActual(value), undefined);
  assert.equal(estimateActual(part({ weightG: '80', reference: { ...reference, basis: '100mL' } })), undefined);
});
test('a similar food is scaled by the weight of one unit times the quantity, keeping unknown values unknown', () => {
  const before = JSON.stringify(reference), rows = estimateActual(part({ quantity: '2', weightG: '80', reference })).required;
  assert.equal(rows.find(v => v.code === 'A001').value, '480'); assert.equal(rows.find(v => v.code === 'A009').value, '0');
  assert.equal(rows.find(v => v.code === 'A002').value, undefined); assert.equal(rows.find(v => v.code === 'A004').state, 'trace'); assert.equal(JSON.stringify(reference), before);
});
test('the weight of one unit comes from the FMS unit or the public table, and is otherwise left empty', () => {
  const weighed = { ...reference, headers: { rows: { '1': { ...reference.headers.rows['1'], E: '식품중량' } } }, raw_values: { ...reference.raw_values, E: '95g' } };
  assert.deepEqual([referenceWeight('kg', reference), referenceWeight('g', reference), referenceWeight('개', weighed), referenceWeight('개', reference)], ['1000', '1', '95', '']);
});
test('replies with malformed people, records or quantities are rejected', () => {
  const good = { recipients: [{ id: 'p', name: '가', note: '' }], received: [{ recipientId: 'p', revision: 1, updatedAt: 'now', items: [bread('3', part({ reference }))] }] };
  assert.deepEqual(readReceivedItems(good), good);
  for (const bad of [null, [], { recipients: [] }, { ...good, recipients: [...good.recipients, ...good.recipients] }, { ...good, received: [...good.received, ...good.received] }, { ...good, received: [{ ...good.received[0], revision: 0 }] },
    { ...good, received: [{ ...good.received[0], items: [bread('1', part({ quantity: '2' }))] }] }]) assert.throws(() => readReceivedItems(bad), undefined, JSON.stringify(bad));
});

test('product exclusion defaults to individual and only an explicit flag excludes, even for bread names', async () => {
  const previous = global.fetch;
  global.fetch = async url => response(url.includes('/auth/') ? session : [{ products: [{ id: 'bread', name: '빵' }, { id: 'mixed', name: '떡', nutritionRegistrationMode: 'mixed', nutritionPolicyRevision: 2 }] }]);
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw'); const products = await client.loadProducts();
    assert.equal(products[0].nutritionRegistrationMode, 'individual'); assert.equal(products[0].nutritionPolicyRevision, 0);
    assert.equal(products[1].nutritionRegistrationMode, 'mixed'); assert.equal(products[1].nutritionPolicyRevision, 2);
  } finally { global.fetch = previous; }
});
test('exclusion sends only the product policy, with revision protection and no nutrition or stock overwrite', async () => {
  const previous = global.fetch, calls = [];
  global.fetch = async (url, options) => { calls.push([url, options]); return response(url.includes('/auth/') ? session : { nutrition_policy_revision: 3 }); };
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw');
    assert.equal(await client.setNutritionRegistrationMode({ id: 'bread', name: '빵', workspaceUserId: 'u1', nutritionPolicyRevision: 2 }, 'mixed'), 3);
    const [url, options] = calls.at(-1);
    assert.ok(url.endsWith('/fms_set_product_nutrition_mode'));
    assert.deepEqual(JSON.parse(options.body), { p_product_id: 'bread', p_expected_policy_revision: 2, p_mode: 'mixed' });
    await assert.rejects(client.setNutritionRegistrationMode({ id: 'bread', name: '빵', workspaceUserId: 'u2' }, 'mixed'), /계정/);
  } finally { global.fetch = previous; }
});
test('received items use their own RPCs with the plan, person and revision, and never write FMS data', async () => {
  const previous = global.fetch, calls = []; let next;
  global.fetch = async (url, options) => { calls.push([url, options]); return response(url.includes('/auth/') ? session : next); };
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw');
    next = { recipients: [], received: [] }; assert.deepEqual(await client.loadReceivedItems(planId), next); assert.deepEqual(JSON.parse(calls.at(-1)[1].body), { p_plan_id: planId });
    next = { revision: 1, updated_at: 'now' }; const items = [bread(' 3 ', part({ name: ' 단팥빵 ' }))];
    assert.deepEqual(await client.saveReceivedItems(planId, 'p', 0, items), { revision: 1, updatedAt: 'now' });
    assert.ok(calls.at(-1)[0].endsWith('/fms_save_received_items')); assert.equal(calls.at(-1)[1].headers.Authorization, 'Bearer jwt');
    assert.deepEqual(JSON.parse(calls.at(-1)[1].body), { p_plan_id: planId, p_recipient_id: 'p', p_expected_revision: 0, p_items: trimReceived(items) }); assert.equal(trimReceived(items)[0].actual[0].name, '단팥빵');
    next = { deleted: true }; await client.deleteReceivedItems(planId, 'p', 1); assert.ok(calls.at(-1)[0].endsWith('/fms_delete_received_items'));
    // Adding a person to the request list, or clearing what was checked, saves no items at all.
    next = { revision: 3, updated_at: 'now' }; await client.saveMealRequest(planId, 'p', 2);
    assert.deepEqual(JSON.parse(calls.at(-1)[1].body), { p_plan_id: planId, p_recipient_id: 'p', p_expected_revision: 2, p_items: [] });
    next = { recipients: [{ id: 'p', name: '가', note: '' }], received: [{ recipientId: 'p', revision: 3, items: [], updatedAt: 'now' }] };
    assert.deepEqual((await client.loadReceivedItems(planId)).received[0].items, []);
    const count = calls.length; await assert.rejects(client.saveReceivedItems(planId, 'p', 1, []), /추가/); assert.equal(calls.length, count);
    assert.equal(calls.some(([url]) => /fms_save_state|fms_save_product_nutrition|fms_save_distribution_plan/.test(url)), false);
  } finally { global.fetch = previous; }
});
for (const [data, status, pattern] of [[{ code: 'PGRST202' }, 404, /SQL/], [{ message: 'FMS_NUTRITION_POLICY_REVISION_CONFLICT' }, 409, /새로고침/], [{ message: 'FMS_RECEIVED_REVISION_CONFLICT' }, 409, /다른 화면/],
  [{ message: 'FMS_PLAN_NOT_FOUND' }, 404, /배분안이 삭제/], [{ message: 'FMS_RECIPIENT_NOT_FOUND' }, 404, /지원 중/], [{ message: 'other' }, 500, /저장하지/]]) test(`RPC error ${data.code ?? data.message} is actionable`, async () => {
  const previous = global.fetch; global.fetch = async url => url.includes('/auth/') ? response(session) : response(data, status);
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw');
    await assert.rejects(data.message === 'FMS_NUTRITION_POLICY_REVISION_CONFLICT' ? client.setNutritionRegistrationMode({ id: 'p1', name: '빵', workspaceUserId: 'u1' }, 'mixed') : client.saveReceivedItems(planId, 'p', 0, [bread('1')]), pattern);
  } finally { global.fetch = previous; }
});
test('a late reply cannot populate another account after logout', async () => {
  const previous = global.fetch; let finish;
  global.fetch = async url => url.includes('/auth/') ? response(session) : new Promise(resolve => { finish = resolve; });
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw');
    const pending = client.loadReceivedItems(planId); await Promise.resolve(); client.clear(); finish(response({ recipients: [], received: [] }));
    await assert.rejects(pending, /로그인/);
  } finally { global.fetch = previous; }
});
