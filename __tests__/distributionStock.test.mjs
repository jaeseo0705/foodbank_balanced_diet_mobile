import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { buildInventory } = await import('../src/lib/fmsInventory.ts');
const { buildDistributionStock, distributionCollections } = await import('../src/lib/distributionStock.ts');

const blank = () => ({ revision: 7, ...Object.fromEntries(distributionCollections.map(key => [key, []])), products: [
  { id: 'bread', name: '빵', unit: '개', category: '빵류', nutritionRegistrationMode: 'mixed', deadlineType: '소비기한' },
  { id: 'milk', name: '우유', unit: '팩', category: '유제품', deadlineType: '유통기한', nutrition: { example: 'keep' } },
  { id: 'set', name: '꾸러미', unit: '개', category: '가공식품' },
] });
const line = (productId, quantity, location = 'A', expiryDate = '2026-12-10', extras = {}) => ({ productId, quantity, location, expiryDate, ...extras });
const record = (date, ...items) => ({ date, items });
function sums(value) {
  return value.products.map(product => Math.round(value.lots.filter(lot => lot.productId === product.id).reduce((n, lot) => n + lot.quantity, 0) * 1000000) / 1000000);
}
function sameTotals(db) {
  const value = buildDistributionStock(db);
  assert.deepEqual(value.products.map(p => p.quantity), buildInventory(db).map(p => p.quantity));
  assert.deepEqual(sums(value), value.products.map(p => p.quantity));
  return value;
}

