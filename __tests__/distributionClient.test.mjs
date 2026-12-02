import './loadTypescript.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { createFmsClient } = await import('../src/lib/fmsCloud.ts');
const { distributionCollections } = await import('../src/lib/distributionStock.ts');
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const session = { access_token: 'jwt', refresh_token: 'refresh', expires_in: 3600, user: { id: 'u1' } };
const source = () => ({ revision: 3, ...Object.fromEntries(distributionCollections.map(key => [key, []])),
  products: [{ id: 'bread', name: '빵', unit: '개', category: '빵류', nutritionRegistrationMode: 'mixed' }],
  donations: [{ date: '2026-12-01', items: [{ productId: 'bread', quantity: 20, location: 'A', expiryDate: '2026-12-04', deadlineType: '소비기한' }] }] });
test('distribution reads product nutrition and all stock events from one owner-filtered revision', async () => {
  const previous = global.fetch, calls = [];
  global.fetch = async (url, options) => { calls.push([url, options]); return response(url.includes('/auth/') ? session : [source()]); };
  try {
    const client = createFmsClient(() => {});
    await assert.rejects(client.loadDistributionInventory(), /로그인/); assert.equal(calls.length, 0);
    await client.signIn('x@y.z', 'pw'); const stock = await client.loadDistributionInventory();
    assert.equal(stock.revision, 3); assert.equal(stock.products[0].mixed, true);
    assert.equal(stock.lots[0].location, 'A'); assert.equal(stock.lots[0].quantity, 20);
    const [url, options] = calls[1], params = new URL(url).searchParams;
    assert.equal(params.get('user_id'), 'eq.u1'); assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer jwt');
    assert.equal(params.get('select'), ['revision', ...distributionCollections.map(key => `${key}:payload->records->collections->${key}`)].join(','));
    assert.equal(params.get('select').includes('stockMovements'), true);
    assert.equal(calls.some(([url]) => url.includes('/rpc/')), false);
  } finally { global.fetch = previous; }
});
test('empty workspace and legacy absent location-move history do not manufacture stock', async () => {
  const previous = global.fetch; let value = [];
  global.fetch = async url => response(url.includes('/auth/') ? session : value);
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw');
    assert.deepEqual(await client.loadDistributionInventory(), { revision: 0, products: [], lots: [], warnings: [] });
    const legacy = source(); legacy.stockMovements = null; value = [legacy];
    assert.equal((await client.loadDistributionInventory()).lots[0].quantity, 20);
  } finally { global.fetch = previous; }
});
test('late stock data after logout is discarded and denied reads remain errors', async () => {
  const previous = global.fetch; let finish;
  global.fetch = async url => url.includes('/auth/') ? response(session) : new Promise(resolve => { finish = resolve; });
  try {
    const client = createFmsClient(() => {}); await client.signIn('x@y.z', 'pw');
    const pending = client.loadDistributionInventory(); await Promise.resolve(); client.clear(); finish(response([source()]));
    await assert.rejects(pending, /로그인/);
    global.fetch = async url => response(url.includes('/auth/') ? session : {}, url.includes('/auth/') ? 200 : 403);
    await client.signIn('x@y.z', 'pw'); await assert.rejects(client.loadDistributionInventory(), /권한/);
  } finally { global.fetch = previous; }
});
