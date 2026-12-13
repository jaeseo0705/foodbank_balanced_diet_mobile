import assert from 'node:assert/strict';
import { test } from 'node:test';
import './loadTypescript.mjs';
const { summarizeHome, HOME_NEAR_EXPIRY_DAYS } = await import('../src/lib/homeSummary.ts');

const product = (id, values = {}) => ({ id, name: id, barcode: '', category: '', unit: '개', quantity: 1, mixed: false, unsafe: false, enabled: true, ...values });
const lot = (id, productId, expiryDate, quantity = 1) => ({ id, productId, location: '창고', expiryDate, deadlineType: '소비기한', quantity });
const now = new Date(2026, 11, 14, 9, 0);

test('lists expired and near-expiry stock in date order with FMS units', () => {
  const stock = { revision: 1, warnings: [],
    products: [product('우유', { unit: '팩' }), product('두부', { unit: '모' }), product('참치')],
    lots: [lot('a', '우유', '2026-12-16', 12), lot('b', '두부', '2026-12-13', 4), lot('c', '참치', '2027-08-30', 60)] };
  const summary = summarizeHome(stock, now);
  assert.deepEqual(summary.rows.map(row => [row.name, row.unit, row.quantity, row.daysLeft]), [['두부', '모', 4, -1], ['우유', '팩', 12, 2]]);
  assert.equal(summary.nearExpiry, 1);
});

test('includes the last day of the window, today, and skips undated or empty stock', () => {
  const stock = { revision: 1, warnings: [], products: [product('p')],
    lots: [lot('edge', 'p', '2026-12-21'), lot('over', 'p', '2026-12-22'), lot('today', 'p', '2026-12-14'), lot('none', 'p', ''), lot('zero', 'p', '2026-12-15', 0)] };
  assert.equal(HOME_NEAR_EXPIRY_DAYS, 7);
  assert.deepEqual(summarizeHome(stock, now).rows.map(row => [row.id, row.daysLeft]), [['today', 0], ['edge', 7]]);
});

test('counts products without nutrition, skipping mixed products', () => {
  const stock = { revision: 1, warnings: [], lots: [],
    products: [product('a'), product('b', { nutrition: { energyKcal: 1 } }), product('c', { mixed: true }), product('d', { nutrition: null })] };
  assert.equal(summarizeHome(stock, now).unregistered, 2);
});
