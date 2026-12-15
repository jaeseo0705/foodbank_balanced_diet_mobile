import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { readRegisteredNutrition, registeredPackageLabel, preparationLabel, canEditNutrition, hasRegisteredNutrition, registeredBasisLabel, registeredValueLabel, registrationKind, registeredDateLabel, registeredNutritionForEditing, registeredProvenance } = await import('../src/lib/registeredNutrition.ts');
const { normalizeNutrition, prepareNutritionRegistration } = await import('../src/lib/nutritionNormalization.ts');
const { createFmsClient } = await import('../src/lib/fmsCloud.ts');
const entry = { code: 'A001', name: '열량', unit: 'kcal', state: 'exact', value: '200', needsReview: false, reviewReasons: [], notices: [], alternatives: [] };
const input = { package: { quantity: '300', unit: 'g' }, basis: { type: 'per_quantity', quantity: '100', unit: 'g', needsReview: false, needsUnitWeight: false }, required: [entry], additional: [] };
const provenance = { sourceKey: 'mfds_processed', recordKey: 'r1', name: '참고 식품', publisher: '식품의약품안전처', title: '가공식품 DB', version: '2026-10-29', basis: '100g', headers: {}, rawValues: { energy: '200' } };
const record = origin => ({ ...prepareNutritionRegistration(input, origin), origin, fmsUnit: '개', savedAt: '2026-12-15T16:00:00Z', ...(origin === 'reference' ? { provenance } : {}) });
// Public DB references saved by earlier versions hold totals converted to the FMS unit.
const converted = () => ({ ...normalizeNutrition(input), valueBasis: 'fms_unit', origin: 'reference', fmsUnit: '개', savedAt: '2026-12-15T16:00:00Z', provenance });

test('saved labels retain the printed basis and values without converting on lookup', () => {
  for (const origin of ['photo', 'manual']) {
    const original = record(origin), before = JSON.stringify(original);
    const saved = readRegisteredNutrition(original);
    assert.ok(saved);
    assert.equal(registeredBasisLabel(saved), '100 g당');
    assert.equal(registeredValueLabel(saved.required[0]), '200 kcal');
    assert.equal(registrationKind(saved), '일반 등록');
    const editing = registeredNutritionForEditing(saved);
    assert.equal(editing.basis.type, 'per_quantity');
    assert.equal(editing.required[0].value, '200');
    editing.required[0].value = '201';
    assert.equal(JSON.stringify(original), before, 'editing must not change the saved display before a successful save');
  }
});

test('public DB references keep per-100g values, with the total content and state shown separately', () => {
  const saved = readRegisteredNutrition(record('reference'));
  assert.ok(saved);
  assert.equal(registeredValueLabel(saved.required[0]), '200 kcal');
  assert.equal(registeredBasisLabel(saved), '100 g당');
  assert.equal(registeredPackageLabel(saved), '300 g');
  assert.equal(registeredPackageLabel({ ...saved, packageStatus: 'estimated' }), '300 g (추정)');
  assert.equal(registeredPackageLabel({ ...saved, packageStatus: 'unknown', package: { quantity: '', unit: 'g' } }), '미확인');
  const whole = readRegisteredNutrition({ ...saved, preparation: { state: 'whole', wastePercent: '66.3' } });
  assert.equal(registeredBasisLabel(whole), '먹는 부분 100 g당');
  assert.equal(preparationLabel(whole.preparation), '통째로 (버리는 부분 66.3%)');
  assert.equal(preparationLabel({ state: 'prepared', wastePercent: '66.3' }), '손질된 것');
  assert.equal(readRegisteredNutrition({ ...saved, packageStatus: 'guess' }), undefined);
  assert.equal(readRegisteredNutrition({ ...saved, preparation: { state: 'half', wastePercent: '1' } }), undefined);
});

test('only readable records with the same FMS unit can be edited in place', () => {
  const product = { nutrition: record('photo'), unit: '개' };
  assert.equal(canEditNutrition(product), true);
  for (const patch of [{ unit: '봉' }, { unit: '' }, { nutrition: undefined }, { nutrition: {} }, { nutritionRegistrationMode: 'mixed' }]) assert.equal(canEditNutrition({ ...product, ...patch }), false);
});

test('converted records from earlier versions stay readable; editing starts from the retained 100g source', () => {
  const saved = readRegisteredNutrition(converted());
  assert.ok(saved);
  assert.equal(registeredValueLabel(saved.required[0]), '600 kcal');
  assert.equal(registeredBasisLabel(saved), '1개 전체(300 g)당');
  assert.equal(registrationKind(saved), '공공 DB 참고');
  assert.deepEqual(registeredProvenance(saved), { name: '참고 식품', publisher: '식품의약품안전처', title: '가공식품 DB', version: '2026-10-29' });
  const editing = registeredNutritionForEditing(saved);
  assert.equal(editing.required[0].value, '200');
  const next = prepareNutritionRegistration(editing, 'reference');
  assert.equal(next.required[0].value, '200', 'a re-save stores the per-100g source value');
  editing.package.quantity = '600';
  assert.equal(prepareNutritionRegistration(editing, 'reference').required[0].value, '200');
  assert.equal(saved.required[0].value, '600');
});

