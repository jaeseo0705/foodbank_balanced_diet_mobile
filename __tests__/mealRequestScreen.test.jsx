import { act, create } from 'react-test-renderer';
import { FmsCloudContext } from '../src/context/FmsCloudContext';
import { MealRequestScreen } from '../src/screens/MealRequestScreen';
import publicFoods from './fixtures/publicFoods.json';

const context = () => ({
  provisionId: 'given-1', contextToken: 'token-1', date: '2026-12-02', recipientName: '시험 이용자',
  items: [
    { lineKey: '0', productId: 'bread', name: '빵', quantity: '3', unit: '개', mixed: true },
    { lineKey: '1', productId: 'milk', name: '우유', quantity: '1', unit: '팩', mixed: false },
  ], request: null,
});
let client, renderer;
const byId = id => renderer.root.findAllByProps({ testID: id })[0];
async function open() {
  await act(async () => { byId('meal-context-given-1').props.onPress(); });
}
function portionId() { return renderer.root.findAll(node => node.props.testID?.startsWith('meal-portion-'))[0].props.testID.slice('meal-portion-'.length); }
beforeEach(async () => {
  client = {
    loadMealContexts: jest.fn().mockResolvedValue([context()]),
    saveMealRequest: jest.fn().mockResolvedValue({ revision: 1, updatedAt: '2026-12-02T12:00:00Z' }),
    searchFoods: jest.fn().mockResolvedValue([publicFoods[0]]), saveNutrition: jest.fn(),
  };
  await act(async () => { renderer = create(<FmsCloudContext.Provider value={client}><MealRequestScreen onBack={jest.fn()} /></FmsCloudContext.Provider>); });
});
afterEach(async () => { await act(async () => { renderer.unmount(); }); });

test('a request can be saved without identifying all mixed food quantities', async () => {
  await open();
  expect(byId('meal-line-1')).toBeDefined();
  await act(async () => { await byId('meal-request-save').props.onPress(); });
  expect(client.saveMealRequest).toHaveBeenCalledWith(expect.objectContaining({ provisionId: 'given-1' }), { schemaVersion: 1, portions: [] }, 0);
  expect(byId('meal-request-saved')).toBeDefined();
  expect(client.saveNutrition).not.toHaveBeenCalled();
});

test('one unnamed bread out of three is valid, while using more than three is blocked', async () => {
  await open();
  await act(async () => { byId('meal-add-0').props.onPress(); });
  const id = portionId();
  expect(byId(`meal-name-${id}`).props.value).toBe('');
  expect(byId(`meal-unknown-${id}`)).toBeDefined();
  expect(byId('meal-line-summary-0').props.children).toContain('나머지 2 개');
  await act(async () => { await byId('meal-request-save').props.onPress(); });
  expect(client.saveMealRequest.mock.calls[0][1].portions[0]).toEqual(expect.objectContaining({ quantity: '1', name: '', kind: 'unknown', weightG: '', reference: null }));
  await act(async () => { byId(`meal-quantity-${id}`).props.onChangeText('4'); });
  await act(async () => { await byId('meal-request-save').props.onPress(); });
  expect(byId('meal-request-error')).toBeDefined();
  expect(client.saveMealRequest).toHaveBeenCalledTimes(1);
});

test('public DB selection returns to the request without opening product nutrition registration', async () => {
  await open();
  await act(async () => { byId('meal-add-0').props.onPress(); });
  const id = portionId();
  await act(async () => { byId(`meal-reference-${id}`).props.onPress(); });
  expect(byId('food-search-manual')).toBeUndefined();
  await act(async () => { byId('public-food-query').props.onChangeText('빵'); });
  await act(async () => { await byId('public-food-search').props.onPress(); });
  const food = publicFoods[0];
  await act(async () => { byId(`public-food-${food.source_key}:${food.record_key}`).props.onPress(); });
  expect(byId('meal-request-detail')).toBeDefined();
  expect(byId('food-search-detail')).toBeUndefined();
  expect(byId(`meal-weight-${id}`).props.value).toBe('');
  expect(byId(`meal-unknown-${id}`)).toBeDefined();
  expect(client.saveNutrition).not.toHaveBeenCalled();
});

test('changed provision settings show a request-specific recheck notice', async () => {
  const changed = context();
  changed.request = { revision: 2, details: { schemaVersion: 1, portions: [] }, updatedAt: '2026-12-01', contextChanged: true };
  client.loadMealContexts.mockResolvedValue([changed]);
  await act(async () => { await byId('meal-context-refresh').props.onPress(); });
  await open();
  expect(byId('meal-context-changed')).toBeDefined();
});
