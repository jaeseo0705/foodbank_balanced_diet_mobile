import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { NutritionReview } from '../src/components/NutritionReview';
import { FmsCloudContext } from '../src/context/FmsCloudContext';
import { parseNutrition } from '../src/lib/nutritionParser';
import { productNutrients } from '../src/lib/distributionNutrition';
import { SaveResultUnknownError } from '../src/lib/saveResult';

const lines = ['영양정보', '총 내용량 25 g', '나트륨 10 mg', '탄수화물 219'].map((text, i) => ({ text, confidence: 0.9, bounds: { x: 0.1, y: 0.1 + i * 0.05, width: 0.5, height: 0.02 } }));
const byId = (tree, id) => tree.root.findAll(node => node.props.testID === id)[0];
async function render(result) {
  let tree;
  await act(async () => { tree = TestRenderer.create(<NutritionReview result={result} lines={lines} />); });
  return tree;
}

test('the text read from the photo can be opened to tell a photo problem from a sorting problem', async () => {
  const tree = await render(parseNutrition(lines));
  expect(byId(tree, 'raw-ocr-text')).toBeUndefined();
  await act(async () => { byId(tree, 'toggle-raw-text').props.onPress(); });
  expect(byId(tree, 'raw-ocr-text').props.children).toBe('영양정보\n총 내용량 25 g\n나트륨 10 mg\n탄수화물 219');
  expect(byId(tree, 'nutrition-tilt-warning')).toBeUndefined();
  expect(byId(tree, 'nutrition-value-A002').props.value).toBe('10');
  expect(byId(tree, 'nutrition-value-A003').props.value).toBe('');
  await act(async () => { tree.unmount(); });
});

test('rows that could not be lined up ask for a new photo', async () => {
  const result = parseNutrition(lines);
  const tree = await render({ ...result, review: { ...result.review, tilted: true } });
  expect(byId(tree, 'nutrition-tilt-warning')).toBeDefined();
  await act(async () => { tree.unmount(); });
});

test('a value the photo did not give can be typed right away while read values stay protected', async () => {
  const tree = await render(parseNutrition(lines));
  expect(byId(tree, 'nutrition-value-A002').props.editable).toBe(false);
  expect(byId(tree, 'nutrition-value-A001').props.editable).toBe(true);
  await act(async () => { byId(tree, 'nutrition-value-A001').props.onChangeText('1'); });
  expect(byId(tree, 'nutrition-value-A001').props.editable).toBe(true);
  await act(async () => { byId(tree, 'nutrition-value-A001').props.onChangeText('114'); });
  expect(byId(tree, 'nutrition-value-A001').props.value).toBe('114');
  const choice = tree.root.findAll(node => node.props.accessibilityLabel === '탄수화물 21 g 선택')[0];
  expect(choice.props.disabled).toBe(false);
  await act(async () => { choice.props.onPress(); });
  expect(byId(tree, 'nutrition-value-A003').props.value).toBe('21');
  await act(async () => { tree.unmount(); });
});

