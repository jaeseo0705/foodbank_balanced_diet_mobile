import './loadTypescript.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const { recommendDistribution, reviewDistribution, validDistributionDate } = await import('../src/lib/distributionRecommendation.ts');
const product = (id, values = {}) => ({ id, name: id, barcode: '', category: '가공식품', unit: '개', quantity: 10, mixed: false, unsafe: false, enabled: true, ...values });
const lot = (id, productId, values = {}) => ({ id, productId, location: '창고A', expiryDate: '2026-12-20', deadlineType: '소비기한', quantity: 10, ...values });
const stock = (products, lots) => ({ revision: 1, products, lots, warnings: [] });
const options = values => ({ recipients: 10, distributionDate: '2026-12-02', nearExpiryDays: 7, maxItems: 5, priorityLotIds: [], includeUndated: true, ...values });
const nutrition = (calories, protein, sodium = 10, fat = 0, unit = '개') => ({ fmsUnit: unit, valueBasis: 'fms_unit', origin: 'manual',
  package: { quantity: '100', unit: 'g' }, basis: { type: 'total_package', quantity: '100', unit: 'g' },
  required: [ ['A001', '열량', 'kcal', calories], ['A009', '단백질', 'g', protein], ['A002', '나트륨', 'mg', sodium], ['A007', '포화지방', 'g', fat] ]
    .filter(([, , , value]) => value !== null).map(([code, name, unit, value]) => ({ code, name, unit, value: String(value), state: value === 0 ? 'explicit_zero' : 'exact' })) });

