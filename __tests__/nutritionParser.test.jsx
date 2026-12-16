import { orderNutritionValues } from '../src/lib/nutritionReview';
import { parseNutrition } from '../src/lib/nutritionParser';
import { nutritionRegex } from '../src/lib/nutritionRegex';
import photos from './fixtures/nutritionLabelPhotos.json';
const label = ['영양정보 총 내용량 80 g 375 kcal', '총 내용량당', '나트륨 550 mg 28%', '탄수화물 58 g 18%', '당류 5 g 5%', '식이섬유 4.9 g 20%', '지방 16 g 30%', '트랜스지방 0 g', '포화지방 6 g 40%', '콜레스테롤 0 mg 0%', '단백질 2.8 g 5%'];
test('the reported label produces all core values and fiber through shared parsing', () => {
  const result = parseNutrition([], label.join('\n'));
  expect(result.package).toEqual({ quantity: '80', unit: 'g' });
  expect(result.basis.type).toBe('total_package');
  expect(result.required.map(v => v.value)).toEqual(['375', '550', '58', '5', '16', '0', '6', '0', '2.8']);
  expect(result.additional.find(v => v.code === 'D005').value).toBe('4.9');
  expect(result.required[1].referencePercent).toBe('28');
});
test('the same data with separate OCR text boxes is grouped into rows', () => {
  const lines = label.flatMap((text, i) => text.split(' ').map((word, j) => ({ text: word, confidence: 0.9, bounds: { x: j * 0.08, y: i * 0.06, width: 0.07, height: 0.025 } })));
  const result = parseNutrition(lines);
  expect(result.required.map(v => v.value)).toEqual(['375', '550', '58', '5', '16', '0', '6', '0', '2.8']);
});
test('mobile rules use numeric captures and explicit preceding character checks', () => {
  const pattern = nutritionRegex('(?<![0-9.])(?<num>\\d+)\\s*g');
  expect(pattern.source).not.toContain('(?<');
  expect(Array.from('1.2g 3g'.matchAll(pattern)).map(m => m.groups.num)).toEqual(['3']);
  expect('80g'.replace(nutritionRegex('(?<num>\\d+)g'), (...args) => args.at(-1).num)).toBe('80');
});

// Cases carried over from the removed Swift parser smoke test (scripts/nutrition-smoke).
const rowsToLines = rows => rows.map((text, i) => ({ text, confidence: 0.9, bounds: { x: 0.1, y: i * 0.045, width: 0.8, height: 0.02 } }));
const parseRows = rows => parseNutrition(rowsToLines(rows), rows.join('\n'));
const field = (result, code) => [...result.required, ...result.additional].find(v => v.code === code);

test('Swift-era sample label: values, package basis, percent and explicit zero', () => {
  const rows = ['영양정보', '총 내용량 80 g', '375 kcal', '총 내용량당', '1일 영양성분 기준치에 대한 비율', '나트륨 550 mg 28%', '탄수화물 58 g 18%', '당류 5 g 5%', '식이섬유 4.9 g 20%', '지방 16 g 30%', '트랜스지방 0 g', '포화지방 6 g 40%', '콜레스테롤 0 mg 0%', '단백질 2.8 g 5%', '1일 영양성분 기준치에 대한 비율(%)은 2,000 kcal 기준이므로 개인의 필요 열량에 따라 다를 수 있습니다.'];
  const result = parseRows(rows);
  const expected = { A001: '375', A002: '550', A003: '58', A004: '5', A005: '16', A006: '0', A007: '6', A008: '0', A009: '2.8', D005: '4.9' };
  for (const [code, value] of Object.entries(expected)) expect(field(result, code).value).toBe(value);
  expect(result.package?.quantity).toBe('80');
  expect(result.basis.quantity).toBe('80');
  expect(field(result, 'A002').referencePercent).toBe('28');
  expect(field(result, 'A006').state).toBe('explicit_zero');
});

