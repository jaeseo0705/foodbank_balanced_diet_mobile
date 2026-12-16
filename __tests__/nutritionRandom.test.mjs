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
test('tables printed in two columns are read column by column', () => {
  const result = measure(300, { layout: 'columns' }, 34);
  assert.ok(result.right > 0.88, JSON.stringify(result)); assert.ok(result.wrong < 0.005, JSON.stringify(result));
});
test('a misread letter in 총 내용량 loses neither the total content nor the basis, and never invents one', () => {
  const count = 300; let content = 0, basis = 0, wrong = 0;
  for (let i = 0; i < count; i++) {
    const { lines, pack, per100 } = label(rng(35 * 100003 + i * 7919 + 1), { layout: i % 2 ? 'columns' : undefined, phrase: 1, miss: 0, bad: 0 });
    const found = parseNutrition(lines), type = per100 ? 'per_quantity' : 'total_package';
    if (Number(found.package?.quantity) === pack) content++; else if (found.package && !found.basis.needsReview) wrong++;
    if (found.basis.type === type) basis++; else if (found.basis.type !== 'unknown' && !found.basis.needsReview) wrong++;
  }
  assert.ok(content / count > 0.95, `content ${content}`); assert.ok(basis / count > 0.95, `basis ${basis}`); assert.equal(wrong, 0);
});
test('vitamins and minerals are read in every layout, and a printed one never disappears', () => {
  for (const layout of [undefined, 'columns']) for (const [bad, least] of [[0, 0.98], [0.08, 0.8]]) {
    let all = 0, right = 0, wrong = 0, gone = 0;
    for (let i = 0; i < 120; i++) {
      const { lines, truth, order } = label(rng(36 * 100003 + i * 7919 + 1), { layout, vitamins: true, bad, miss: 0 }), result = parseNutrition(lines);
      for (const code of order.filter(c => !c.startsWith('A'))) {
        const v = result.additional.find(v => v.code === code); all++;
        if (!v) gone++; else if (Number(v.value) === truth[code]) right++; else if (v.value !== undefined && !v.needsReview) wrong++;
      }
    }
    const seen = JSON.stringify({ layout, bad, all, right, wrong, gone });
    assert.ok(right / all > least, seen); assert.ok(wrong / all < 0.005, seen); if (!bad) assert.equal(gone, 0, seen);
  }
});
