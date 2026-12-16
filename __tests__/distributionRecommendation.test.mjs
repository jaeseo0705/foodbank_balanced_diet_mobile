import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { recommendParcel, lastIncluded, parcelQuantity, readParcelOptions, urgentCandidates, siblingGroups, lastDistributionDay } = await import('../src/lib/distributionRecommendation.ts');
const { planCandidates } = await import('../src/lib/distributionPlan.ts');
const units = { A001: 'kcal', A002: 'mg', A003: 'g', A004: 'g', A007: 'g', A009: 'g' };
// [energy, sodium, carbohydrate, sugar, saturated fat, protein] for 100 g of a 100 g pack.
const label = (unit, values, weight = 100) => ({ fmsUnit: unit, valueBasis: 'label', origin: 'photo', package: { quantity: String(weight), unit: 'g' }, basis: { type: 'per_quantity', quantity: '100', unit: 'g' },
  required: Object.keys(units).map((code, i) => ({ code, name: code, state: values[i] ? 'exact' : 'explicit_zero', value: String(values[i]), unit: units[code] })), additional: [] });
const food = (id, category, expiryDate = '2027-06-01', values, patch = {}) => ({ expiryDate, stock: patch.quantity ?? 100,
  product: { id, name: id, barcode: '', category, unit: '개', quantity: 100, mixed: false, unsafe: false, enabled: true, ...(values ? { nutrition: label(patch.unit ?? '개', values) } : {}), ...patch } });
const build = foods => ({ revision: 1, warnings: [], products: foods.map(item => item.product), lots: foods.filter(item => item.stock > 0).map(item => ({ id: `lot-${item.product.id}`, productId: item.product.id, location: 'A', expiryDate: item.expiryDate, deadlineType: '소비기한', quantity: item.stock })) });
const options = patch => ({ recipients: 30, day: '2026-12-18', maxItems: 5, nearDays: 3, priority: [], ...patch });
const names = (foods, patch, history) => recommendParcel(build(foods), options(patch), history).map(item => item.productId);
const plan = (id, date, ids) => ({ id, revision: 1, date, updatedAt: '', items: ids.map(productId => ({ productId })) });
// 2026-12-18 is a Friday. Dates are weekdays so that the weekend rule below does not change them.
const soon = '2026-12-18', breads = ['빵1', '빵2', '빵3', '빵4'].map((id, i) => food(id, '빵류', i > 1 ? '2026-12-21' : '2026-12-18'));
const tofu = food('두부', '가공식품', '2026-12-21', [80, 10, 2, 0, 0.8, 8]), cabbage = food('양배추', '채소류', ''), tuna = food('참치', '가공식품', '2027-08-30', [130, 390, 0, 0, 0.8, 20]);

