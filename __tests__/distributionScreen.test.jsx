import { act, create } from 'react-test-renderer';
import { AppState } from 'react-native';
import { FmsCloudContext } from '../src/context/FmsCloudContext';
import { DistributionScreen } from '../src/screens/DistributionScreen';

const planId = '00000000-0000-4000-8000-000000000001';
const codes = { A001: ['200', 'kcal'], A002: ['100', 'mg'], A003: ['20', 'g'], A005: ['5', 'g'], A007: ['2', 'g'], A009: ['10', 'g'] };
const nutrition = { fmsUnit: '모', valueBasis: 'label', origin: 'photo', package: { quantity: '300', unit: 'g' }, basis: { type: 'per_quantity', quantity: '100', unit: 'g' },
  required: Object.entries(codes).map(([code, [value, unit]]) => ({ code, name: code, state: 'exact', value, unit })), additional: [] };
const product = (id, name, unit, patch = {}) => ({ id, name, barcode: '', category: '가공식품', unit, quantity: 10, mixed: false, unsafe: false, enabled: true, ...patch });
const stock = () => ({ revision: 1, warnings: [], products: [product('rice', '즉석밥', '개'), product('tofu', '두부', '모', { nutrition }), product('kimchi', '무김치', '개', { quantity: 0 }), product('snack', '쌀과자', '봉')], lots: [
  { id: 'rice-lot', productId: 'rice', location: '창고 A', quantity: 100, expiryDate: '2027-06-30', deadlineType: '소비기한' },
  { id: 'tofu-lot', productId: 'tofu', location: '냉장고', quantity: 20, expiryDate: '2026-12-20', deadlineType: '소비기한' },
  { id: 'snack-lot', productId: 'snack', location: '창고 A', quantity: 40, expiryDate: '2026-12-14', deadlineType: '소비기한' },
] });
const saved = () => ({ id: planId, revision: 3, date: '2026-12-18', updatedAt: '2026-12-16T00:00:00Z', items: [
  { productId: 'tofu', name: '두부', unit: '모', quantity: '1', expiryDate: '2026-12-20', deadlineType: '소비기한' },
  { productId: 'rice', name: '즉석밥', unit: '개', quantity: '3', expiryDate: '2027-06-30', deadlineType: '소비기한' }] });