describe('uncertain values never block registration', () => {
  // As read from the jelly photo: '트래스지방 ) 0' can only be 0 g of trans fat; protein lost its unit.
  const jelly = ['영양정보', '총 내용량 45 g', '155 kcal', '나트륨 10 mg', '탄수화물 35 g', '당류 27 g', '지방 0 g', '트래스지방 ) 0', '콜레스테롤 0 mg', '단백질 4']
    .map((text, i) => ({ text, confidence: 0.9, bounds: { x: 0.1, y: 0.1 + i * 0.05, width: 0.5, height: 0.02 } }));
  const food = { id: 'p1', name: '젤리', unit: '개', workspaceUserId: 'u1' };
  async function open(read = jelly) {
    const client = { saveNutrition: jest.fn().mockResolvedValue(1) };
    let tree;
    await act(async () => { tree = TestRenderer.create(<FmsCloudContext.Provider value={client}><NutritionReview food={food} result={parseNutrition(read)} lines={read} /></FmsCloudContext.Provider>); });
    return { tree, client, press: id => act(async () => { await byId(tree, id).props.onPress(); }) };
  }
  const saved = (client, code) => client.saveNutrition.mock.calls[0][1].required.find(v => v.code === code);

  test('rows are marked in place and one tap confirms a correct value', async () => {
    const { tree, client, press } = await open();
    expect(byId(tree, 'nutrition-status-A006')).toBeUndefined();
    expect(byId(tree, 'nutrition-status-A009').props.children).toBe('확인 필요');
    expect(byId(tree, 'nutrition-status-A007').props.children).toBe('입력 필요');
    expect(byId(tree, 'nutrition-status-A005')).toBeUndefined();
    expect(byId(tree, 'nutrition-value-A009').props.editable).toBe(true);
    await press('confirm-value-A009');
    expect(byId(tree, 'nutrition-status-A009')).toBeUndefined();
    await act(async () => { byId(tree, 'nutrition-value-A007').props.onChangeText('0'); });
    expect(byId(tree, 'nutrition-status-A007')).toBeUndefined();
    // Only the basis is left to confirm: this package does not print '총 내용량당'.
    await press('register-nutrition');
    expect(client.saveNutrition).not.toHaveBeenCalled();
    await press('nutrition-check-register');
    expect(client.saveNutrition).toHaveBeenCalledTimes(1);
    expect(saved(client, 'A006')).toMatchObject({ value: '0', state: 'explicit_zero', needsReview: false });
    expect(saved(client, 'A009')).toMatchObject({ value: '4', unit: 'g', state: 'exact', needsReview: false });
    await act(async () => { tree.unmount(); });
  });

  test('pressing 등록 lists what is uncertain and can save it as shown', async () => {
    const { tree, client, press } = await open();
    await press('register-nutrition');
    expect(client.saveNutrition).not.toHaveBeenCalled();
    await press('nutrition-check-back');
    await press('register-nutrition');
    await press('nutrition-check-register');
    expect(saved(client, 'A009')).toMatchObject({ value: '4', state: 'exact' });
    expect(saved(client, 'A007').value).toBeUndefined();
    await act(async () => { tree.unmount(); });
  });

  test('the notice title tells whether the product was registered, failed, or is unknown', async () => {
    const { tree, client, press } = await open();
    const notice = () => [byId(tree, 'nutrition-registration-title').props.children, byId(tree, 'nutrition-registration-message').props.children];
    client.saveNutrition.mockRejectedValueOnce(new Error('FMS 물품의 기준단위가 변경됐습니다. 물품을 다시 선택해 주세요.')).mockRejectedValueOnce(new SaveResultUnknownError('x'));
    const save = async () => { await press('register-nutrition'); if (byId(tree, 'nutrition-check-register')) await press('nutrition-check-register'); };
    await save();
    expect(notice()).toEqual(['등록하지 못했습니다', 'FMS 물품의 기준단위가 변경됐습니다. 물품을 다시 선택해 주세요.']);
    await press('nutrition-register-close');
    await save();
    expect(notice()[0]).toBe('등록 결과를 확인하지 못했습니다');
    expect(byId(tree, 'nutrition-done-mark')).toBeUndefined();
    expect(notice()[1]).toContain('새로고침');
    await press('nutrition-register-close');
    await save();
    expect(notice()).toEqual(['등록 완료', '젤리']);
    expect(byId(tree, 'nutrition-done-mark')).toBeDefined();
    await act(async () => { tree.unmount(); });
  });

  test('a missing basis opens the basis editor instead of only showing a message', async () => {
    const { tree, client, press } = await open(jelly.filter(l => !/총 내용량|kcal/.test(l.text)));
    expect(byId(tree, 'nutrition-basis-editor')).toBeUndefined();
    await press('register-nutrition');
    await press('nutrition-register-close');
    expect(byId(tree, 'nutrition-basis-editor')).toBeDefined();
    expect(client.saveNutrition).not.toHaveBeenCalled();
    await act(async () => { tree.unmount(); });
  });
});