test('distribution snapshot does not invent stock and keeps product nutrition and flags separate', () => {
  const db = blank(), value = sameTotals(db);
  assert.equal(value.revision, 7); assert.deepEqual(value.lots, []);
  assert.equal(value.products[0].mixed, true); assert.equal(value.products[1].enabled, true);
  assert.deepEqual(value.products[1].nutrition, { example: 'keep' });
  assert.deepEqual(value.warnings, []);
});
test('consumed early-expiry stock does not keep appearing as remaining urgent stock', () => {
  const db = blank();
  db.donations = [record('2026-12-01', line('bread', 5, 'A', '2026-12-03'), line('bread', 8, 'A', '2026-12-10'))];
  db.provisions = [record('2026-12-02', { productId: 'bread', quantity: 6 })];
  const value = sameTotals(db);
  assert.equal(value.lots.length, 1);
  assert.equal(value.lots[0].expiryDate, '2026-12-10'); assert.equal(value.lots[0].quantity, 7);
  assert.equal(value.lots[0].deadlineType, '소비기한');
});
test('specified issue location and expiry restrict which bucket is consumed', () => {
  const db = blank();
  db.donations = [record('2026-12-01', line('bread', 5, 'A', '2026-12-03'), line('bread', 8, 'B', '2026-12-10'))];
  db.provisions = [record('2026-12-02', line('bread', 3, 'B', '2026-12-10'))];
  const value = sameTotals(db);
  assert.deepEqual(value.lots.map(lot => [lot.location, lot.expiryDate, lot.quantity]).sort((a, b) => a[0].localeCompare(b[0])), [['A', '2026-12-03', 5], ['B', '2026-12-10', 5]]);
});
test('storage moves preserve each expiry and deadline type without adding stock', () => {
  const db = blank();
  db.donations = [record('2026-12-01', line('bread', 2, '', '2026-12-03'), line('bread', 5, '', '2026-12-10'))];
  db.stockMovements = [{ date: '2026-12-02', productId: 'bread', quantity: 4, fromLocation: '미지정', toLocation: '출고대' }];
  const value = sameTotals(db), moved = value.lots.filter(lot => lot.location === '출고대');
  assert.deepEqual(moved.map(lot => [lot.expiryDate, lot.quantity, lot.deadlineType]), [['2026-12-03', 2, '소비기한'], ['2026-12-10', 2, '소비기한']]);
  assert.equal(value.products[0].quantity, 7);
});
test('a location move cannot manufacture stock in the destination when its source is short', () => {
  const db = blank(); db.donations = [record('2026-12-01', line('bread', 2))];
  db.stockMovements = [{ date: '2026-12-02', productId: 'bread', quantity: 3, fromLocation: 'A', toLocation: 'B' }];
  assert.throws(() => buildDistributionStock(db), /보관장소의 재고가 부족/);
});
test('only confirmed incoming transfers count, while cancellation leaves the lots unchanged', () => {
  const db = blank();
  db.transfers = [
    { ...record('2026-12-01', line('bread', 30)), direction: 'in', status: '등록' },
    { ...record('2026-12-01', line('bread', 8)), direction: 'in', status: '확정' },
    { ...record('2026-12-02', line('bread', 3)), direction: 'out', status: '등록' },
    { ...record('2026-12-02', line('bread', 2)), direction: 'out', status: '취소' },
  ];
  db.donations = [{ ...record('2026-12-01', line('bread', 90)), status: '취소' }];
  db.disposals = [{ ...record('2026-12-02', line('bread', 40)), status: '취소' }];
  assert.equal(sameTotals(db).products[0].quantity, 5);
});
test('split and set transformations consume ingredients and produce exactly the FMS totals', () => {
  const db = blank(); db.donations = [record('2026-12-01', line('bread', 10), line('milk', 4))];
  db.splits = [{ date: '2026-12-02', productId: 'bread', quantity: 2, targetProductId: 'milk', targetQuantity: 6, location: 'A', expiryDate: '2026-12-10' }];
  db.sets = [{ date: '2026-12-03', productId: 'set', quantity: 2, location: 'A', expiryDate: '2026-12-10', items: [line('bread', 1), line('milk', 2)] }];
  assert.deepEqual(sameTotals(db).products.map(product => product.quantity), [6, 6, 2]);
});
test('a later receipt settles a backdated unqualified issue', () => {
  const db = blank();
  db.provisions = [record('2026-12-01', { productId: 'bread', quantity: 3 })];
  db.donations = [record('2026-12-02', line('bread', 8))];
  assert.equal(sameTotals(db).lots[0].quantity, 5);
});
test('unresolved restricted debt excludes only that product lots and preserves FMS totals', () => {
  const db = blank();
  db.provisions = [record('2026-12-01', line('bread', 3, 'missing-location'))];
  db.donations = [record('2026-12-02', line('bread', 8, 'A'), line('milk', 2, 'A'))];
  const value = buildDistributionStock(db);
  assert.deepEqual(value.products.map(p => p.quantity), [5, 2, 0]);
  assert.deepEqual(value.lots.map(lot => lot.productId), ['milk']);
  assert.ok(value.warnings.some(message => /빵.*추천에서 제외/.test(message)));
});
test('same product/location/date with conflicting deadline labels stays explicitly unknown', () => {
  const db = blank();
  db.donations = [record('2026-12-01', line('bread', 2, 'A', '2026-12-10', { deadlineType: '유통기한' }), line('bread', 3, 'A', '2026-12-10', { deadlineType: '소비기한' }))];
  const value = sameTotals(db);
  assert.equal(value.lots.length, 1); assert.equal(value.lots[0].deadlineType, '기한구분 미확인');
  assert.ok(value.warnings.length > 0);
});
test('an emptied lot does not poison a later same-bucket receipt with an old deadline type', () => {
  const db = blank();
  db.donations = [record('2026-12-01', line('bread', 2, 'A', '2026-12-10', { deadlineType: '유통기한' })), record('2026-12-03', line('bread', 3, 'A', '2026-12-10', { deadlineType: '소비기한' }))];
  db.provisions = [record('2026-12-02', line('bread', 2))];
  const value = sameTotals(db);
  assert.equal(value.lots[0].deadlineType, '소비기한');
});
test('six-decimal quantities and duplicate decimal receipts match aggregate inventory', () => {
  const db = blank();
  db.adjustments = [{ productId: 'bread', quantity: 0.1 }, { productId: 'bread', quantity: 0.2 }];
  assert.equal(sameTotals(db).lots[0].quantity, 0.3);
  db.adjustments = [{ productId: 'bread', quantity: 0.000001 }];
  assert.equal(sameTotals(db).lots[0].quantity, 0.000001);
});
test('invalid dates, revisions, duplicate product IDs and invalid moves fail without source mutation', () => {
  const db = blank(); db.donations = [record('2026-12-01', line('bread', 2, 'A', '2026-02-30'))];
  assert.throws(() => buildDistributionStock(db), /기한 날짜/);
  db.donations = [record('2026-12-01', line('bread', 2))];
  const before = JSON.stringify(db); buildDistributionStock(db); assert.equal(JSON.stringify(db), before);
  assert.throws(() => buildDistributionStock({ ...db, revision: -1 }), /자료 형식/);
  assert.throws(() => buildDistributionStock({ ...db, stockMovements: undefined }), /자료 형식/);
  assert.throws(() => buildDistributionStock({ ...db, products: [...db.products, db.products[0]] }), /자료 형식/);
});