test('Swift-era review rules: missing, split, units, conflict, bound, basis, unmatched, empty', () => {
  const missing = parseRows(['영양정보', '단백질 5 g']);
  expect(field(missing, 'A002').state).toBe('not_detected');
  expect(field(missing, 'A002').value).toBeUndefined();
  expect(field(parseRows(['영양정보', '나트륨', '550 mg 28%']), 'A002').value).toBe('550');
  const equivalent = parseRows(['영양정보', '총 내용량 80 g', '총 내용량당', '나트륨 0.55 g', '나트륨 550 mg']);
  expect(equivalent.review.conflicts).toHaveLength(0);
  expect(field(equivalent, 'A002')).toMatchObject({ value: '550', unit: 'mg' });
  expect(field(parseRows(['영양정보', '나트륨 550 mg', '나트륨 650 mg']), 'A002').state).toBe('conflict');
  expect(field(parseRows(['영양정보', '나트륨 5 mg 미만']), 'A002')).toMatchObject({ operator: 'lt', state: 'bounded' });
  expect(parseRows(['영양정보', '0 g당', '열량 300 kcal', '나트륨 550 mg']).basis.needsReview).toBe(true);
  const multi = parseRows(['영양정보', '100 g당 1회 제공량(30 g)당', '나트륨 500 mg 150 mg']);
  expect(multi.basis).toMatchObject({ type: 'unknown', needsReview: true });
  expect(parseRows(['영양정보', '새성분 3 mg']).review.unmatched[0].needsReview).toBe(true);
  expect(parseRows([]).required.every(v => v.value === undefined)).toBe(true);
});

// Real package photos that used to lose some or all numbers (2026-12-16).
const photoLines = rows => rows.map(([text, x, y, width, height]) => ({ text, confidence: 0.9, bounds: { x, y, width, height } }));
const coreValues = result => Object.fromEntries(result.required.map(v => [v.code, v.value]));
const expectedPhotos = {
  tiltedSeaweed: { A001: '80', A002: '160', A003: '10', A004: '0', A005: '0.8', A006: '0', A007: '0', A008: '5', A009: '8' },
  threeColumnJelly: { A001: '155', A002: '10', A003: '35', A004: '27', A005: '0', A006: '0', A007: '0', A008: '0', A009: '4' },
  chestnutMisreadTitle: { A001: '114', A002: '0', A003: '25', A004: '7', A005: '0.5', A006: '0', A007: '0.1', A008: '0', A009: '2' },
  dumplingPer100g: { A001: '250', A002: '520', A003: '18', A004: '3', A005: '17', A006: '0', A007: '6', A008: '25', A009: '6' },
  canVitaminsTwoTables: { A001: '200', A002: '180', A003: '30', A004: '1', A005: '6', A006: '0', A007: '2', A008: '0', A009: '8' },
  porkTwoColumnsSideHeader: { A001: '1235', A002: '4520', A003: '123', A004: '53', A005: '33', A006: '0', A007: '10', A008: '245', A009: '111' },
  riceChipBesideProductPanel: { A001: '117', A002: '0', A003: '21', A004: '2', A005: '4', A006: '0', A007: '0.5', A008: '0', A009: '0' },
};
test.each(Object.keys(expectedPhotos))('photo layout keeps every number beside its own nutrient: %s', name => {
  const result = parseNutrition(photoLines(photos[name]));
  expect(coreValues(result)).toEqual(expectedPhotos[name]);
  expect(result.basis.type).toBe({ dumplingPer100g: 'per_quantity', canVitaminsTwoTables: 'per_unit' }[name] ?? 'total_package');
  expect(result.review.tilted).toBeUndefined();
  // Addresses, phone numbers and other panels do not show up as nutrients to confirm.
  expect([...result.review.unmatched, ...result.review.ambiguous].filter(v => v.printedName !== 'L-카르니틴')).toEqual([]);
});

test('the footnote is never mistaken for the title when the title was not read', () => {
  const lines = photoLines(photos.threeColumnJelly).filter(l => l.text !== '영양정보');
  expect(coreValues(parseNutrition(lines))).toEqual(expectedPhotos.threeColumnJelly);
});