let client, renderer, onBack;
const byId = id => renderer.root.findAllByProps({ testID: id })[0];
const press = async id => { await act(async () => { await byId(id).props.onPress(); }); };
const type = async (id, value) => { await act(async () => { byId(id).props.onChangeText(value); }); };
const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.children ? text(node.children) : '';
const shown = id => text(byId(id));
const checked = id => renderer.root.findAll(node => node.props.testID === id && node.props.accessibilityState)[0].props.accessibilityState.checked;
const order = prefix => [...new Set(renderer.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith(prefix)).map(node => node.props.testID))];
async function render(plans = [saved()]) {
  onBack = jest.fn();
  client = { loadDistributionInventory: jest.fn().mockResolvedValue(stock()), loadDistributionPlans: jest.fn().mockResolvedValue(plans),
    saveDistributionPlan: jest.fn().mockResolvedValue({ revision: 1, updatedAt: 'now' }), deleteDistributionPlan: jest.fn().mockResolvedValue(undefined) };
  await act(async () => { renderer = create(<FmsCloudContext.Provider value={client}><DistributionScreen onBack={onBack} /></FmsCloudContext.Provider>); });
}
async function addTofu() { await press('plan-new'); await type('plan-date', '2026-12-18'); await press('plan-add'); await press('plan-choose-tofu'); await press('plan-add-confirm'); }
beforeEach(async () => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-12-16T03:00:00Z')); await render(); });
afterEach(async () => { await act(async () => { renderer.unmount(); }); jest.restoreAllMocks(); jest.useRealTimers(); });

test('saved plans are listed without recipients or stock, and an empty list still allows a new plan', async () => {
  expect(shown(`plan-${planId}`)).toContain('12월 18일 배분'); expect(shown(`plan-${planId}`)).toContain('두부, 즉석밥');
  expect(shown(`plan-${planId}`)).not.toContain('재고');
  await act(async () => { renderer.unmount(); }); await render([]);
  expect(byId('plan-list-empty')).toBeDefined(); expect(byId('plan-new')).toBeDefined();
});

test('a plan is composed by hand and saved with per-person quantities only', async () => {
  await press('plan-new');
  expect(byId('plan-empty')).toBeDefined(); expect(byId('plan-save').props.disabled).toBe(true);
  await type('plan-date', '2026-12-18'); await press('plan-add');
  await press('plan-choose-tofu'); await press('plan-choose-kimchi'); await type('plan-choose-quantity-tofu', '2');
  await press('plan-add-confirm');
  expect(shown('plan-item-tofu')).toContain('소비기한 2026-12-20'); expect(shown('plan-item-tofu')).not.toContain('재고');
  expect(byId('plan-recommend')).toBeUndefined();
  await press('plan-save');
  const [id, revision, date, items] = client.saveDistributionPlan.mock.calls[0];
  expect(id).toMatch(/^[0-9a-f-]{36}$/); expect(revision).toBe(0); expect(date).toBe('2026-12-18');
  expect(items).toEqual([{ productId: 'tofu', name: '두부', unit: '모', quantity: '2', expiryDate: '2026-12-20', deadlineType: '소비기한' },
    { productId: 'kimchi', name: '무김치', unit: '개', quantity: '1', expiryDate: '', deadlineType: '' }]);
  expect(byId('distribution-screen')).toBeDefined(); expect(client.loadDistributionPlans).toHaveBeenCalledTimes(2);
});

test('expired products are shown last and cannot be chosen', async () => {
  await press('plan-new'); await type('plan-date', '2026-12-18'); await press('plan-add');
  expect(order('plan-choose-')).toEqual(['plan-choose-tofu', 'plan-choose-rice', 'plan-choose-kimchi', 'plan-choose-snack']);
  expect(byId('plan-choose-snack').props.disabled).toBe(true); expect(shown('plan-choose-snack')).toContain('기한 경과');
  expect(byId('plan-choose-kimchi').props.disabled).toBe(false);
});

test('moving the date past an expiry marks the item and blocks saving until it is removed', async () => {
  await addTofu(); await type('plan-date', '2026-12-21');
  expect(shown('plan-item-tofu')).toContain('기한 경과');
  await press('plan-save'); expect(shown('plan-error')).toContain('두부'); expect(client.saveDistributionPlan).not.toHaveBeenCalled();
  await type('plan-date', '2026-12-10'); await press('plan-save'); expect(shown('plan-error')).toContain('오늘 이후');
  await type('plan-date', '2026-12-18'); await press('plan-save'); expect(client.saveDistributionPlan).toHaveBeenCalledTimes(1);
});

test('nutrition shows nine nutrients, counts exclusions and explains them per product', async () => {
  await press(`plan-${planId}`);
  expect(order('plan-nutrient-')).toHaveLength(9);
  expect(shown('plan-nutrient-A001')).toBe('열량1개 제외600 kcal'); expect(shown('plan-nutrient-A004')).toBe('당류2개 제외미확인');
  expect(shown('plan-excluded')).toContain('2개');
  await press('plan-excluded');
  expect(shown('plan-excluded-dialog')).toContain('당류, 트랜스지방, 콜레스테롤 값 없음'); expect(shown('plan-excluded-dialog')).toContain('영양정보 미등록');
  await press('plan-excluded-close'); await type('plan-quantity-tofu', '2'); expect(shown('plan-nutrient-A001')).toContain('1,200 kcal');
});

test('rarely changed conditions are folded while priority products are listed soonest expiry first', async () => {
  await press('plan-new'); await type('plan-date', '2026-12-18'); await press('plan-recommend');
  expect(byId('plan-recipients')).toBeDefined(); expect(byId('plan-near-days')).toBeUndefined(); expect(byId('plan-energy')).toBeUndefined();
  await press('plan-more'); expect(byId('plan-near-days').props.value).toBe('3'); expect(byId('plan-energy')).toBeDefined();
  expect(order('plan-priority-').filter(id => id !== 'plan-priority-query')).toEqual(['plan-priority-tofu-lot', 'plan-priority-rice-lot', 'plan-priority-product:kimchi', 'plan-priority-snack-lot']);
  expect(shown('plan-priority-tofu-lot')).toContain('냉장고 · 재고 20 모'); expect(shown('plan-priority-tofu-lot')).not.toContain('FMS');
  expect(byId('plan-priority-snack-lot').props.disabled).toBe(true);
  await press('plan-recommend-run'); expect(shown('plan-conditions-error')).toContain('배분 인원');
  await press('plan-priority-tofu-lot'); expect(checked('plan-priority-tofu-lot')).toBe(true);
  await type('plan-recipients', '30'); await press('back-button'); await press('plan-recommend');
  expect(byId('plan-recipients').props.value).toBe('30'); expect(checked('plan-priority-tofu-lot')).toBe(true);
});

async function recommendOne() { await press('plan-new'); await type('plan-date', '2026-12-18'); await press('plan-recommend'); await type('plan-recipients', '30'); await type('plan-max-items', '1'); await press('plan-recommend-run'); }

test('a recommendation fills the bundle and left-out products are added as priority products', async () => {
  const source = stock(); source.products.push(product('bun', '단팥빵', '개'));
  source.lots.push({ id: 'bun-lot', productId: 'bun', location: '창고 A', quantity: 50, expiryDate: '2026-12-21', deadlineType: '소비기한' });
  client.loadDistributionInventory.mockResolvedValue(source); await recommendOne();
  expect(order('plan-item-')).toEqual(['plan-item-tofu']); expect(shown('plan-item-tofu')).toContain('기한 임박'); expect(shown('plan-item-tofu')).not.toContain('재고');
  expect(shown('plan-recommend')).toBe('추천 조건 변경'); expect(shown('plan-leftover')).toContain('단팥빵');
  await press('plan-leftover-bun'); expect(byId('plan-leftover')).toBeUndefined(); expect(shown('plan-item-bun')).toContain('우선 출고');
  await press('plan-add'); await press('plan-choose-rice'); await press('plan-add-confirm'); expect(shown('plan-item-rice')).toContain('우선 출고');
  await press('plan-recommend'); expect(checked('plan-priority-bun-lot')).toBe(true); expect(checked('plan-priority-rice-lot')).toBe(true);
  await press('plan-recommend-run'); expect(byId('plan-replace-dialog')).toBeUndefined(); expect(order('plan-item-')).toEqual(['plan-item-bun', 'plan-item-rice']);
  await press('plan-remove-bun'); await press('plan-recommend'); expect(checked('plan-priority-bun-lot')).toBe(false);
});

test('what earlier saved plans contained gives other products their turn', async () => {
  await act(async () => { renderer.unmount(); }); await render([{ ...saved(), date: '2026-12-17' }]);
  const source = stock(); source.products.push(product('tuna', '참치', '캔')); source.lots.push({ id: 'tuna-lot', productId: 'tuna', location: '창고 A', quantity: 100, expiryDate: '2027-08-30', deadlineType: '소비기한' });
  source.lots.find(lot => lot.id === 'tofu-lot').expiryDate = '2027-01-20'; client.loadDistributionInventory.mockResolvedValue(source);
  await recommendOne(); expect(order('plan-item-')).toEqual(['plan-item-tuna']);
});

test('recommending again asks before replacing edits', async () => {
  await recommendOne(); await type('plan-quantity-tofu', '2'); await press('plan-recommend'); await press('plan-recommend-run');
  expect(byId('plan-replace-dialog')).toBeDefined(); await press('plan-replace-cancel'); await press('back-button'); expect(byId('plan-quantity-tofu').props.value).toBe('2');
  await press('plan-recommend'); await press('plan-recommend-run'); await press('plan-replace-confirm'); expect(byId('plan-quantity-tofu').props.value).toBe('1');
});

test('leaving with changes asks once, and an unchanged plan closes immediately', async () => {
  await press(`plan-${planId}`); expect(byId('plan-save').props.disabled).toBe(true);
  await press('back-button'); expect(byId('distribution-screen')).toBeDefined();
  await press(`plan-${planId}`); await press('plan-remove-rice'); await press('back-button');
  expect(byId('plan-leave-dialog')).toBeDefined(); await press('plan-leave-stay'); expect(byId('plan-item-tofu')).toBeDefined();
  await press('back-button'); await press('plan-leave-discard');
  expect(byId('distribution-screen')).toBeDefined(); expect(client.saveDistributionPlan).not.toHaveBeenCalled();
  await press(`plan-${planId}`); await press('plan-remove-rice'); await press('back-button'); await press('plan-leave-save');
  expect(client.saveDistributionPlan.mock.calls[0].slice(0, 3)).toEqual([planId, 3, '2026-12-18']);
});

test('a failed save keeps the composed plan and the same ID for a retry', async () => {
  await addTofu(); client.saveDistributionPlan.mockRejectedValueOnce(new Error('인터넷 연결을 확인한 뒤 다시 시도해 주세요.'));
  await press('plan-save'); expect(shown('plan-error')).toContain('인터넷'); expect(byId('plan-item-tofu')).toBeDefined();
  await press('plan-save'); const calls = client.saveDistributionPlan.mock.calls; expect(calls).toHaveLength(2); expect(calls[0][0]).toBe(calls[1][0]);
});

test('deleting asks first and uses the opened revision', async () => {
  await press(`plan-${planId}`); await press('plan-delete'); expect(client.deleteDistributionPlan).not.toHaveBeenCalled();
  await press('plan-delete-confirm'); expect(client.deleteDistributionPlan).toHaveBeenCalledWith(planId, 3); expect(byId('distribution-screen')).toBeDefined();
});

test('returning to the app refreshes stock and keeps the composed plan', async () => {
  const spy = jest.spyOn(AppState, 'addEventListener');
  await addTofu(); const before = client.loadDistributionInventory.mock.calls.length;
  await act(async () => { spy.mock.calls.filter(([event]) => event === 'change').at(-1)[1]('active'); });
  expect(client.loadDistributionInventory.mock.calls.length).toBe(before + 1); expect(byId('plan-item-tofu')).toBeDefined();
});

test('list and stock errors are shown with a retry', async () => {
  client.loadDistributionPlans.mockRejectedValueOnce(new Error('배분안 저장 기능의 SQL이 아직 적용되지 않았습니다.'));
  await press('plan-refresh'); expect(shown('plan-list-error')).toContain('SQL'); expect(byId('plan-new')).toBeUndefined();
  await press('plan-list-retry'); client.loadDistributionInventory.mockRejectedValueOnce(new Error('재고 오류'));
  await press('plan-new'); await press('plan-add'); expect(shown('plan-stock-error')).toBe('재고 오류');
  await press('plan-stock-retry'); expect(byId('plan-choose-tofu')).toBeDefined();
});