test('everyone receives an identical product and quantity; separate bread products cannot cover a shortage', () => {
  const data = stock([product('A', { quantity: 7 }), product('B', { quantity: 3 })], [lot('a', 'A', { quantity: 7, expiryDate: '2026-12-03' }), lot('b', 'B', { quantity: 3, expiryDate: '2026-12-03' })]);
  const result = recommendDistribution(data, options());
  assert.equal(result.feasible, false); assert.equal(result.rows.length, 0);
  assert.equal(result.urgentUnallocated.length, 2);
});
test('the same product across receipts can combine to serve everyone', () => {
  const data = stock([product('A')], [lot('a', 'A', { quantity: 7 }), lot('b', 'A', { quantity: 3 })]);
  const before = JSON.stringify(data), result = recommendDistribution(data, options());
  assert.equal(result.feasible, true); assert.equal(result.rows[0].perPersonQuantity, 1); assert.equal(result.rows[0].totalQuantity, 10);
  assert.deepEqual(result.rows[0].lots.map(l => l.quantity), [7, 3]);
  assert.equal(JSON.stringify(data), before);
});
test('near-expiry stock precedes nutritional/category variety and FEFO consumes only remaining lots', () => {
  const data = stock([product('A'), product('B', { category: '육류', nutrition: nutrition(100, 20) })], [lot('a', 'A', { expiryDate: '2026-12-03' }), lot('b', 'B')]);
  const result = recommendDistribution(data, options({ maxItems: 1 }));
  assert.equal(result.rows[0].productId, 'A'); assert.ok(result.rows[0].reasons.some(r => r.includes('기한 임박')));
  const usedUp = stock([product('A', { quantity: 20 })], [lot('old', 'A', { expiryDate: '2026-12-03' }), lot('later', 'A')]);
  assert.equal(recommendDistribution(usedUp, options()).rows[0].lots[0].lotId, 'old');
});
test('expired stock cannot support a common quantity at the planned future date', () => {
  const data = stock([product('A', { quantity: 20 })], [lot('expired', 'A', { quantity: 15, expiryDate: '2026-12-03' }), lot('valid', 'A', { quantity: 5, expiryDate: '2026-12-20' })]);
  const result = recommendDistribution(data, options({ distributionDate: '2026-12-04' }));
  assert.equal(result.feasible, false); assert.equal(result.rows.length, 0); assert.ok(result.warnings.some(s => s.includes('기한이 지난')));
});
test('both sell-by and use-by dates stay conservative without inventing grace days', () => {
  for (const deadlineType of ['유통기한', '소비기한']) {
    const data = stock([product('A')], [lot('a', 'A', { deadlineType, expiryDate: '2026-12-01' })]);
    assert.equal(recommendDistribution(data, options()).rows.length, 0);
  }
});
test('optional priority selection consumes that warehouse lot before ordinary earliest-expiry choices', () => {
  const data = stock([product('A', { quantity: 20 }), product('B')], [lot('near', 'A', { expiryDate: '2026-12-03' }), lot('selected', 'A', { location: '문 앞', expiryDate: '2026-12-20' }), lot('b', 'B')]);
  const result = recommendDistribution(data, options({ priorityLotIds: ['selected'], maxItems: 1 }));
  assert.equal(result.feasible, true); assert.equal(result.rows[0].lots.length, 1); assert.equal(result.rows[0].lots[0].lotId, 'selected');
  assert.equal(result.urgentUnallocated[0].lotId, 'near');
});
test('each selected lot is represented and small priority lots can combine with later stock', () => {
  const data = stock([product('A')], [lot('selected1', 'A', { quantity: 7 }), lot('selected2', 'A', { quantity: 3 })]);
  const result = recommendDistribution(data, options({ priorityLotIds: ['selected1', 'selected2'] }));
  assert.equal(result.feasible, true); assert.deepEqual(result.rows[0].lots.map(l => l.quantity), [7, 3]);
});
test('when selected lots outnumber people, identical quantities expand explicitly rather than silently dropping a lot', () => {
  const data = stock([product('A', { quantity: 2 })], [lot('a', 'A', { quantity: 1 }), lot('b', 'A', { quantity: 1 })]);
  const result = recommendDistribution(data, options({ recipients: 1, priorityLotIds: ['a', 'b'] }));
  assert.equal(result.feasible, true); assert.equal(result.rows[0].perPersonQuantity, 2); assert.equal(result.rows[0].lots.length, 2);
  assert.ok(result.rows[0].reasons.some(s => s.includes('수량 확대')));
});
test('insufficient required product produces an explicit infeasibility issue even if other food is available', () => {
  const data = stock([product('A', { quantity: 7 }), product('B')], [lot('a', 'A', { quantity: 7 }), lot('b', 'B')]);
  const result = recommendDistribution(data, options({ priorityLotIds: ['a'] }));
  assert.equal(result.feasible, false); assert.ok(result.issues.some(s => s.includes('A') && s.includes('부족')));
});
test('unavailable or excluded priority lots never disappear silently', () => {
  const data = stock([product('A')], [lot('a', 'A', { expiryDate: '' })]);
  const missing = recommendDistribution(data, options({ priorityLotIds: ['missing'] }));
  assert.equal(missing.feasible, false); assert.ok(missing.issues.some(s => s.includes('사라졌')));
  const excluded = recommendDistribution(data, options({ priorityLotIds: ['a'], includeUndated: false }));
  assert.equal(excluded.feasible, false); assert.ok(excluded.issues.some(s => s.includes('기한 미등록')));
});
test('required products can expand a soft item count and no required item is discarded', () => {
  const data = stock([product('A'), product('B')], [lot('a', 'A'), lot('b', 'B')]);
  const result = recommendDistribution(data, options({ maxItems: 1, priorityLotIds: ['a', 'b'] }));
  assert.equal(result.feasible, true); assert.equal(result.rows.length, 2); assert.ok(result.warnings.some(s => s.includes('목표 품목 수')));
});
test('unsafe, disabled, nonfood and missing-unit masters cannot enter recommendations', () => {
  const products = [product('unsafe', { unsafe: true }), product('disabled', { enabled: false }), product('soap', { category: '생활용품' }), product('unit', { unit: '' })];
  const result = recommendDistribution(stock(products, products.map(p => lot(`l-${p.id}`, p.id))), options());
  assert.equal(result.rows.length, 0); assert.equal(result.feasible, false); assert.ok(result.warnings.length >= 4);
});
test('unregistered date can be opted out; same-day dated stock remains eligible and urgent', () => {
  const data = stock([product('A'), product('B')], [lot('a', 'A', { expiryDate: '' }), lot('b', 'B', { expiryDate: '2026-12-02' })]);
  assert.equal(recommendDistribution(data, options({ includeUndated: false })).rows.length, 1);
  assert.equal(recommendDistribution(data, options()).rows.length, 2);
});
test('fractional manual quantities use exact six-place stock arithmetic', () => {
  const data = stock([product('A', { quantity: 0.3, unit: 'kg' })], [lot('a', 'A', { quantity: 0.3 })]);
  const result = reviewDistribution(data, options({ recipients: 3 }), [{ productId: 'A', perPersonQuantity: 0.1 }]);
  assert.equal(result.feasible, true); assert.equal(result.rows[0].totalQuantity, 0.3); assert.equal(result.rows[0].remainingQuantity, 0);
  const short = stock([product('A', { quantity: 0.299999, unit: 'kg' })], [lot('a', 'A', { quantity: 0.299999 })]);
  assert.equal(reviewDistribution(short, options({ recipients: 3 }), [{ productId: 'A', perPersonQuantity: 0.1 }]).feasible, false);
});
test('manual removal requires priority deselection, and new manual additions remain common and bounded', () => {
  const data = stock([product('A'), product('B')], [lot('a', 'A'), lot('b', 'B')]);
  const result = reviewDistribution(data, options({ priorityLotIds: ['a'] }), [{ productId: 'A', perPersonQuantity: 0 }, { productId: 'B', perPersonQuantity: 1 }]);
  assert.equal(result.feasible, false); assert.ok(result.issues.some(s => s.includes('우선 선정')));
  const revised = reviewDistribution(data, options(), [{ productId: 'A', perPersonQuantity: 0 }, { productId: 'B', perPersonQuantity: 1 }]);
  assert.equal(revised.feasible, true); assert.equal(revised.rows.length, 1); assert.equal(revised.rows[0].productId, 'B');
});
test('duplicate manual products or stock lots cannot reuse the same physical stock twice', () => {
  const data = stock([product('A')], [lot('a', 'A')]);
  assert.throws(() => reviewDistribution(data, options(), [{ productId: 'A', perPersonQuantity: 1 }, { productId: 'A', perPersonQuantity: 1 }]), /한 번/);
  assert.throws(() => recommendDistribution(stock([product('A', { quantity: 20 })], [lot('a', 'A'), lot('a', 'A')]), options()), /재고 구분/);
});
test('stock snapshot quantity cannot be inflated by inconsistent lots, while conservatively missing lots remain unavailable', () => {
  assert.throws(() => recommendDistribution(stock([product('A', { quantity: 5 })], [lot('a', 'A')]), options()), /합계/);
  const data = stock([product('A', { quantity: 20 })], []); data.warnings.push('재고 구분 확인 필요');
  const result = recommendDistribution(data, options()); assert.equal(result.feasible, false); assert.ok(result.warnings.includes('재고 구분 확인 필요'));
});
test('mixed products ignore stale master nutrition; missing metrics remain unknown, not numerical zero claims', () => {
  const data = stock([product('bread', { mixed: true, nutrition: nutrition(500, 20) }), product('rice', { nutrition: nutrition(100, null, 0, null) })], [lot('b', 'bread'), lot('r', 'rice')]);
  const result = recommendDistribution(data, options());
  assert.equal(result.nutrition.energyKcal.value, 100); assert.equal(result.nutrition.energyKcal.knownItems, 1); assert.equal(result.nutrition.energyKcal.totalItems, 2);
  assert.equal(result.nutrition.sodiumMg.value, 0); assert.equal(result.nutrition.sodiumMg.knownItems, 1);
  assert.equal(result.nutrition.proteinG.knownItems, 0); assert.ok(result.warnings.some(s => s.includes('0을 뜻하지')));
});
test('without imminent priorities the recommendation first broadens food categories', () => {
  const data = stock([product('a1', { category: '곡물류', nutrition: nutrition(200, 3) }), product('a2', { category: '곡물류', nutrition: nutrition(200, 2) }), product('b', { category: '육류', nutrition: nutrition(200, 20) })], [lot('l1', 'a1'), lot('l2', 'a2'), lot('lb', 'b')]);
  const result = recommendDistribution(data, options({ maxItems: 2 }));
  assert.equal(new Set(result.rows.map(row => data.products.find(p => p.id === row.productId).category)).size, 2);
});
test('unknown sodium cannot earn the benefit of a claimed zero-sodium food', () => {
  const data = stock([product('unknown'), product('known', { nutrition: nutrition(200, 0, 0, 0) })], [lot('lu', 'unknown'), lot('lk', 'known')]);
  assert.equal(recommendDistribution(data, options({ maxItems: 1 })).rows[0].productId, 'known');
});
test('staff-specified parcel goals influence known alternatives without inventing a default dietary target', () => {
  const data = stock([product('A', { nutrition: nutrition(1000, 0) }), product('B', { nutrition: nutrition(100, 0) })], [lot('a', 'A'), lot('b', 'B')]);
  const result = recommendDistribution(data, options({ maxItems: 1, targets: { energyKcal: 100 } }));
  assert.equal(result.rows[0].productId, 'B');
});
test('invalid dates and option values are rejected without creating an apparent recommendation', () => {
  const data = stock([product('A')], [lot('a', 'A')]);
  assert.equal(validDistributionDate('2026-02-30'), false); assert.equal(validDistributionDate('2028-02-29'), true);
  for (const change of [{ recipients: 0 }, { recipients: 1.5 }, { maxItems: 21 }, { nearExpiryDays: -1 }, { distributionDate: '2026-13-01' }, { targets: { proteinG: -1 } }]) assert.throws(() => recommendDistribution(data, options(change)));
  assert.throws(() => recommendDistribution(stock([product('A')], [lot('a', 'A', { expiryDate: '2026-02-30' })]), options()), /기한 날짜/);
  assert.throws(() => reviewDistribution(data, options(), [{ productId: 'A', perPersonQuantity: 1.0000001 }]));
  assert.throws(() => reviewDistribution(data, options(), [{ productId: 'A', perPersonQuantity: 0.00000000001 }]));
});
test('urgent leftovers are reported even when some recipients cannot be covered', () => {
  const data = stock([product('A', { quantity: 25 })], [lot('a', 'A', { quantity: 25, expiryDate: '2026-12-03' })]);
  const result = recommendDistribution(data, options());
  assert.equal(result.rows[0].totalQuantity, 10); assert.equal(result.urgentUnallocated[0].quantity, 15);
});

