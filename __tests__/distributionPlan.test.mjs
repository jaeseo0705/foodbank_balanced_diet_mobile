import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { planCandidates, priorityRows, planNutrition, nutrientAmount, readPlans, validatePlan, newPlanId, refreshItem, expiryLabel } = await import('../src/lib/distributionPlan.ts');
const { createFmsClient } = await import('../src/lib/fmsCloud.ts');
const codes = ['A001', 'A002', 'A003', 'A004', 'A005', 'A006', 'A007', 'A008', 'A009'];
const label = (values, patch = {}) => ({ fmsUnit: '개', valueBasis: 'label', origin: 'photo', package: { quantity: '200', unit: 'g' }, basis: { type: 'per_quantity', quantity: '100', unit: 'g' },
  required: Object.entries(values).map(([code, value]) => ({ code, name: code, state: value === '0' ? 'explicit_zero' : 'exact', value, unit: code === 'A001' ? 'kcal' : ['A002', 'A008'].includes(code) ? 'mg' : 'g' })), additional: [], ...patch });
const full = Object.fromEntries(codes.map((code, i) => [code, String(i + 1)]));
const product = (id, patch = {}) => ({ id, name: id, barcode: '', category: '가공식품', unit: '개', quantity: 10, mixed: false, unsafe: false, enabled: true, ...patch });
const lot = (id, productId, expiryDate, patch = {}) => ({ id, productId, location: '창고', expiryDate, deadlineType: '소비기한', quantity: 5, ...patch });
const stock = (products, lots = []) => ({ revision: 1, warnings: [], products, lots });
const item = (productId, quantity = '1', patch = {}) => ({ productId, name: productId, unit: '개', quantity, expiryDate: '', deadlineType: '', ...patch });