const boxed = (text, x, y, width, height = 0.024) => ({ text, confidence: 0.9, bounds: { x, y, width, height } });
const tableRows = [['나트륨', '160 mg', '8 %'], ['탄수화물', '10 g', '3 %'], ['당류', '1 g', '1 %'], ['지방', '0.8 g', '1 %'], ['트랜스지방', '0 g'], ['포화지방', '0.3 g', '2 %'], ['콜레스테롤', '5 mg', '2 %'], ['단백질', '8 g', '15 %']];
const tableExpected = { A001: '80', A002: '160', A003: '10', A004: '1', A005: '0.8', A006: '0', A007: '0.3', A008: '5', A009: '8' };
function table({ titleX = 0.2, slope = 0 } = {}) {
  const level = [boxed('영양정보', titleX, 0.3, 0.12), boxed('총 내용량 20 g', 0.2, 0.34, 0.13), boxed('80 kcal', 0.6, 0.34, 0.08),
    ...tableRows.flatMap(([name, amount, percent], i) => [boxed(name, 0.2, 0.4 + i * 0.04, name.length * 0.016), boxed(amount, 0.45, 0.4 + i * 0.04, 0.05), ...(percent ? [boxed(percent, 0.65, 0.4 + i * 0.04, 0.035)] : [])]),
    boxed('1일 영양성분 기준치에 대한 비율(%)은 2,000 kcal 기준이므로', 0.2, 0.74, 0.48)];
  return level.map(l => { const b = l.bounds, extra = Math.abs(slope) * b.width; return { ...l, bounds: { ...b, y: b.y + slope * (b.x + b.width / 2) - extra / 2, height: b.height + extra } }; });
}
test.each([0.2, 0.4])('a short title at x=%s does not cut off the number column', titleX => {
  expect(coreValues(parseNutrition(table({ titleX })))).toEqual(tableExpected);
});
test.each([-0.2, -0.12, -0.05, 0.05, 0.12, 0.2])('slope %s still pairs every number with its own name', slope => {
  const result = parseNutrition(table({ slope }));
  expect(coreValues(result)).toEqual(tableExpected);
  expect(result.review.tilted).toBeUndefined();
});

test('colon, parentheses and the letter O next to a unit are read as numbers', () => {
  const result = parseRows(['영양정보', '나트륨:550mg 28%', '탄수화물(58 g) 18%', '트랜스지방 O g', '콜레스테롤 1O mg']);
  expect(coreValues(result)).toMatchObject({ A002: '550', A003: '58', A006: '0', A008: '10' });
});

test('a g that was read as 9 is offered as a choice instead of being filled in', () => {
  // The printed percentage settles it; without one the user chooses.
  expect(field(parseRows(['영양정보', '탄수화물 219 6%']), 'A003')).toMatchObject({ value: '21', needsReview: false, alternatives: [] });
  const result = parseRows(['영양정보', '총 내용량 25 g', '탄수화물 219']);
  expect(field(result, 'A003').alternatives.map(a => a.value)).toEqual(['21', '219']);
  expect(field(result, 'A003').needsReview).toBe(true);
});

test('kcal is always energy, whatever text was read in front of it', () => {
  const result = parseRows(['또는 견과류가공품 는양정보 • 114 Kcal', '나트륨 0 mg', '식품 신고는 국번없이 1399']);
  expect(field(result, 'A001')).toMatchObject({ value: '114', unit: 'kcal', needsReview: false });
  expect(result.review.unmatched).toEqual([]);
  expect(field(parseRows(['영양정보', '480 kJ 114 kcal', '나트륨 5 mg']), 'A001').needsReview).toBe(false);
  expect(field(parseRows(['영양정보', '114 kcal', '가식부 250 kcal', '나트륨 5 mg']), 'A001').reviewReasons.join()).toContain('250');
});

test('stray marks around a nutrient name are dropped, but a different nutrient is never shortened', () => {
  const result = parseRows(['영양정보', '영 포화지방 0g', '트랜스지방 ) 0 g', '불포화 지방 3 g', '식물성 지방 2 g']);
  expect(field(result, 'A007')).toMatchObject({ value: '0', needsReview: false });
  expect(field(result, 'A006')).toMatchObject({ value: '0', needsReview: false });
  expect(field(result, 'A005').value).toBeUndefined();
});

test('taller boxes around long lines do not move numbers to the next row', () => {
  for (const extra of [0.1, 0.2, 0.3]) {
    const lines = photoLines(photos.dumplingPer100g).map(l => ({ ...l, bounds: { ...l.bounds, y: l.bounds.y - extra * l.bounds.width / 2, height: l.bounds.height + extra * l.bounds.width } }));
    expect(coreValues(parseNutrition(lines))).toEqual(expectedPhotos.dumplingPer100g);
  }
});

