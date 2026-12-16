import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { productNutrients } = await import('../src/lib/distributionNutrition.ts');
const nutritionPerFmsUnit = product => {
  const { values, gap, ...rest } = productNutrients(product);
  return { energyKcal: values.A001 ?? null, proteinG: values.A009 ?? null, sodiumMg: values.A002 ?? null, saturatedFatG: values.A007 ?? null, ...rest };
};
const value = (code, amount, unit, patch = {}) => ({ code, name: code, state: amount === '0' ? 'explicit_zero' : 'exact', value: amount, unit, notices: [], reviewReasons: [], alternatives: [], needsReview: false, ...patch });
const row = (patch = {}) => ({ id: 'p1', name: '식품', barcode: '', category: '가공식품', unit: '개', quantity: 100, mixed: false, unsafe: false, enabled: true, ...patch });
const saved = (patch = {}) => ({ fmsUnit: '개', valueBasis: 'label', origin: 'photo', package: { quantity: '300', unit: 'g' },
  basis: { type: 'per_quantity', quantity: '100', unit: 'g', needsReview: false, needsUnitWeight: false },
  required: [value('A001', '200', 'kcal'), value('A009', '5', 'g'), value('A002', '100', 'mg'), value('A007', '2', 'g')], additional: [], ...patch });
test('100g label of a 300g FMS unit is converted before parcel calculations', () => {
  const result = nutritionPerFmsUnit(row({ nutrition: saved() }));
  assert.deepEqual(result, { energyKcal: 600, proteinG: 15, sodiumMg: 300, saturatedFatG: 6 });
});
test('public reference totals are never multiplied by the source basis a second time', () => {
  const result = nutritionPerFmsUnit(row({ nutrition: saved({ valueBasis: 'fms_unit', origin: 'reference', basis: { type: 'total_package', quantity: '300', unit: 'g' } }) }));
  assert.deepEqual(result, { energyKcal: 200, proteinG: 5, sodiumMg: 100, saturatedFatG: 2, estimated: true });
});
test('whole package photo label remains whole package and preserves nutrient units', () => {
  const result = nutritionPerFmsUnit(row({ nutrition: saved({ basis: { type: 'total_package', quantity: '300', unit: 'g' },
    required: [value('A001', '375', 'kcal'), value('A009', '2800', 'mg'), value('A002', '0.55', 'g'), value('A007', '6000000', 'μg')] }) }));
  assert.equal(result.energyKcal, 375); assert.equal(result.proteinG, 2.8); assert.equal(result.sodiumMg, 550); assert.equal(result.saturatedFatG, 6);
});
test('mixed products never contribute an old representative nutrition snapshot', () => {
  const result = nutritionPerFmsUnit(row({ mixed: true, nutrition: saved() }));
  for (const key of ['energyKcal','proteinG','sodiumMg','saturatedFatG']) assert.equal(result[key], null);
});
test('explicit zero is counted; missing, trace, bounded, ambiguous and duplicated fields stay unknown', () => {
  for (const state of ['trace', 'bounded', 'not_detected', 'ambiguous', 'conflict']) {
    const result = nutritionPerFmsUnit(row({ nutrition: saved({ required: [value('A001', '0', 'kcal'), value('A009', '5', 'g', { state })] }) }));
    assert.equal(result.energyKcal, 0); assert.equal(result.proteinG, null); assert.equal(result.sodiumMg, null);
  }
  assert.equal(nutritionPerFmsUnit(row({ nutrition: saved({ required: [value('A009', '5', 'g'), value('A009', '6', 'g')] }) })).proteinG, null);
});
test('missing metadata, mismatched FMS units, unknown bases and incompatible dimensions never invent a factor', () => {
  for (const data of [undefined, {}, saved({ fmsUnit: '박스' }), saved({ basis: { type: 'per_serving' } }), saved({ basis: { type: 'per_quantity', quantity: '100', unit: 'mL' } }),
    saved({ valueBasis: 'fms_unit' }), saved({ valueBasis: 'unexpected' }), saved({ valueBasis: 'fms_unit', basis: { type: 'total_package', quantity: '100', unit: 'g' } })]) {
    assert.equal(nutritionPerFmsUnit(row({ nutrition: data })).energyKcal, null);
  }
});
test('unsupported nutrient units are not added to totals and source data is unchanged', () => {
  const data = saved({ required: [value('A001', '200', 'kJ'), value('A009', '3', '%')] }), before = JSON.stringify(data);
  const result = nutritionPerFmsUnit(row({ nutrition: data })); assert.equal(result.energyKcal, null); assert.equal(result.proteinG, null);
  assert.equal(JSON.stringify(data), before);
});
test('per-100g public references use the separate total content, while an unknown amount is never 100g', () => {
  const reference = patch => nutritionPerFmsUnit(row({ nutrition: saved({ origin: 'reference', packageStatus: 'entered', ...patch }) }));
  assert.deepEqual(reference(), { energyKcal: 600, proteinG: 15, sodiumMg: 300, saturatedFatG: 6, estimated: true });
  assert.equal(reference({ packageStatus: 'estimated', package: { quantity: '500', unit: 'g' } }).energyKcal, 1000);
  const unknown = reference({ packageStatus: 'unknown', package: { quantity: '', unit: 'g' } });
  assert.equal(unknown.energyKcal, null); assert.match(unknown.reason, /미확인/);
});
test('waste is removed only from products registered as whole', () => {
  const fish = preparation => nutritionPerFmsUnit(row({ unit: 'kg', nutrition: saved({ origin: 'reference', fmsUnit: 'kg', package: { quantity: '1', unit: 'kg' }, preparation,
    required: [value('A001', '100', 'kcal'), value('A009', '18.27', 'g'), value('A002', '28', 'mg'), value('A007', '0', 'g')] }) }));
  assert.deepEqual(fish({ state: 'whole', wastePercent: '66.3' }), { energyKcal: 337, proteinG: 61.5699, sodiumMg: 94.36, saturatedFatG: 0, estimated: true });
  assert.equal(fish({ state: 'prepared', wastePercent: '66.3' }).energyKcal, 1000);
  for (const invalid of [{ state: 'whole' }, { state: 'whole', wastePercent: '100' }, { state: 'whole', wastePercent: '0' }, { state: 'other', wastePercent: '10' }, 'whole']) assert.equal(fish(invalid).energyKcal, null);
});
test('"1 g 미만" and "5 mg 이하" count as 0 in totals; "이상" and a range without its sign stay unknown', () => {
  const read = (operator, code = 'A009', amount = '1', unit = 'g') => nutritionPerFmsUnit(row({ nutrition: saved({ required: [value('A001', '200', 'kcal'), value(code, amount, unit, { state: 'bounded', operator })] }) }));
  assert.equal(read('lt').proteinG, 0); assert.equal(read('lte', 'A002', '5', 'mg').sodiumMg, 0); assert.equal(read('lt', 'A007', '0.5').saturatedFatG, 0);
  assert.equal(read('gte').proteinG, null); assert.equal(read(undefined).proteinG, null);
});