test('whole-package, serving and piece bases remain distinguishable', () => {
  const saved = record('photo');
  assert.equal(registeredBasisLabel({ ...saved, basis: { type: 'total_package' } }), '총 내용량 300 g당');
  assert.equal(registeredBasisLabel({ ...saved, basis: { type: 'per_serving', quantity: '30', unit: 'g' } }), '1회 제공량(30 g)당');
  assert.equal(registeredBasisLabel({ ...saved, basis: { type: 'per_unit', count: '1', countUnit: '봉', quantity: '40', unit: 'g' } }), '1봉(40 g)당');
});

test('missing, trace and bounded nutrients never become zero or lose their bound', () => {
  assert.equal(registeredValueLabel({ ...entry, value: '0', state: 'explicit_zero' }), '0 kcal');
  assert.equal(registeredValueLabel({ ...entry, value: undefined, state: 'not_detected' }), '미등록');
  assert.equal(registeredValueLabel({ ...entry, value: '0', state: 'not_detected' }), '미등록');
  assert.equal(registeredValueLabel({ ...entry, state: 'trace' }), '미량');
  assert.equal(registeredValueLabel({ ...entry, state: 'conflict' }), '확인 필요');
  assert.equal(registeredValueLabel({ ...entry, state: 'none_declared' }), '없음 표시');
  assert.equal(registeredValueLabel({ ...entry, state: 'bounded', operator: 'lt', value: '0.5', unit: 'g' }), '0.5 g 미만');
  assert.equal(registeredValueLabel({ ...entry, state: 'bounded', operator: undefined }), '확인 필요');
  assert.equal(registeredValueLabel({ ...entry, state: 'dash' }), '—');
});

test('unregistered products stay out of lookup, while malformed saved records are detectable without crashing', () => {
  assert.equal(hasRegisteredNutrition({}), false);
  assert.equal(hasRegisteredNutrition({ nutrition: null }), false);
  assert.equal(hasRegisteredNutrition({ nutrition: record('photo'), nutritionRegistrationMode: 'mixed' }), true);
  for (const nutrition of [{}, 'invalid', { ...record('photo'), origin: 'unknown' }, { ...record('photo'), required: [null] }, { ...record('photo'), required: [{ ...entry, alternatives: null }] }, { ...record('reference'), provenance: { name: {} } }]) {
    assert.equal(hasRegisteredNutrition({ nutrition }), true);
    assert.equal(readRegisteredNutrition(nutrition), undefined);
  }
});

test('legacy whole-unit records without a valueBasis marker remain whole-unit on lookup', () => {
  const saved = converted();
  delete saved.valueBasis;
  assert.ok(readRegisteredNutrition(saved));
  assert.equal(registeredValueLabel(saved.required[0]), '600 kcal');
  assert.equal(registeredBasisLabel(saved), '1개 전체(300 g)당');
});

test('saved dates use the actual timestamp in Korea, with no invented fallback date', () => {
  assert.equal(registeredDateLabel('2026-12-15T16:00:00Z'), '2026.12.16');
  assert.equal(registeredDateLabel(undefined), '확인 필요');
  assert.equal(registeredDateLabel('invalid'), '확인 필요');
});

test('cloud product lookup returns saved nutrition unchanged using only the signed-in owner projection', async () => {
  const old = global.fetch, calls = [], saved = record('reference');
  const response = data => ({ ok: true, status: 200, json: async () => data });
  global.fetch = async (url, options) => { calls.push([url, options]); return response(url.includes('/auth/')
    ? { access_token: 'jwt', refresh_token: 'r', expires_in: 3600, user: { id: 'u1' } }
    : [{ products: [{ id: 'p1', name: '물품', unit: '개', nutrition: saved, nutritionRevision: 2 }, { id: 'p2', name: '미등록', unit: '개' }] }]); };
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw');
    const products = await client.loadProducts();
    assert.deepEqual(products[0].nutrition, saved);
    assert.equal(products[0].nutritionRevision, 2);
    assert.equal(products[1].nutrition, undefined);
    const [url, options] = calls.at(-1), parsed = new URL(url);
    assert.equal(parsed.searchParams.get('user_id'), 'eq.u1');
    assert.equal(parsed.searchParams.get('select'), 'revision,products:payload->records->collections->products');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer jwt');
    assert.equal(calls.length, 2, 'lookup must not write or request business/user records');
  } finally { global.fetch = old; }
});