test('mass and volume quantities can be automatically shared below one FMS unit without splitting count packages', () => {
  for (const [unit, total, recipients, expected] of [['kg', 20, 100, 0.2], ['L', 0.3, 3, 0.1], ['킬로그램', 20, 100, 0.2], ['리터', 0.3, 3, 0.1], ['그램', 500, 100, 1]]) {
    const data = stock([product('A', { unit, quantity: total })], [lot('a', 'A', { quantity: total })]);
    const result = recommendDistribution(data, options({ recipients }));
    assert.equal(result.feasible, true, unit); assert.equal(result.rows[0].perPersonQuantity, expected, unit);
    assert.equal(result.rows[0].totalQuantity, Math.round(expected * recipients * 1000000) / 1000000);
  }
  assert.equal(recommendDistribution(stock([product('A', { quantity: 2 })], [lot('a', 'A', { quantity: 2 })]), options({ recipients: 3 })).rows.length, 0);
});
test('automatic fractional defaults round downward to a gram or millilitre rather than overdrawing stock', () => {
  const data = stock([product('A', { unit: 'kg', quantity: 1 })], [lot('a', 'A', { quantity: 1 })]);
  const result = recommendDistribution(data, options({ recipients: 3 }));
  assert.equal(result.rows[0].perPersonQuantity, 0.333); assert.equal(result.rows[0].totalQuantity, 0.999); assert.equal(result.rows[0].remainingQuantity, 0.001);
});
test('selected mass lots reserve a measured step, allowing common fractional quantities and finer explicit manual choices', () => {
  const data = stock([product('A', { unit: 'kg', quantity: 0.3 })], [lot('a', 'A', { quantity: 0.3 })]);
  const result = recommendDistribution(data, options({ recipients: 3, priorityLotIds: ['a'] }));
  assert.equal(result.rows[0].perPersonQuantity, 0.1);
  const fine = reviewDistribution(data, options({ recipients: 3, priorityLotIds: ['a'] }), [{ productId: 'A', perPersonQuantity: 0.0001 }]);
  assert.equal(fine.feasible, true); assert.equal(fine.rows[0].totalQuantity, 0.0003);
});
test('a late selected lot cannot earn an imminent-expiry reason when the imminent stock is left behind', () => {
  const data = stock([product('A', { quantity: 20 })], [lot('near', 'A', { expiryDate: '2026-12-03' }), lot('selected', 'A')]);
  const result = recommendDistribution(data, options({ priorityLotIds: ['selected'] }));
  assert.equal(result.rows[0].reasons.some(reason => reason.includes('기한 임박')), false);
  assert.equal(result.urgentUnallocated[0].lotId, 'near');
});
test('more than twenty mandatory products reports infeasibility while keeping the returned basket bounded', () => {
  const products = Array.from({ length: 21 }, (_, index) => product(`p${index}`));
  const lots = products.map(p => lot(`l-${p.id}`, p.id));
  const result = recommendDistribution(stock(products, lots), options({ priorityLotIds: lots.map(l => l.id) }));
  assert.equal(result.feasible, false); assert.equal(result.rows.length, 20); assert.ok(result.issues.some(message => message.includes('20품목')));
});
test('a feasible parcel below the soft target item count includes a visible explanation', () => {
  const result = recommendDistribution(stock([product('A')], [lot('a', 'A')]), options({ maxItems: 5 }));
  assert.equal(result.feasible, true); assert.ok(result.warnings.some(message => message.includes('목표 품목 수보다 적게')));
});


test('explicit parcel goals evaluate the actual fractional common quantity, not one whole FMS unit', () => {
  const data = stock([
    product('A', { unit: 'kg', quantity: 20, nutrition: nutrition(500, 20, 10, 0, 'kg') }),
    product('B', { unit: '팩', quantity: 100, nutrition: nutrition(80, 4, 10, 0, '팩') }),
  ], [lot('a', 'A', { quantity: 20 }), lot('b', 'B', { quantity: 100 })]);
  const result = recommendDistribution(data, options({ recipients: 100, maxItems: 1, targets: { energyKcal: 100 } }));
  assert.equal(result.rows[0].productId, 'A');
  assert.equal(result.rows[0].perPersonQuantity, 0.2);
  assert.equal(result.nutrition.energyKcal.value, 100);
});