test('sugars and the fats are indented under carbohydrate and fat, numbers are not', async () => {
  const tree = await render(parseNutrition(lines));
  const padding = code => [byId(tree, `nutrition-name-${code}`).parent].flatMap(node => [node.props.style]).flat(3).filter(Boolean).reduce((all, style) => ({ ...all, ...style }), {}).paddingLeft;
  expect(['A003', 'A005', 'A008'].map(padding)).toEqual([undefined, undefined, undefined]);
  expect(['A004', 'A007', 'A006'].map(padding)).toEqual([16, 16, 16]);
  await act(async () => { tree.unmount(); });
});

test('the basis is changed on its own row and never interrupts editing the amounts', async () => {
  const label = ['영양정보', '총 내용량 190 mL', '총 내용량당', '나트륨 60 mg'].map((text, i) => ({ text, confidence: 0.9, bounds: { x: 0.1, y: 0.1 + i * 0.05, width: 0.5, height: 0.02 } }));
  const tree = await render(parseNutrition(label));
  const press = id => act(async () => { byId(tree, id).props.onPress(); });
  expect(byId(tree, 'nutrition-basis-summary').props.children).toBe('총 내용량 당 · 190mL');
  expect(byId(tree, 'nutrition-basis-status')).toBeUndefined();
  await press('nutrition-edit-values');
  expect(byId(tree, 'nutrition-basis-editor')).toBeUndefined();
  expect(byId(tree, 'nutrition-value-A002').props.editable).toBe(true);
  await press('nutrition-edit-values');
  await press('nutrition-edit-basis');
  expect(byId(tree, 'nutrition-value-A002').props.editable).toBe(false);
  expect(byId(tree, 'basis-total').props.accessibilityState.selected).toBe(true);
  await press('basis-custom');
  // An amount without a unit cannot be applied yet.
  await act(async () => { byId(tree, 'basis-quantity').props.onChangeText('100'); });
  expect(byId(tree, 'nutrition-basis-apply').props.disabled).toBe(true);
  expect(byId(tree, 'basis-custom').props.accessibilityState.selected).toBe(true);
  await press('basis-unit');
  await press('basis-unit-mL');
  await press('nutrition-basis-apply');
  expect(byId(tree, 'nutrition-basis-summary').props.children).toBe('100mL 당 · 190mL');
  await act(async () => { tree.unmount(); });
});

test('a basis the photo did not give is marked on its row and starts empty', async () => {
  const tree = await render(parseNutrition(lines.filter(l => !l.text.includes('내용량'))));
  expect(byId(tree, 'nutrition-basis-status').props.children).toBe('입력 필요');
  await act(async () => { byId(tree, 'nutrition-edit-basis').props.onPress(); });
  expect(byId(tree, 'basis-custom').props.accessibilityState.selected).toBe(true);
  expect(byId(tree, 'basis-quantity').props.value).toBe('');
  await act(async () => { tree.unmount(); });
});

