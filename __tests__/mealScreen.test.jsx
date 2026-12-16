import { act, create } from 'react-test-renderer';
import { FmsCloudContext } from '../src/context/FmsCloudContext';
import { MealScreen } from '../src/screens/MealScreen';
import publicFoods from './fixtures/publicFoods.json';

const ids = { past: '00000000-0000-4000-8000-000000000001', coming: '00000000-0000-4000-8000-000000000002' };
const item = (productId, name, unit, quantity) => ({ productId, name, unit, quantity, expiryDate: '', deadlineType: '' });
const plans = () => [{ id: ids.coming, revision: 1, date: '2026-12-23', updatedAt: 'a', items: [item('rice', '즉석밥', '개', '1')] },
  { id: ids.past, revision: 1, date: '2026-12-18', updatedAt: 'a', items: [item('bread', '빵', '개', '3'), item('rice', '즉석밥', '개', '3')] }];
const product = (id, name, unit, patch = {}) => ({ id, name, barcode: '', category: '가공식품', unit, quantity: 10, mixed: false, unsafe: false, enabled: true, ...patch });
const stock = () => ({ revision: 1, warnings: [], lots: [], products: [product('bread', '빵', '개', { mixed: true }), product('rice', '즉석밥', '개', { nutrition: {} }), product('tuna', '참치', '캔', { nutrition: {} })] });
const people = [{ id: 'p1', name: '가', note: '' }, { id: 'p2', name: '나', note: '1951-01-01' }];
let client, renderer, received;
const byId = id => renderer.root.findAllByProps({ testID: id })[0];
const press = async id => { await act(async () => { await byId(id).props.onPress(); }); };
const type = async (id, value) => { await act(async () => { byId(id).props.onChangeText(value); }); };
const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.children ? text(node.children) : '';
const shown = id => text(byId(id));
// Both people already asked for a meal (on the list, nothing checked yet) unless a test starts empty.
const requested = () => people.map(person => ({ recipientId: person.id, revision: 1, items: [], updatedAt: 'then' }));
const upsert = (recipientId, revision, items) => { received = [...received.filter(row => row.recipientId !== recipientId), { recipientId, revision: revision + 1, items, updatedAt: 'now' }]; };
async function render(rows = plans(), start = requested()) {
  received = start;
  client = { loadDistributionPlans: jest.fn().mockResolvedValue(rows), loadDistributionInventory: jest.fn().mockResolvedValue(stock()), searchFoods: jest.fn().mockResolvedValue([publicFoods[0]]),
    loadReceivedItems: jest.fn(async () => ({ recipients: people, received })), deleteReceivedItems: jest.fn(async (planId, recipientId) => { received = received.filter(row => row.recipientId !== recipientId); }),
    saveMealRequest: jest.fn(async (planId, recipientId, revision) => { upsert(recipientId, revision, []); }),
    saveReceivedItems: jest.fn(async (planId, recipientId, revision, items) => { upsert(recipientId, revision, items); return { revision: revision + 1, updatedAt: 'now' }; }) };
  await act(async () => { renderer = create(<FmsCloudContext.Provider value={client}><MealScreen onBack={jest.fn()} /></FmsCloudContext.Provider>); });
}
beforeEach(async () => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-12-19T03:00:00Z')); await render(); });
afterEach(async () => { await act(async () => { renderer.unmount(); }); jest.restoreAllMocks(); jest.useRealTimers(); });

test('a meal starts only from a saved plan, and the latest plan up to today is chosen first', async () => {
  expect(shown('meal-plan')).toContain('12월 18일 · 2개 물품'); expect(client.loadReceivedItems).toHaveBeenCalledWith(ids.past);
  await press('meal-plan'); await press(`meal-plan-${ids.coming}`); expect(shown('meal-plan')).toContain('12월 23일'); expect(client.loadReceivedItems).toHaveBeenLastCalledWith(ids.coming);
  await act(async () => { renderer.unmount(); }); await render([]); expect(shown('meal-no-plan')).toContain('배분안을 먼저'); expect(byId('meal-person-p1')).toBeUndefined();
});

test('the list starts empty: people who asked are added first, can be taken out, and the birth date tells same names apart', async () => {
  await act(async () => { renderer.unmount(); }); await render(plans(), []);
  expect(shown('meal-person-empty')).toContain('먼저 추가'); expect(byId('meal-person-p1')).toBeUndefined();
  await press('meal-person-add'); expect(shown('meal-add-p2')).toContain('1951-01-01'); await type('meal-add-query', '가'); expect(byId('meal-add-p2')).toBeUndefined();
  await press('meal-add-p1'); expect(client.saveMealRequest).toHaveBeenCalledWith(ids.past, 'p1', 0);
  expect(byId('meal-add-dialog')).toBeUndefined(); expect(shown('meal-person-status-p1')).toBe('물품 확인 전'); expect(byId('meal-person-p2')).toBeUndefined();
  await press('meal-person-add'); await press('meal-add-p2'); expect(byId('meal-person-p2')).toBeDefined();
  await press('meal-person-remove-p2'); await press('meal-remove-confirm'); expect(client.deleteReceivedItems).toHaveBeenCalledWith(ids.past, 'p2', 1); expect(byId('meal-person-p2')).toBeUndefined();
});

test('the plan is prefilled, staff take out, put back and add, and the confirmed list is saved for that person', async () => {
  await press('meal-person-p1'); expect(byId('received-quantity-bread').props.value).toBe('3'); expect(shown('received-screen')).not.toContain('재고');
  await press('received-remove-bread'); expect(shown('received-removed')).toContain('빵'); await press('received-restore-bread'); expect(byId('received-removed')).toBeUndefined();
  await press('received-remove-bread'); await type('received-quantity-rice', '2'); await press('received-add'); await press('plan-choose-tuna'); await press('plan-add-confirm');
  await press('received-confirm');
  expect(client.saveReceivedItems.mock.calls[0]).toEqual([ids.past, 'p1', 1, [{ productId: 'rice', name: '즉석밥', unit: '개', quantity: '2', actual: [] }, { productId: 'tuna', name: '참치', unit: '캔', quantity: '1', actual: [] }]]);
  expect(shown('meal-person-p1')).toContain('물품 확인함'); expect(shown('meal-person-p2')).not.toContain('물품 확인함');
  await press('meal-person-p1'); expect(byId('received-quantity-rice').props.value).toBe('2'); expect(shown('received-removed')).toContain('빵'); expect(byId('received-confirm')).toBeUndefined(); expect(byId('received-suggest')).toBeDefined();
});

test('an unspecific product can be recorded as the breads that were really received', async () => {
  await press('meal-person-p1'); expect(byId('received-detail-rice')).toBeUndefined(); await press('received-detail-bread');
  await type('actual-name-0', '단팥빵'); await type('actual-quantity-0', '2'); await press('actual-add'); expect(byId('actual-quantity-1').props.value).toBe('1');
  await type('actual-name-1', '크림빵'); await type('actual-quantity-1', '2'); await press('actual-save'); expect(shown('actual-error')).toContain('많습니다');
  await type('actual-quantity-1', '1'); await press('actual-save'); expect(shown('received-actual-bread')).toBe('단팥빵 2개, 크림빵 1개');
  await type('received-quantity-bread', '2'); await press('received-confirm'); expect(shown('received-error')).toContain('많습니다'); expect(client.saveReceivedItems).not.toHaveBeenCalled();
  await type('received-quantity-bread', '3'); await press('received-confirm'); expect(client.saveReceivedItems.mock.calls[0][3][0].actual.map(row => row.name)).toEqual(['단팥빵', '크림빵']);
});

test('a similar food fills an empty name and gives an estimate only with a weight', async () => {
  await press('meal-person-p1'); await press('received-detail-bread'); await press('actual-search-0'); await type('public-food-query', '김치'); await press('public-food-search');
  await press(`public-food-${publicFoods[0].source_key}:${publicFoods[0].record_key}`);
  expect(byId('actual-name-0').props.value).toBe(publicFoods[0].name); expect(byId('actual-weight-0').props.value).toBe('500'); expect(shown('actual-energy-0')).toContain('추정 열량');
  await type('actual-weight-0', ''); expect(byId('actual-energy-0')).toBeUndefined(); await press('actual-save'); expect(byId('received-actual-bread')).toBeDefined();
});

test('leaving the detail empty keeps the product as it was', async () => {
  await press('meal-person-p1'); await press('received-detail-bread'); await press('actual-save'); expect(byId('received-actual-bread')).toBeUndefined(); expect(shown('received-detail-bread')).toBe('실제 받은 물품 입력');
});

test('unsaved changes are asked about, an untouched draft is not, and a record can be deleted', async () => {
  await press('meal-person-p1'); await press('back-button'); expect(byId('meal-screen')).toBeDefined();
  await press('meal-person-p1'); await press('received-remove-bread'); await press('back-button'); expect(byId('received-leave-dialog')).toBeDefined(); await press('received-leave-save');
  expect(client.saveReceivedItems).toHaveBeenCalledTimes(1);
  await press('meal-person-p1'); await press('received-delete'); expect(client.saveMealRequest).not.toHaveBeenCalled(); await press('received-delete-confirm');
  // Clearing what was checked keeps the person on the list.
  expect(client.saveMealRequest).toHaveBeenCalledWith(ids.past, 'p1', 2); expect(shown('meal-person-status-p1')).toBe('물품 확인 전');
});

test('load and save failures keep what was entered and can be retried', async () => {
  client.loadReceivedItems.mockRejectedValueOnce(new Error('받은 물품 확인 기능의 SQL이 아직 적용되지 않았습니다.')); await press('meal-refresh'); expect(shown('plan-stock-error')).toContain('SQL'); await press('plan-stock-retry');
  client.saveReceivedItems.mockRejectedValueOnce(new Error('인터넷 연결을 확인해 주세요.')); await press('meal-person-p1'); await press('received-remove-bread'); await press('received-confirm');
  expect(shown('received-error')).toContain('인터넷'); expect(shown('received-removed')).toContain('빵'); await press('received-confirm'); expect(byId('meal-screen')).toBeDefined();
});

test('after the received items are saved, staff see what will be sent to the AI before asking for meals', async () => {
  client.mealSuggestion = jest.fn(async (mode) => ({ outgoing: { age: 79, gender: '여', specialNotes: '혈당 관리', memo: '', consultations: [{ date: '2026-12-10', note: '밥을 잘 못 드심' }], items: [{ name: '즉석밥', unit: '개', quantity: '3', parts: [], perUnit: {} }] },
    ...(mode === 'suggest' ? { plan: { summary: '혈당을 고려했습니다.', leftovers: [], staffNotes: ['약 시간 확인 안내'], days: [{ day: '1일차', meals: [{ time: '아침', short: '즉석밥 김치', menu: '즉석밥과 김치', uses: ['즉석밥 1개'], extra: [], steps: ['데운다'] }] }], cautions: [{ title: '단 음식은 조금만', reason: '혈당 관리' }] } } : {}) }));
  await press('meal-person-p1'); await press('received-confirm'); await press('meal-person-p1'); await press('received-suggest');
  expect(client.mealSuggestion).toHaveBeenCalledWith('preview', ids.past, 'p1', expect.any(Object)); expect(shown('meal-outgoing')).toContain('79세'); expect(shown('meal-outgoing')).toContain('혈당 관리');
  expect(byId('meal-suggest-result')).toBeUndefined(); await press('meal-suggest');
  expect(client.mealSuggestion).toHaveBeenLastCalledWith('suggest', ids.past, 'p1', expect.any(Object)); expect(shown('meal-suggest-result')).toContain('즉석밥과 김치'); expect(shown('meal-suggest-result')).toContain('단 음식은 조금만'); expect(byId('meal-outgoing')).toBeUndefined(); expect(shown('meal-table')).toContain('즉석밥 김치'); expect(shown('meal-staff-notes')).toContain('약 시간'); expect(shown('meal-suggestion-screen')).toContain('이렇게 먹으면 좋아요');
  await press('meal-pdf'); expect(require('expo-print').printToFileAsync).toHaveBeenCalledWith({ html: expect.stringContaining('즉석밥과 김치') });
  expect(require('expo-sharing').shareAsync).toHaveBeenCalledWith('file:///meal.pdf', expect.objectContaining({ mimeType: 'application/pdf' }));
  await press('back-button'); await press('received-suggest'); client.mealSuggestion.mockRejectedValueOnce(new Error('식단 추천을 받지 못했습니다.')); await press('meal-suggest'); expect(shown('meal-suggest-error')).toContain('받지 못했습니다');
});