test('numbers that contradict their units and percentages are never filled in without a check', () => {
  // Amounts of other rows sit beside the three names that were read.
  const names = ['나트륨', '탄수화물', '콜레스테롤'].map((t, i) => boxed(t, 0.2, 0.4 + i * 0.04, 0.06));
  const amounts = [['18 g', '6 %'], ['520 mg', '26 %'], ['17 g', '31 %']].flatMap(([a, p], i) => [boxed(a, 0.45, 0.4 + i * 0.04, 0.05), boxed(p, 0.65, 0.4 + i * 0.04, 0.035)]);
  const result = parseNutrition([boxed('영양정보', 0.2, 0.3, 0.12), ...names, ...amounts]);
  for (const v of result.required) if (v.value !== undefined && !v.needsReview) expect(['A002:520', 'A003:18']).toContain(`${v.code}:${v.value}`);
});

test('a percentage that contradicts its amount asks for a check', () => {
  const v = field(parseRows(['영양정보', '총 내용량 100 g', '나트륨 52 mg 26 %']), 'A002');
  expect(v).toMatchObject({ value: '52', needsReview: true });
  expect(v.reviewReasons.join()).toContain('26 %');
});

test.each([['총 내용랑당', '총 내용랑 700 g'], ['충 내용량당', '종 내용량 700 g'], ['총 내용랑당', '총 내용량 7009'], ['', '']])('total content and basis survive misread letters: %s / %s', (basisText, totalText) => {
  const lines = photoLines(photos.porkTwoColumnsSideHeader).map(l => ({ ...l, text: l.text === '총 내용량당' ? basisText : l.text === '총 내용량 700 g' ? totalText : l.text })).filter(l => l.text);
  const result = parseNutrition(lines);
  expect(result.package).toMatchObject({ quantity: '700', unit: 'g' });
  expect(result.basis).toMatchObject({ type: 'total_package', needsReview: false });
});

test('names read together with the neighbouring column are separated, and 단위 내용량 keeps its own meaning', () => {
  const result = parseRows(['영양정보', '총 내용량 700 g', '나트륨 4,520mg 226% 지방 33g 61%', '탄수화물 123g 38% 트랜스지방 0g']);
  expect(coreValues(result)).toMatchObject({ A002: '4520', A005: '33', A003: '123', A006: '0' });
  expect(parseRows(['영양정보', '총 내용량 90 g', '단위 내용량 30 g', '단위 내용량당', '나트륨 5 mg']).basis.type).toBe('per_unit');
});

test('a total content without a readable unit is kept but has to be confirmed', () => {
  const result = parseRows(['영양정보', '총 내용량 7009', '총 내용량당', '탄수화물 123 g']);
  expect(result.package).toMatchObject({ quantity: '700', unit: 'g' });
  expect(result.basis.needsReview).toBe(true);
});

test('energy stated for the whole package never turns a per-100g table into a whole-package one', () => {
  const result = parseRows(['내용량 2,100 g (5,250 kcal)', '영양정보', '총 내용량 2,100 g', '100 g당 250 kcal', '나트륨 520 mg 26 %']);
  expect(result.basis).toMatchObject({ type: 'per_quantity', quantity: '100' });
});

const canExtras = { D005: '3', C001: '140', B005: '0.36', B006: '0.42', B007: '0.45', B008: '2.4', B009: '30', C004: '2', C007: '5.5', C016: '14', B012: '1', B001: '3', B010: '84', B004: '6',
  F013: '140', F010: '140', F012: '308.5', F002: '22', F007: '1.7', F011: '1.8', F001: '0.12', F003: '0.6', F009: '45', F006: '8.25', F014: '4.5', F004: '3.75', B011: '60', G016: '25' };