test('manual entry accepts any basis amount such as 60g and stores it as printed', async () => {
  const client = { saveNutrition: jest.fn().mockResolvedValue(1) };
  const empty = parseNutrition([]);
  let tree;
  await act(async () => { tree = TestRenderer.create(<FmsCloudContext.Provider value={client}><NutritionReview entryMode="manual" food={{ id: 'p1', name: '과자', unit: '개', workspaceUserId: 'u1' }} result={empty} /></FmsCloudContext.Provider>); });
  const selected = () => ['total', '100g', '100ml', 'custom'].filter(id => byId(tree, `basis-${id}`).props.accessibilityState.selected);
  expect(selected()).toEqual(['total']);
  await act(async () => { byId(tree, 'basis-custom').props.onPress(); });
  expect(byId(tree, 'basis-quantity').props.value).toBe('');
  expect(selected()).toEqual(['custom']);
  await act(async () => {
    byId(tree, 'manual-package-quantity').props.onChangeText('180'); byId(tree, 'basis-quantity').props.onChangeText('60'); byId(tree, 'nutrition-value-A001').props.onChangeText('100');
  });
  for (const id of ['manual-package-unit', 'manual-package-unit-g', 'basis-unit', 'basis-unit-g']) await act(async () => { byId(tree, id).props.onPress(); });
  expect(byId(tree, 'basis-inner')).toBeUndefined();
  await act(async () => { await byId(tree, 'register-nutrition').props.onPress(); });
  const saved = client.saveNutrition.mock.calls[0][1];
  expect(saved.basis).toMatchObject({ type: 'per_quantity', quantity: '60', unit: 'g' });
  expect(saved.required.find(v => v.code === 'A001').value).toBe('100');
  expect(productNutrients({ id: 'p1', name: '과자', unit: '개', mixed: false, nutrition: saved }).values.A001).toBe(300);
  await act(async () => { tree.unmount(); });
});

test.each([['40', { quantity: '40', unit: 'g', needsUnitWeight: false }, 450], ['', { needsUnitWeight: true }, undefined]])('a typed unit such as 봉 asks for its weight and works without it: %s', async (weight, basis, energy) => {
  const client = { saveNutrition: jest.fn().mockResolvedValue(1) };
  let tree;
  await act(async () => { tree = TestRenderer.create(<FmsCloudContext.Provider value={client}><NutritionReview entryMode="manual" food={{ id: 'p1', name: '과자', unit: '개', workspaceUserId: 'u1' }} result={parseNutrition([])} /></FmsCloudContext.Provider>); });
  const press = async (...ids) => { for (const id of ids) await act(async () => { await byId(tree, id).props.onPress(); }); };
  const type = (id, text) => act(async () => { byId(tree, id).props.onChangeText(text); });
  await type('manual-package-quantity', '120'); await type('nutrition-value-A001', '150');
  await press('manual-package-unit', 'manual-package-unit-g', 'basis-custom', 'basis-unit', 'basis-unit-custom');
  await type('basis-quantity', '1'); await type('basis-unit-custom-value', '봉');
  await press('basis-unit-apply');
  if (weight) await type('basis-inner-quantity', weight);
  await press('register-nutrition');
  const saved = client.saveNutrition.mock.calls[0][1];
  expect(saved.basis).toMatchObject({ type: 'per_unit', count: '1', countUnit: '봉', printedText: weight ? '1봉(40g) 당' : '1봉 당', ...basis });
  const calculated = productNutrients({ id: 'p1', name: '과자', unit: '개', mixed: false, nutrition: saved });
  expect(calculated.values.A001).toBe(energy);
  // An unknown weight is left out and explained, never guessed.
  expect(calculated.gap).toBe(weight ? undefined : 'basis');
  await act(async () => { tree.unmount(); });
});

test('a label without a total content says exactly what is missing', async () => {
  const can = ['영양성분(200mL / 캔 기준)', '나트륨 10 mg', '비타민C 30 mg 30%'].map((text, i) => ({ text, confidence: 0.9, bounds: { x: 0.1, y: 0.1 + i * 0.05, width: 0.5, height: 0.02 } }));
  let tree;
  await act(async () => { tree = TestRenderer.create(<NutritionReview result={parseNutrition(can)} lines={can} />); });
  expect(byId(tree, 'nutrition-normalization-error').props.children).toBe('총 내용량을 입력해 주세요.');
  expect(byId(tree, 'nutrition-value-B009').props.value).toBe('30');
  expect(JSON.stringify(tree.toJSON())).toContain('1캔(200mL) 당');
  await act(async () => { tree.unmount(); });
});
