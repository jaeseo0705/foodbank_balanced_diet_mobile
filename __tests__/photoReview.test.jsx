import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { NutritionReview } from '../src/components/NutritionReview';
import { parseNutrition } from '../src/lib/nutritionParser';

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

test('a strongly tilted photo asks for a new photo or a full check', async () => {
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
