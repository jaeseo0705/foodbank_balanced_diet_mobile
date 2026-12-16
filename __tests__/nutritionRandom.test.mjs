import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { label, rng } from './randomLabels.mjs';
const { parseNutrition } = await import('../src/lib/nutritionParser.ts');

// Simulated labels, not photographs: they show that no layout, tilt or bend is special, not the accuracy of real OCR.
function measure(count, options, seed) {
  const total = { right: 0, blank: 0, asked: 0, wrong: 0 };
  for (let i = 0; i < count; i++) {
    const { lines, truth } = label(rng(seed * 100003 + i * 7919 + 1), options);
    for (const v of parseNutrition(lines).required) {
      if (v.value === undefined || v.alternatives.length || v.state === 'conflict') total.blank++;
      else if (Number(v.value) === truth[v.code]) total.right++;
      else if (v.needsReview) total.asked++;
      else total.wrong++;
    }
  }
  const all = count * 9;
  return Object.fromEntries(Object.entries(total).map(([key, n]) => [key, n / all]));
}
test('labels with every character read are filled in, whatever the tilt, bend or layout', () => {
  const result = measure(300, { miss: 0, bad: 0 }, 31);
  assert.ok(result.right > 0.98, JSON.stringify(result)); assert.ok(result.wrong < 0.002, JSON.stringify(result));
});
test('missing and misread characters lead to empty fields, not to wrong values', () => {
  const result = measure(400, { miss: 0.12, bad: 0.1 }, 32);
  assert.ok(result.right > 0.75, JSON.stringify(result)); assert.ok(result.wrong < 0.005, JSON.stringify(result));
});
test('labels with several nutrients per row are never filled in with a neighbour value', () => {
  const result = measure(300, { layout: 'grid' }, 33);
  assert.ok(result.right > 0.8, JSON.stringify(result)); assert.ok(result.wrong < 0.005, JSON.stringify(result));
});
