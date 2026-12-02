import { act, create } from 'react-test-renderer';
import { AppState } from 'react-native';
import { FmsCloudContext } from '../src/context/FmsCloudContext';
import { DistributionScreen } from '../src/screens/DistributionScreen';

const stock = () => ({ revision: 1, warnings: [], products: [
  { id: 'bread', name: '빵', barcode: '', category: '빵류', unit: '개', quantity: 10, mixed: true, unsafe: false, enabled: true },
  { id: 'milk', name: '우유', barcode: '', category: '유제품', unit: '팩', quantity: 30, mixed: false, unsafe: false, enabled: true },
], lots: [
  { id: 'bread-lot', productId: 'bread', location: '냉장 A', quantity: 10, expiryDate: '2026-12-03', deadlineType: '소비기한' },
  { id: 'milk-lot', productId: 'milk', location: '냉장 B', quantity: 30, expiryDate: '2026-12-20', deadlineType: '유통기한' },
] });
let client, renderer;
const byId = id => renderer.root.findAllByProps({ testID: id })[0];
async function enterRecipients(value = '10') {
  await act(async () => { byId('distribution-recipients').props.onChangeText(value); });
}
async function recommend() { await act(async () => { await byId('distribution-recommend').props.onPress(); }); }
beforeEach(async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-02T03:00:00Z'));
  client = { loadDistributionInventory: jest.fn().mockResolvedValue(stock()), saveNutrition: jest.fn() };
  await act(async () => { renderer = create(<FmsCloudContext.Provider value={client}><DistributionScreen onBack={jest.fn()} /></FmsCloudContext.Provider>); });
  await act(async () => { byId('distribution-date').props.onChangeText('2026-12-02'); });
});
afterEach(async () => { await act(async () => { renderer.unmount(); }); jest.restoreAllMocks(); jest.useRealTimers(); });

test('recipients are required and no priority choice is needed to recommend', async () => {
  await recommend();
  expect(byId('distribution-error')).toBeDefined();
  await enterRecipients(); await recommend();
  expect(byId('distribution-result')).toBeDefined();
  expect(byId('distribution-result-bread')).toBeDefined();
  expect(byId('distribution-total-bread').props.children.join('')).toContain('전체 필요 10 개');
  expect(client.loadDistributionInventory).toHaveBeenCalledTimes(2);
  expect(client.saveNutrition).not.toHaveBeenCalled();
});

test('equal per-person quantity edits recalculate totals and excessive quantities show an issue', async () => {
  await enterRecipients(); await recommend();
  await act(async () => { byId('distribution-quantity-milk').props.onChangeText('2'); });
  expect(byId('distribution-nutrition')).toBeUndefined();
  await act(async () => { byId('distribution-apply-quantities').props.onPress(); });
  expect(byId('distribution-total-milk').props.children.join('')).toContain('전체 필요 20 팩');
  await act(async () => { byId('distribution-quantity-milk').props.onChangeText('4'); });
  await act(async () => { byId('distribution-apply-quantities').props.onPress(); });
  expect(byId('distribution-infeasible') || byId('distribution-error')).toBeDefined();
  expect(byId('distribution-result-milk')).toBeDefined();
  expect(byId('distribution-quantity-milk').props.value).toBe('4');
  await act(async () => { byId('distribution-quantity-milk').props.onChangeText('3'); });
  await act(async () => { byId('distribution-apply-quantities').props.onPress(); });
  expect(byId('distribution-error')).toBeUndefined();
  expect(byId('distribution-total-milk').props.children.join('')).toContain('전체 필요 30 팩');
});

test('priority selection invalidates the previous result and a chosen product can be explicitly removed', async () => {
  await enterRecipients(); await recommend();
  await act(async () => { byId('distribution-priority-bread-lot').props.onPress(); });
  expect(byId('distribution-result')).toBeUndefined();
  await recommend();
  await act(async () => { byId('distribution-remove-bread').props.onPress(); });
  expect(byId('distribution-result-bread')).toBeUndefined();
  expect(byId('distribution-priority-bread-lot').props.accessibilityState.checked).toBe(false);
  await act(async () => { byId('distribution-add-bread-lot').props.onPress(); });
  expect(byId('distribution-result-bread')).toBeDefined();
});

test('refresh invalidates results and retains an explicit error if the latest stock cannot be loaded', async () => {
  await enterRecipients(); await recommend();
  client.loadDistributionInventory.mockRejectedValueOnce(new Error('연결을 확인해 주세요.'));
  await act(async () => { await byId('distribution-refresh').props.onPress(); });
  expect(byId('distribution-result')).toBeUndefined();
  expect(byId('distribution-load-error').props.children).toBe('연결을 확인해 주세요.');
  expect(byId('distribution-recommend')).toBeUndefined();
});

