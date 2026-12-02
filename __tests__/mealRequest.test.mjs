import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { validateMealRequest, summarizeMixedLine, estimateMixedPortion, readMealContexts } = await import('../src/lib/mealRequest.ts');
const { createFmsClient } = await import('../src/lib/fmsCloud.ts');
const reference = { source_key: 'mfds_processed', record_key: 'bread1', name: '유사 빵', category: '빵류', manufacturer: '', basis: '100g', title: '가공식품 DB', publisher: '식품의약품안전처', version: '2026-10-29',
  headers: { rows: { '1': { A: '에너지(kcal)', B: '단백질(g)', C: '나트륨(mg)', D: '당류(g)' } } }, raw_values: { A: '300', B: '0', C: '', D: 'Tr' } };
const line = { lineKey: '0', productId: 'bread', name: '빵', unit: '개', quantity: '3', mixed: true };
const context = { provisionId: 'provision1', date: '2026-12-02', recipientName: '이용자', contextToken: 'token1', items: [line], request: null };
const part = (values = {}) => ({ id: 'part1', lineKey: '0', quantity: '1', name: '', kind: 'unknown', weightG: '', reference: null, ...values });
const details = (...portions) => ({ schemaVersion: 1, portions });
const session = { access_token: 'jwt', refresh_token: 'refresh', expires_in: 3600, user: { id: 'u1' } };
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });

test('empty, partial, and unnamed mixed portions are valid without forcing all bread types', () => {
  for (const value of [details(), details(part()), details(part({ quantity: '3' }))]) assert.doesNotThrow(() => validateMealRequest(context, value));
  assert.deepEqual(summarizeMixedLine(line, [part()]), { identified: '1', unidentified: '2' });
  assert.equal(estimateMixedPortion(part()).status, 'unknown');
});
test('all portions of one allocation line share an upper bound, with exact decimal arithmetic', () => {
  const decimalContext = { ...context, items: [{ ...line, quantity: '0.3' }] };
  assert.doesNotThrow(() => validateMealRequest(decimalContext, details(part({ quantity: '0.1' }), part({ id: 'part2', quantity: '0.2' }))));
  assert.deepEqual(summarizeMixedLine(decimalContext.items[0], [part({ quantity: '0.1' }), part({ quantity: '0.2' })]), { identified: '0.3', unidentified: '0' });
  assert.throws(() => validateMealRequest(context, details(part({ quantity: '2' }), part({ id: 'part2', quantity: '2' }))), /초과/);
});
test('a mixed detail cannot be attached to another product line or an ordinary product', () => {
  assert.throws(() => validateMealRequest(context, details(part({ lineKey: '99' }))), /혼합 물품/);
  assert.throws(() => validateMealRequest({ ...context, items: [{ ...line, mixed: false }] }, details(part())), /혼합 물품/);
  assert.throws(() => validateMealRequest(context, details(part(), part())), /형식/);
});
for (const value of ['0', '-1', 'NaN', '1e2', '1.0000001', '', ' 1', '9999999999999']) test(`quantity ${JSON.stringify(value)} cannot be saved`, () => {
  assert.throws(() => validateMealRequest(context, details(part({ quantity: value }))));
});
test('name and coarse type do not manufacture nutrient values; weight and reference are optional', () => {
  for (const value of [part({ name: '단팥빵', kind: 'filled' }), part({ weightG: '80' }), part({ reference })]) {
    assert.equal(estimateMixedPortion(value).status, 'unknown');
  }
});
test('selected public reference scales by the entire listed portion weight only once and stays estimated', () => {
  const before = JSON.stringify(reference), estimate = estimateMixedPortion(part({ quantity: '2', weightG: '160', reference }));
  assert.equal(estimate.status, 'estimated');
  const rows = estimate.nutrition.required;
  assert.equal(rows.find(v => v.code === 'A001').value, '480');
  assert.equal(rows.find(v => v.code === 'A009').value, '0');
  assert.equal(rows.find(v => v.code === 'A002').value, undefined);
  assert.equal(rows.find(v => v.code === 'A004').state, 'trace');
  assert.equal(JSON.stringify(reference), before);
});
test('volume-based reference never assumes that millilitres equal grams', () => {
  assert.equal(estimateMixedPortion(part({ weightG: '80', reference: { ...reference, basis: '100mL' } })).status, 'unknown');
});
test('contexts reject malformed data, duplicate lines, and invalid persisted quantities', () => {
  assert.deepEqual(readMealContexts([context]), [context]);
  assert.throws(() => readMealContexts({}));
  assert.throws(() => readMealContexts([{ ...context, contextToken: '' }]));
  assert.throws(() => readMealContexts([{ ...context, items: [line, line] }]));
  assert.throws(() => readMealContexts([{ ...context, request: { revision: 1, details: details(part({ quantity: '4' })), updatedAt: 'today' } }]));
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
test('meal save is tied to the current account, actual provision, context token and request revision', async () => {
  const previous = global.fetch, calls = [];
  global.fetch = async (url, options) => { calls.push([url, options]); return response(url.includes('/auth/') ? session : url.endsWith('/fms_meal_contexts') ? [context] : { revision: 1, updated_at: 'now' }); };
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw'); const [loaded] = await client.loadMealContexts();
    assert.equal(loaded.workspaceUserId, 'u1');
    assert.deepEqual(await client.saveMealRequest(loaded, details(part()), 0), { revision: 1, updatedAt: 'now' });
    const [url, options] = calls.at(-1);
    assert.ok(url.endsWith('/fms_save_meal_request')); assert.equal(options.headers.Authorization, 'Bearer jwt');
    assert.deepEqual(JSON.parse(options.body), { p_provision_id: context.provisionId, p_expected_revision: 0, p_context_token: 'token1', p_details: details(part()) });
    await assert.rejects(client.saveMealRequest({ ...loaded, workspaceUserId: 'u2' }, details(), 0), /계정/);
    assert.equal(calls.some(([url]) => /fms_save_state|fms_save_product_nutrition/.test(url)), false);
  } finally { global.fetch = previous; }
});
for (const [data, status, pattern] of [
  [{ code: 'PGRST202' }, 404, /SQL/],
  [{ message: 'FMS_NUTRITION_POLICY_REVISION_CONFLICT' }, 409, /새로고침/],
  [{ message: 'FMS_MEAL_REVISION_CONFLICT' }, 409, /다시 불러와/],
  [{ message: 'FMS_MEAL_CONTEXT_CONFLICT' }, 409, /변경/],
  [{ message: 'FMS_MEAL_QUANTITY_EXCEEDED' }, 400, /초과/],
]) test(`new RPC error ${data.code ?? data.message} is actionable`, async () => {
  const previous = global.fetch;
  global.fetch = async url => url.includes('/auth/') ? response(session) : response(data, status);
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw');
    const saving = data.message === 'FMS_NUTRITION_POLICY_REVISION_CONFLICT' ? client.setNutritionRegistrationMode({ id: 'p1', name: '빵', workspaceUserId: 'u1' }, 'mixed')
      : client.saveMealRequest({ ...context, workspaceUserId: 'u1' }, details(), 0);
    await assert.rejects(saving, pattern);
  } finally { global.fetch = previous; }
});
test('a late meal-context reply cannot populate another account after logout', async () => {
  const previous = global.fetch; let finish;
  global.fetch = async url => url.includes('/auth/') ? response(session) : new Promise(resolve => { finish = resolve; });
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw');
    const pending = client.loadMealContexts(); await Promise.resolve(); client.clear(); finish(response([context]));
    await assert.rejects(pending, /로그인/);
  } finally { global.fetch = previous; }
});