test('near-expiry products come first, at most two of one category, and the rest is spread over other categories', () => {
  assert.deepEqual(names([...breads, tofu, cabbage, tuna]), ['빵1', '두부', '빵2', '양배추', '참치']);
});
const list = ['곡물류', '육류', '어패류', '채소류', '과일류', '유제품', '빵류', '가공식품', '음료류', '기타'];
// Saves each recommendation as a weekly plan and returns what every week received.
function weeks(foods, count, patch) {
  const plans = [], result = [];
  for (let i = 0; i < count; i++) {
    const day = new Date(Date.UTC(2026, 11, 18 + i * 7)).toISOString().slice(0, 10), ids = names(foods, { day, ...patch }, lastIncluded(plans, day, 'current'));
    plans.push(plan(`week${i}`, day, ids)); result.push(ids);
  }
  return result;
}
test('categories have no rank: every category gets a turn before one is used again', () => {
  for (const order of [list, [...list].reverse()]) {
    const result = weeks(order.map(category => food(category, category)), 4, { maxItems: 5 });
    assert.equal(new Set([...result[0], ...result[1]]).size, 10); assert.equal(new Set([...result[2], ...result[3]]).size, 10);
  }
});
test('the product with the soonest expiry is not repeated every week when places and categories do not divide evenly', () => {
  const foods = list.slice(0, 9).map((category, i) => food(category, category, `2028-0${i + 1}-01`)), given = weeks(foods, 9, { maxItems: 5 }).flat();
  const times = foods.map(item => given.filter(id => id === item.product.id).length); assert.ok(Math.max(...times) - Math.min(...times) <= 1, String(times));
});
test('products of one category also take turns, even without an expiry date or enough stock', () => {
  const foods = [food('가', '육류', '2027-06-01', [130, 90, 0, 0, 0.8, 24]), food('나', '육류', '', [320, 950, 4, 1, 11, 14]), food('다', '육류', '', undefined, { quantity: 3 })];
  assert.deepEqual(weeks(foods, 6, { maxItems: 1 }).flat(), ['가', '나', '다', '가', '나', '다']);
});
test('only other plans up to that day count as earlier plans', () => {
  const plans = [plan('a', '2026-12-11', ['x', 'y']), plan('b', '2026-12-04', ['x', 'z']), plan('c', '2026-12-25', ['z']), plan('me', '2026-12-18', ['y', 'w'])];
  assert.deepEqual(Object.fromEntries(lastIncluded(plans, '2026-12-18', 'me')), { x: { date: '2026-12-11', times: 2 }, y: { date: '2026-12-11', times: 1 }, z: { date: '2026-12-04', times: 1 } });
});
test('a category is repeated only after the others are in, and near-expiry food keeps its place whatever was given before', () => {
  assert.deepEqual(names([food('쌀1', '곡물류'), food('쌀2', '곡물류', '2027-06-02'), food('고기', '육류', '2027-06-03'), food('사탕', '기타', '2027-06-04')], { maxItems: 4 }).at(-1), '쌀2');
  // 빵1 and 빵2 expire first and on the same day; the one given before waits, but both stay ahead.
  assert.deepEqual(names([...breads, cabbage], { maxItems: 2 }, new Map([['빵1', { date: '2026-12-17', times: 3 }]])), ['빵2', '빵1']);
});
test('가공식품 and 기타 hold different foods, so a small food bank can still fill the parcel with them', () => {
  const processed = ['가', '나', '다', '라'].map(id => food(id, '가공식품')), vegetables = ['배추', '무', '파'].map(id => food(id, '채소류'));
  assert.deepEqual(names(processed), ['가', '나', '다', '라']); assert.deepEqual(names(vegetables), ['무', '배추']);
  const mixed = names([...processed, ...vegetables], { maxItems: 5 }); assert.equal(mixed.filter(id => ['배추', '무', '파'].includes(id)).length, 2);
  assert.equal(names([food('빈분류', ''), food('기타1', '기타'), food('기타2', '기타')]).length, 3);
});
test('every product left out can be included by priority, beyond the two-per-category limit and without stock', () => {
  const unrecorded = food('미입력', '빵류', '', undefined, { quantity: 0 }), unknown = food('과자', '가공식품'), foods = [...breads, tofu, cabbage, tuna, unrecorded, unknown];
  const left = foods.map(item => item.product.id).filter(id => !names(foods).includes(id));
  for (const id of left) assert.ok(names(foods, { priority: [id === '미입력' ? 'product:미입력' : `lot-${id}`] }).includes(id), id);
  const all = names(foods, { priority: [...breads.map(item => `lot-${item.product.id}`), 'product:과자', 'product:미입력'] });
  assert.equal(all.length, 6); assert.ok(breads.every(item => all.includes(item.product.id)));
});
test('expired, unsafe, disabled and non-food products are never recommended, even when chosen as priority', () => {
  const foods = [food('지난빵', '빵류', '2026-12-17'), food('위해', '육류', soon, undefined, { unsafe: true }), food('중지', '육류', soon, undefined, { enabled: false }), food('비누', '생활용품', soon), cabbage];
  assert.deepEqual(names(foods, { priority: foods.slice(0, 4).map(item => `lot-${item.product.id}`) }), ['양배추']);
});
test('a product short of stock is still recommended, after one of the same category that reaches more people', () => {
  assert.deepEqual(names([food('적음', '육류', '2027-01-01', undefined, { quantity: 5 }), food('많음', '육류')], { maxItems: 1 }), ['많음']);
  assert.deepEqual(names([food('적음', '육류', soon, undefined, { quantity: 5 }), food('많음', '육류')], { maxItems: 1 }), ['적음']);
  assert.deepEqual(names([food('적음', '육류', '2027-01-01', undefined, { quantity: 5 })]), ['적음']);
});
test('within one category the product with more protein and less sodium, saturated fat and sugar for its energy is preferred', () => {
  const foods = [food('가', '육류', '2027-01-01', [320, 950, 4, 1, 11, 14]), food('나', '육류', '2027-06-01', [130, 90, 0, 0, 0.8, 24]), food('다', '육류')];
  assert.deepEqual(names(foods, { maxItems: 2 }), ['나', '가']);
});
test('an optional goal prefers what is still missing but does not displace near-expiry food', () => {
  const foods = [food('고기1', '육류', '2027-01-01', [100, 50, 0, 0, 1, 10]), food('고기2', '육류', '2027-01-01', [250, 900, 0, 0, 9, 30]), food('급한빵', '빵류', soon)];
  assert.deepEqual(names(foods, { maxItems: 2 }), ['급한빵', '고기1']); assert.deepEqual(names(foods, { maxItems: 2, proteinG: 40 }), ['급한빵', '고기2']);
});
test('the same stock and conditions always give the same parcel regardless of record order', () => {
  const foods = [...breads, tofu, cabbage, tuna]; assert.deepEqual(names(foods), names([...foods].reverse()));
});
test('counted units stay whole while bulk stock is divided into weighable amounts', () => {
  const quantity = (unit, stock) => parcelQuantity(food('x', '곡물류', '', undefined, { unit }).product, stock, 30);
  assert.deepEqual([quantity('봉', 5), quantity('봉', 300), quantity('kg', 20), quantity('kg', 300), quantity('kg', 1), quantity('g', 5000), quantity('kg', 0)], [1, 1, 0.6, 1, 0.1, 160, 1]);
});
test('conditions are validated with plain messages and empty goals are optional', () => {
  const input = { recipients: '30', maxItems: '5', nearDays: '3', energy: '', protein: ' ', priority: [] };
  assert.deepEqual(readParcelOptions(input, '2026-12-18'), { day: '2026-12-18', priority: [], recipients: 30, maxItems: 5, nearDays: 3, energyKcal: undefined, proteinG: undefined });
  for (const [patch, message] of [[{ recipients: '' }, /배분 인원/], [{ recipients: '0' }, /배분 인원/], [{ maxItems: '21' }, /목표 품목 수/], [{ nearDays: 'x' }, /임박/], [{ protein: '0' }, /단백질/]]) assert.throws(() => readParcelOptions({ ...input, ...patch }, '2026-12-18'), message);
});
test('near-expiry products include the last day and exclude expired and undated stock', () => {
  const foods = [food('당일', '빵류', '2026-12-18'), food('끝날', '빵류', '2026-12-21'), food('다음날', '빵류', '2026-12-22'), food('지남', '빵류', '2026-12-17'), food('없음', '빵류', '')];
  assert.deepEqual(urgentCandidates(planCandidates(build(foods), '2026-12-18'), '2026-12-18', 3).map(row => row.product.id), ['당일', '끝날']);
});
test('counted units: stock spread over five days, but one product never gives a person more than 1,000 kcal', () => {
  const item = (values, weight, stock, expiryDate = '2027-06-01') => ({ product: { id: 'x', name: 'x', barcode: '', category: '가공식품', unit: '개', quantity: stock, mixed: false, unsafe: false, enabled: true, ...(values ? { nutrition: { ...label('개', values), package: { quantity: String(weight), unit: 'g' } } } : {}) }, stock, expiryDate });
  const per = (food, recipients) => parcelQuantity(food.product, food.stock, recipients, '2026-12-18', food.expiryDate);
  const jelly = item([100, 10, 20, 15, 0, 0], 100, 2000), pork = item([150, 400, 5, 3, 3, 15], 700, 2000);
  assert.equal(per(jelly, 80), 5);   // 2,000 ÷ 5 days ÷ 80 people
  assert.equal(per(jelly, 10), 10);  // 40 a day would be 4,000 kcal; capped at 1,000 kcal
  assert.equal(per(pork, 80), 1);    // 700 g ≈ 1,050 kcal: one pack is already enough
  assert.equal(per(item(null, 0, 2000), 10), 1);  // size unknown: one each
  assert.equal(per(item([100, 0, 0, 0, 0, 0], 100, 100), 30), 1); // too little for everyone: still one
  assert.equal(per(item([50, 0, 0, 0, 0, 0], 100, 120, '2026-12-21'), 10), 6); // Friday and Monday left: 120 ÷ 2 ÷ 10
});
test('near-identical products share their stock for the amount per person but never both enter the parcel', () => {
  // label() has no fat line, so 0.5 g of fat is added to every product.
  const drink = (id, name, values, stock, expiryDate, category = '음료류') => { const item = food(id, category, expiryDate, values, { name, quantity: stock });
    item.product.nutrition.required.push({ code: 'A005', name: 'A005', state: 'exact', value: '0.5', unit: 'g' }); item.stock = stock; return item; };
  const purple = drink('퍼플', '야채채움 퍼플', [100, 60, 22, 18, 0, 1], 300, '2027-03-01'), green = drink('녹황', '야채채움 녹황', [90, 70, 20, 16, 0, 1], 300, '2027-03-05');
  const juice = drink('주스', '자연은 오렌지', [120, 10, 28, 24, 0, 1], 300, '2027-03-01');
  const items = recommendParcel(build([purple, green, juice]), options({ recipients: 60, maxItems: 5 }));
  assert.deepEqual(items.map(item => item.productId).sort(), ['주스', '퍼플']);
  assert.equal(items.find(item => item.productId === '퍼플').quantity, '2'); // (300 + 300) ÷ 5 days ÷ 60 people
  assert.equal(items.find(item => item.productId === '주스').quantity, '1'); // 300 ÷ 5 ÷ 60
  // A company name used in other categories does not make products alike; neither do dates 8 days apart or different nutrition.
  const curry = drink('카레', '오뚜기 카레', [120, 800, 15, 3, 5, 3], 300, '2027-03-01', '가공식품'), ketchup = drink('케찹', '오뚜기 케찹', [120, 800, 15, 3, 5, 3], 300, '2027-03-01', '가공식품');
  const rice = drink('밥', '오뚜기 밥', [300, 10, 65, 0, 1, 5], 300, '2027-03-01', '곡물류');
  assert.equal(siblingGroups([curry, ketchup, rice].map(f => f.product), planCandidates(build([curry, ketchup, rice]), '2026-12-18')).get('카레').length, 1);
  const late = drink('녹황2', '야채채움 녹황', [90, 70, 20, 16, 0, 1], 300, '2027-03-09'), sweet = drink('녹황3', '야채채움 녹황', [150, 70, 35, 30, 0, 1], 300, '2027-03-02');
  const groups = siblingGroups([purple, late, sweet].map(f => f.product), planCandidates(build([purple, late, sweet]), '2026-12-18'));
  assert.equal(groups.get('퍼플').length, 1);
});
test('a date on Saturday or Sunday counts as the Friday before, since nothing is handed out at the weekend', () => {
  assert.deepEqual(['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'].map(lastDistributionDay), ['2026-12-18', '2026-12-18', '2026-12-18', '2026-12-21']);
  const per = expiryDate => parcelQuantity(food('x', '빵류', expiryDate, [50, 0, 0, 0, 0, 0]).product, 120, 10, '2026-12-17', expiryDate);
  assert.equal(per('2026-12-20'), 6);  // Sunday: only Thursday and Friday are left, 120 ÷ 2 ÷ 10
  assert.equal(per('2026-12-22'), 3);  // Tuesday: Thu, Fri, Mon, Tue, 120 ÷ 4 ÷ 10
  // Ending on Sunday, three days ahead of Thursday, is already urgent with a 1-day threshold because it really ends on Friday.
  assert.deepEqual(urgentCandidates(planCandidates(build([food('일요일', '빵류', '2026-12-20'), food('월요일', '빵류', '2026-12-21')]), '2026-12-17'), '2026-12-17', 1).map(row => row.product.id), ['일요일']);
});
test('one product never weighs more than 2 kg (2 L) per person, however low its energy', () => {
  const veg = (weight, unit = 'g') => { const item = food('x', '채소류', '2028-07-01', [25, 30, 5, 2, 0, 2]); item.product.nutrition.package = { quantity: String(weight), unit }; return item.product; };
  assert.equal(parcelQuantity(veg(1000), 2000, 60, '2026-12-18', '2028-07-01'), 2);   // 1 kg cauliflower: 6 a day by stock, 10 by energy, 2 by weight
  assert.equal(parcelQuantity(veg(1, 'kg'), 2000, 60, '2026-12-18', '2028-07-01'), 2);
  assert.equal(parcelQuantity(veg(800), 2000, 60, '2026-12-18', '2028-07-01'), 2);    // 1.6 kg
  assert.equal(parcelQuantity(veg(1.5, 'L'), 2000, 60, '2026-12-18', '2028-07-01'), 1);
  assert.equal(parcelQuantity(veg(10, 'kg'), 2000, 60, '2026-12-18', '2028-07-01'), 1);  // a 10 kg sack still goes out as one
});
test('public holidays count like weekends', () => {
  // 2026-12-25 is a Friday holiday: a date on Sunday the 27th really ends on Thursday the 24th.
  assert.deepEqual(['2026-12-25', '2026-12-27', '2027-02-09', '2027-02-10'].map(lastDistributionDay), ['2026-12-24', '2026-12-24', '2027-02-05', '2027-02-10']);
  // From Wednesday 23 Dec to Tuesday 29 Dec: Wed, Thu, Mon, Tue — Christmas and the weekend are skipped.
  assert.equal(parcelQuantity(food('x', '빵류', '2026-12-29', [50, 0, 0, 0, 0, 0]).product, 120, 10, '2026-12-23', '2026-12-29'), 3);
});