const extrasOf = change => {
  const result = parseNutrition(photoLines(photos.canVitaminsTwoTables).map(l => ({ ...l, text: change(l.text) })).filter(l => l.text));
  return { result, values: Object.fromEntries(result.additional.map(v => [v.code, v.value])), asked: result.additional.filter(v => v.needsReview).map(v => v.code) };
};
test('every vitamin and mineral is read, including names that end in a letter or digit', () => {
  const { result, values, asked } = extrasOf(t => t);
  expect(values).toEqual(canExtras); expect(asked).toEqual([]);
  expect(result.basis).toMatchObject({ type: 'per_unit', count: '1', countUnit: '캔', quantity: '200', unit: 'mL', needsReview: false, printedText: '1캔(200mL)당' });
  expect(result.review.unmatched.map(v => v.printedName)).toEqual(['L-카르니틴']);
});
test.each([['ug'], ['pg'], ['xx']])('μg read as %s does not lose the nutrient', unit => {
  const { values, asked } = extrasOf(t => t.replace('μg', unit)); expect(values).toEqual(canExtras); expect(asked).toEqual([]);
});
test('a lost decimal point is put back from the percentage and has to be confirmed', () => {
  const { values, asked } = extrasOf(t => t === '1.8mg' ? '18mg' : t); expect(values).toEqual(canExtras); expect(asked).toEqual(['F011']);
  const alone = parseRows(['영양정보', '총 내용량 100 g', '총 내용량당', '나트륨 5 mg', '구리 012 mg', '아연 51 mg']);
  expect(alone.additional.map(v => [v.code, v.value, v.needsReview])).toEqual([['F001', '0.12', true], ['F007', '51', true]]);
});
test('a misread subscript is settled by the percentage; a name without an amount stays as an empty row', () => {
  const named = extrasOf(t => t.replace(/B1$/, 'B,').replace(/B6$/, 'Bs')); expect(named.values).toEqual(canExtras); expect(named.asked.sort()).toEqual(['B005', 'B007']);
  const lost = extrasOf(t => /DFE|^6μg/.test(t) ? '' : t); expect(lost.values).toEqual({ ...canExtras, B010: undefined, B004: undefined }); expect(lost.asked.sort()).toEqual(['B004', 'B010']);
});
test('two side-by-side tables are listed one after the other', () => {
  const lines = photoLines(photos.canVitaminsTwoTables), codes = orderNutritionValues(parseNutrition(lines), lines).map(v => v.code);
  const kept = lines.filter(l => l.text !== '6μg'); expect(orderNutritionValues(parseNutrition(kept), kept).map(v => v.code)).toEqual(codes);
  expect(codes.slice(10)).toEqual(Object.keys(canExtras).filter(code => code !== 'D005'));
});
test('three-column milk label: names glued to amounts, narrow letters misread, a percentage stuck to its unit', () => {
  const W = 1048, H = 692, box = (text, x, y, x2, y2) => ({ text, confidence: 0.9, bounds: { x: x / W, y: y / H, width: (x2 - x) / W, height: (y2 - y) / H } });
  const lines = [box('영양정보', 275, 255, 395, 290), box('총 내용량 280 ml(80 mlX3.5컵)', 415, 255, 875, 292), box('1컵(80 ml)당 40kcal', 600, 303, 875, 345),
    box('L트륨17 mg1%', 285, 368, 445, 410), box('탄수화물9 g 3%', 462, 368, 700, 410), box('당류6 g 6%', 712, 368, 870, 410),
    box('지빙0 9 0%', 280, 425, 385, 470), box('트랜스지방0 g', 400, 425, 620, 470), box('포화지방0 g 0%', 635, 425, 870, 470),
    box('콜레스테톨0 mg 0%', 280, 480, 460, 525), box('단백질1 g 2%', 475, 480, 670, 525), box('갈슘32 mg 5%', 680, 480, 870, 525),
    box('1일 영양성분 기준치에 대한 비율(%)은 2,000kcal', 282, 540, 870, 590), box('기준이므로 개인의 필요 열량에 따라 다를 수 있습니다', 282, 590, 870, 640)];
  const result = parseNutrition(lines), all = [...result.required, ...result.additional];
  expect(result.basis).toMatchObject({ type: 'per_unit', quantity: '80', unit: 'mL', countUnit: '컵' });
  expect(Object.fromEntries(all.filter(v => v.value !== undefined).map(v => [v.code, v.value]))).toEqual({ A001: '40', A002: '17', A003: '9', A004: '6', A005: '0', A006: '0', A007: '0', A008: '0', A009: '1', F013: '32' });
  expect(all.find(v => v.code === 'A002')).toMatchObject({ referencePercent: '1', needsReview: true });
  expect(all.find(v => v.code === 'F013').reviewReasons[0]).toContain('갈슘');
  expect(result.review.unmatched).toEqual([]);
});