test('returning to the app rereads stock and invalidates the prior recommendation', async () => {
  const spy = jest.spyOn(AppState, 'addEventListener');
  await act(async () => { renderer.unmount(); renderer = create(<FmsCloudContext.Provider value={client}><DistributionScreen onBack={jest.fn()} /></FmsCloudContext.Provider>); });
  await act(async () => { byId('distribution-date').props.onChangeText('2026-12-02'); });
  await enterRecipients(); await recommend();
  const callback = spy.mock.calls.find(([event]) => event === 'change')[1];
  await act(async () => { callback('active'); });
  expect(byId('distribution-result')).toBeUndefined();
  expect(client.loadDistributionInventory.mock.calls.length).toBeGreaterThanOrEqual(3);
});

test('a past distribution date cannot make currently expired lots eligible again', async () => {
  await enterRecipients();
  await act(async () => { byId('distribution-date').props.onChangeText('2026-11-30'); });
  await recommend();
  expect(byId('distribution-result')).toBeUndefined();
  expect(byId('distribution-error').props.children).toContain('오늘 이후');
});

test('a failed fresh recommendation request never leaves the previous result visible', async () => {
  await enterRecipients(); await recommend();
  client.loadDistributionInventory.mockRejectedValueOnce(new Error('최신 재고 확인 실패'));
  await recommend();
  expect(byId('distribution-result')).toBeUndefined();
  expect(byId('distribution-error').props.children).toBe('최신 재고 확인 실패');
  expect(byId('distribution-recipients').props.value).toBe('10');
  expect(byId('distribution-recommend').props.disabled).toBe(false);
});

test('fresh recommendation reading freezes conditions until the requested snapshot arrives', async () => {
  await enterRecipients();
  let finish, pending;
  client.loadDistributionInventory.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { pending = byId('distribution-recommend').props.onPress(); });
  expect(byId('distribution-recipients').props.editable).toBe(false);
  expect(byId('distribution-date').props.editable).toBe(false);
  expect(byId('distribution-priority-bread-lot').props.disabled).toBe(true);
  expect(byId('distribution-recommend').props.disabled).toBe(true);
  await act(async () => { finish(stock()); await pending; });
  expect(byId('distribution-result')).toBeDefined();
  expect(byId('distribution-recipients').props.editable).toBe(true);
});

test('manual addition accepts an explicit common fractional quantity for bulk stock', async () => {
  const latest = stock();
  latest.products.push({ id: 'rice', name: '쌀', barcode: '', category: '곡물류', unit: 'kg', quantity: 0.3, mixed: false, unsafe: false, enabled: true });
  latest.lots.push({ id: 'rice-lot', productId: 'rice', location: '창고 C', quantity: 0.3, expiryDate: '2026-12-25', deadlineType: '소비기한' });
  client.loadDistributionInventory.mockResolvedValue(latest);
  await enterRecipients('3');
  await act(async () => { byId('distribution-item-count').props.onChangeText('1'); });
  await recommend();
  expect(byId('distribution-result-rice')).toBeUndefined();
  await act(async () => { byId('distribution-add-quantity-rice-lot').props.onChangeText('0.05'); });
  await act(async () => { byId('distribution-add-rice-lot').props.onPress(); });
  expect(byId('distribution-quantity-rice').props.value).toBe('0.05');
  expect(byId('distribution-total-rice').props.children.join('')).toContain('전체 필요 0.15 kg');
});

test('a priority lot removed in the newest snapshot is reported and can be explicitly cleared', async () => {
  await enterRecipients();
  await act(async () => { byId('distribution-priority-bread-lot').props.onPress(); });
  const latest = stock();
  latest.products[0].quantity = 0;
  latest.lots = latest.lots.filter(lot => lot.id !== 'bread-lot');
  client.loadDistributionInventory.mockResolvedValueOnce(latest);
  await recommend();
  expect(byId('distribution-infeasible')).toBeDefined();
  expect(byId('distribution-clear-priority')).toBeDefined();
  await act(async () => { byId('distribution-clear-priority').props.onPress(); });
  expect(byId('distribution-result')).toBeUndefined();
  expect(byId('distribution-clear-priority')).toBeUndefined();
});

test('a rejected direct addition preserves the current basket and the quantity to correct', async () => {
  await enterRecipients();
  await act(async () => { byId('distribution-item-count').props.onChangeText('1'); });
  await recommend();
  expect(byId('distribution-result-milk')).toBeUndefined();
  await act(async () => { byId('distribution-add-quantity-milk-lot').props.onChangeText('100'); });
  await act(async () => { byId('distribution-add-milk-lot').props.onPress(); });
  expect(byId('distribution-result-bread')).toBeDefined();
  expect(byId('distribution-result-milk')).toBeUndefined();
  expect(byId('distribution-add-quantity-milk-lot').props.value).toBe('100');
  expect(byId('distribution-error')).toBeDefined();
  await act(async () => { byId('distribution-add-quantity-milk-lot').props.onChangeText('2'); });
  await act(async () => { byId('distribution-add-milk-lot').props.onPress(); });
  expect(byId('distribution-error')).toBeUndefined();
  expect(byId('distribution-total-milk').props.children.join('')).toContain('전체 필요 20 팩');
});