test('priority stock is listed soonest expiry first, then undated and unrecorded, with expired stock last and not selectable', () => {
  const rows = priorityRows(stock([product('a'), product('b'), product('empty'), product('off', { enabled: false })], [lot('undated', 'a', ''), lot('late', 'a', '2027-03-01'), lot('old', 'b', '2026-12-17'), lot('soon', 'b', '2026-12-18'), lot('none', 'b', '2026-12-19', { quantity: 0 })]), '2026-12-18');
  assert.deepEqual(rows.map(row => row.id), ['soon', 'late', 'undated', 'product:empty', 'old']);
  assert.deepEqual(rows.map(row => row.reason), ['', '', '', '', '기한 경과']);
});
test('products can be added without recorded stock, while products with only expired stock cannot', () => {
  const rows = planCandidates(stock([product('none'), product('old'), product('part'), product('soap', { category: '생활용품' }), product('hidden', { enabled: false })],
    [lot('1', 'old', '2026-12-01'), lot('2', 'part', '2026-12-01'), lot('3', 'part', '2027-01-05', { location: '냉장고' }), lot('4', 'part', '2027-02-01'), lot('5', 'soap', '')]), '2026-12-18');
  assert.deepEqual(rows.map(row => [row.product.id, row.reason]), [['part', ''], ['none', ''], ['old', '기한 경과'], ['soap', '생활용품']]);
  assert.equal(rows[0].quantity, 10); assert.equal(rows[0].expiryDate, '2027-01-05'); assert.deepEqual(rows[0].locations, ['냉장고', '창고']);
  assert.equal(rows[1].quantity, 0);
});
test('an item follows current expiry for a coming plan and keeps the saved expiry for a past plan', () => {
  const source = stock([product('a')], [lot('1', 'a', '2027-01-05')]), saved = item('a', '1', { expiryDate: '2026-12-30', deadlineType: '소비기한' });
  assert.equal(refreshItem(saved, planCandidates(source, '2026-12-18'), true).expiryDate, '2027-01-05');
  assert.equal(refreshItem(saved, planCandidates(source, '2026-12-18'), false).expiryDate, '2026-12-30');
  assert.equal(refreshItem(saved, planCandidates(source, '2027-01-06'), true).expired, true);
  assert.equal(expiryLabel('', ''), '기한 미등록'); assert.equal(expiryLabel('2026-12-30', '기한구분 미확인'), '기한 2026-12-30');
});
test('all nine nutrients are summed per person from each saved basis', () => {
  const result = planNutrition(stock([product('a', { nutrition: label(full) }), product('b', { nutrition: label(full) })]), [item('a', '2'), item('b', '0.5')]);
  // 200 g per unit at per-100 g values is x2, for 2.5 units in total.
  assert.deepEqual(result.rows.map(row => [row.code, row.value, row.excluded]), ['A001', 'A002', 'A003', 'A004', 'A005', 'A007', 'A006', 'A008', 'A009'].map(code => [code, (codes.indexOf(code) + 1) * 5, 0]));
  assert.deepEqual(result.excluded, []); assert.equal(result.estimated, false);
});
test('missing values are excluded with a reason per product and never treated as zero', () => {
  const { A004, A006, ...partial } = full;
  const source = stock([product('full', { nutrition: label(full) }), product('partial', { nutrition: label(partial, { origin: 'reference' }) }), product('new'), product('mixed', { mixed: true, nutrition: label(full) }),
    product('amount', { nutrition: label(full, { origin: 'reference', packageStatus: 'unknown', package: { quantity: '', unit: 'g' } }) }), product('unit', { unit: '봉', nutrition: label(full, { fmsUnit: '봉' }) })]);
  const result = planNutrition(source, ['full', 'partial', 'new', 'mixed', 'amount', 'unit', 'deleted'].map(id => item(id)));
  assert.deepEqual(Object.fromEntries(result.excluded.map(row => [row.productId, row.reason])), { partial: '당류, 트랜스지방 값 없음', new: '영양정보 미등록', mixed: '혼합 물품', amount: '총 내용량 모름', unit: 'FMS 단위가 바뀜', deleted: 'FMS에서 찾을 수 없는 물품' });
  const sugar = result.rows.find(row => row.code === 'A004'), energy = result.rows.find(row => row.code === 'A001');
  assert.deepEqual([sugar.value, sugar.excluded, energy.value, energy.excluded], [8, 6, 4, 5]); assert.equal(result.estimated, true);
  const none = planNutrition(source, [item('new')]);
  assert.equal(none.rows[0].value, null); assert.equal(nutrientAmount(null, 'g'), '미확인'); assert.equal(nutrientAmount(0, 'g'), '0 g'); assert.equal(nutrientAmount(1234.56, 'kcal'), '1,235 kcal');
});
test('invalid plans are refused and plan IDs are valid version 4 UUIDs', () => {
  assert.throws(() => validatePlan('2026-02-30', [item('a')]), /배분일/); assert.throws(() => validatePlan('2026-12-18', []), /추가/);
  for (const quantity of ['', '0', '-1', '1.1234567', 'x']) assert.throws(() => validatePlan('2026-12-18', [item('a', quantity)]), /1인당 수량/);
  assert.throws(() => validatePlan('2026-12-18', [item('a'), item('a')]), /두 번/); validatePlan('2026-12-18', [item('a', '0.25')]);
  for (let i = 0; i < 50; i++) assert.match(newPlanId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
test('saved plans are read newest first and malformed rows are rejected', () => {
  const row = (id, date) => ({ id: `00000000-0000-4000-8000-00000000000${id}`, revision: 1, date, items: [item('a')], updatedAt: '2026-12-16T00:00:00Z' });
  assert.deepEqual(readPlans([row(1, '2026-12-11'), row(2, '2026-12-23')]).map(plan => plan.date), ['2026-12-23', '2026-12-11']);
  for (const bad of [null, {}, [{}], [{ ...row(1, '2026-12-11'), revision: 0 }], [row(1, '2026-12-11'), row(1, '2026-12-12')], [{ ...row(1, '2026-12-11'), items: [{}] }]]) assert.throws(() => readPlans(bad), /형식/);
});
test('plans are saved and deleted only through their own RPCs, with clear messages', async () => {
  const previous = global.fetch, calls = []; let next, status = 200;
  global.fetch = async (url, options) => { calls.push([url, options]); const auth = url.includes('/auth/'); return { ok: auth || status < 400, status: auth ? 200 : status, json: async () => auth ? { access_token: 'jwt', refresh_token: 'r', expires_in: 3600, user: { id: 'u1' } } : next }; };
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw'); const id = newPlanId();
    next = { revision: 1, updated_at: 'now' };
    assert.deepEqual(await client.saveDistributionPlan(id, 0, '2026-12-18', [{ ...item('a', ' 2 '), expired: false }]), { revision: 1, updatedAt: 'now' });
    assert.match(calls.at(-1)[0], /\/rpc\/fms_save_distribution_plan$/);
    assert.deepEqual(JSON.parse(calls.at(-1)[1].body), { p_plan_id: id, p_expected_revision: 0, p_plan_date: '2026-12-18', p_items: [item('a', '2')] });
    const count = calls.length; await assert.rejects(client.saveDistributionPlan(id, 1, '2026-12-18', []), /추가/); assert.equal(calls.length, count);
    next = { deleted: id }; await client.deleteDistributionPlan(id, 1); assert.match(calls.at(-1)[0], /\/rpc\/fms_delete_distribution_plan$/);
    status = 404; next = { code: 'PGRST202' }; await assert.rejects(client.loadDistributionPlans(), /SQL/);
    status = 409; next = { message: 'FMS_PLAN_REVISION_CONFLICT' }; await assert.rejects(client.saveDistributionPlan(id, 1, '2026-12-18', [item('a')]), /다른 화면/);
  } finally { global.fetch = previous; }
});
