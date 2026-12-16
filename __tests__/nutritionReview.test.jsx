import { describeNutritionBasis, insertInLabelOrder, isPartOfAbove, orderNutritionValues } from '../src/lib/nutritionReview';

test.each([
  [{ type: 'total_package' }, '총 내용량 당'],
  [{ type: 'per_quantity', quantity: '100', unit: 'g' }, '100g 당'],
  [{ type: 'per_serving', quantity: '30', unit: 'g' }, '1회 제공량(30g) 당'],
  [{ type: 'per_unit', count: '1', countUnit: '봉', quantity: '40', unit: 'g' }, '1봉(40g) 당'],
  [{ type: 'unknown' }, '확인 필요'],
])('basis is described without exposing an internal category menu: %j', (basis, expected) => {
  expect(describeNutritionBasis(basis)).toBe(expected);
});

test('fiber stays between sugars and fat', () => {
  const item = (code, name) => ({ code, name, printedName: name });
  const result = { required: [item('A005', '지방'), item('A004', '당류'), item('A009', '단백질')], additional: [item('D005', '식이섬유')] };
  const lines = ['당류 5 g', '식이섬유 4.9 g', '지방 16 g'].map((text, i) => ({ text, bounds: { x: 0.1, y: i * 0.1, width: 0.8, height: 0.03 } }));
  expect(orderNutritionValues(result, lines).map(x => x.code)).toEqual(['A004', 'D005', 'A005', 'A009']);
  expect(result.required[0].code).toBe('A005');
});

test('nameless header calories retain their place above nutrient rows', () => {
  const result = { required: [{ code: 'A002', name: '나트륨' }, { code: 'A001', name: '열량', printedName: '(이름 없음)', printedValue: '375 kcal' }], additional: [] };
  const lines = ['375 kcal', '나트륨 550 mg'].map((text, i) => ({ text, bounds: { x: 0, y: i * 0.1, width: 1, height: 0.03 } }));
  expect(orderNutritionValues(result, lines).map(x => x.code)).toEqual(['A001', 'A002']);
});

test('energy stays at the top even when it was not read', () => {
  const result = { required: [{ code: 'A002', name: '나트륨' }, { code: 'A001', name: '열량' }], additional: [] };
  const lines = [{ text: '나트륨 0 mg', bounds: { x: 0, y: 0.1, width: 1, height: 0.03 } }];
  expect(orderNutritionValues(result, lines).map(x => x.code)).toEqual(['A001', 'A002']);
});

test('every nutrient keeps its place on the label whether or not it was read', () => {
  const codes = ['A001', 'A002', 'A003', 'A004', 'A005', 'A006', 'A007', 'A008', 'A009'];
  const required = codes.map(code => ({ code, name: code, ...(code === 'A007' ? { state: 'not_detected' } : { printedName: code, value: '1' }) }));
  const result = { required, additional: [{ code: 'C001', name: '비타민C' }, { code: 'D005', name: '식이섬유' }] };
  const lines = [...codes].reverse().map((text, i) => ({ text, bounds: { x: 0, y: i * 0.1, width: 1, height: 0.03 } }));
  expect(orderNutritionValues(result, lines).map(x => x.code)).toEqual(['A001', 'A002', 'A003', 'A004', 'D005', 'A005', 'A007', 'A006', 'A008', 'A009', 'C001']);
  expect(insertInLabelOrder(codes, 'D005')[4]).toBe('D005');
  expect(insertInLabelOrder(codes, 'C001').at(-1)).toBe('C001');
});

test('only nutrients shown under the one that contains them are indented', () => {
  const indented = codes => { const items = codes.map(code => ({ code })); return codes.filter((_, i) => isPartOfAbove(items, i)); };
  expect(indented(['A001', 'A002', 'A003', 'A004', 'D005', 'A005', 'A007', 'A006', 'E001', 'A008', 'A009'])).toEqual(['A004', 'D005', 'A007', 'A006', 'E001']);
  // Moved away from its parent, an indent would claim that fiber is part of protein.
  expect(indented(['A003', 'A004', 'A009', 'D005'])).toEqual(['A004']);
  expect(indented(['D005', 'A003'])).toEqual([]);
});
