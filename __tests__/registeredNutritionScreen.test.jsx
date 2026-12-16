import { act, create } from 'react-test-renderer';
import { FmsCloudContext } from '../src/context/FmsCloudContext';
import { FmsNutritionScreen } from '../src/screens/FmsNutritionScreen';
import { normalizeNutrition, prepareNutritionRegistration } from '../src/lib/nutritionNormalization';

jest.mock('expo-image-picker', () => ({ getPendingResultAsync: jest.fn().mockResolvedValue(null) }));

const nutrient = { code: 'A001', name: '열량', unit: 'kcal', value: '200', state: 'exact', needsReview: false, reviewReasons: [], alternatives: [], notices: [] };
const source = { package: { quantity: '300', unit: 'g' }, basis: { type: 'per_quantity', quantity: '100', unit: 'g', needsReview: false, needsUnitWeight: false }, required: [nutrient], additional: [] };
const saved = origin => ({ ...prepareNutritionRegistration(source, origin), origin, fmsUnit: '개', savedAt: '2026-12-15T16:00:00Z',
  ...(origin === 'reference' ? { provenance: { name: '유사 식품', publisher: '식품의약품안전처', title: '가공식품 DB', version: '2026-10-29', sourceKey: 'mfds_processed', recordKey: 'r1', basis: '100g', headers: {}, rawValues: {} } } : {}) });
// Earlier versions stored a public DB reference as totals converted to one FMS unit.
const converted = () => ({ ...saved('reference'), ...normalizeNutrition(source), valueBasis: 'fms_unit', packageStatus: undefined });
let renderer, client, products;
const byId = id => renderer.root.findAllByProps({ testID: id })[0];
const click = async id => { await act(async () => { await byId(id).props.onPress(); }); };

beforeEach(async () => {
  products = [
    { id: 'p1', workspaceUserId: 'u1', name: '등록 식품', barcode: '880001', unit: '개', nutritionRevision: 4, nutrition: saved('photo') },
    { id: 'p2', workspaceUserId: 'u1', name: '미등록 식품', unit: '개', nutritionRevision: 9 },
    { id: 'p3', workspaceUserId: 'u1', name: '참고 식품', barcode: '880003', unit: '개', nutritionRevision: 7, nutrition: saved('reference') },
  ];
  client = {
    loadProducts: jest.fn(async () => products),
    saveNutrition: jest.fn(async (food, payload, revision) => {
      products = products.map(p => p.id === food.id ? { ...p, nutrition: { ...payload, savedAt: '2026-12-16T01:00:00Z' }, nutritionRevision: revision + 1 } : p);
      return revision + 1;
    }),
    setNutritionRegistrationMode: jest.fn(),
  };
  await act(async () => { renderer = create(<FmsCloudContext.Provider value={client}><FmsNutritionScreen onBack={() => {}} /></FmsCloudContext.Provider>); });
  await click('nutrition-section-browse');
});
afterEach(async () => { await act(async () => { renderer.unmount(); }); });

test('lookup lists only saved records and can search by name or barcode without writing', async () => {
  expect(byId('registered-product-p1')).toBeDefined();
  expect(byId('registered-product-p2')).toBeUndefined();
  expect(byId('registered-product-p3')).toBeDefined();
  await act(async () => { byId('fms-product-search').props.onChangeText('880003'); });
  expect(byId('registered-product-p1')).toBeUndefined();
  expect(byId('registered-product-p3')).toBeDefined();
  await act(async () => { byId('fms-product-search').props.onChangeText('등록 식품'); });
  await click('registered-product-p1');
  expect(byId('registered-nutrition-basis').props.children).toBe('100 g당');
  expect(byId('registered-value-A001').props.children).toBe('200 kcal');
  expect(byId('registered-nutrition-kind-label').props.children).toBe('등록 구분');
  expect(byId('registered-nutrition-kind').props.children).toBe('일반 등록');
  expect(byId('registered-nutrition-date-label').props.children).toBe('최근 저장');
  expect(byId('registered-nutrition-date').props.children).toBe('2026.12.16');
  expect(byId('register-nutrition')).toBeUndefined();
  await click('back-button');
  expect(byId('fms-product-search').props.value).toBe('등록 식품');
  expect(client.saveNutrition).not.toHaveBeenCalled();
});

test('saved label editing preserves its basis and values, then reloads the new saved record', async () => {
  await click('registered-product-p1');
  await click('registered-nutrition-edit');
  expect(byId('nutrition-value-A001').props.value).toBe('200');
  await act(async () => { byId('nutrition-value-A001').props.onChangeText('210'); });
  await click('register-nutrition');
  const [food, payload, revision] = client.saveNutrition.mock.calls[0];
  expect(food.id).toBe('p1');
  expect(revision).toBe(4);
  expect(payload.origin).toBe('photo');
  expect(payload.basis.type).toBe('per_quantity');
  expect(payload.required[0].value).toBe('210');
  await click('nutrition-register-close');
  expect(byId('registered-nutrition-detail')).toBeUndefined();
  expect(client.loadProducts).toHaveBeenCalledTimes(2);
  await click('registered-product-p1');
  expect(byId('registered-value-A001').props.children).toBe('210 kcal');
});

test('the product list opens saved values for editing, and a new registration starts only from that editor', async () => {
  await click('nutrition-section-register');
  expect(byId('fms-product-register-p1').props.accessibilityLabel).toBe('등록 식품 수정');
  expect(byId('fms-product-register-p2').props.accessibilityLabel).toBe('미등록 식품 등록');
  await click('fms-product-p1');
  expect(byId('registered-nutrition-editor')).toBeDefined();
  expect(byId('nutrition-value-A001').props.value).toBe('200');
  await click('back-button');
  expect(byId('fms-product-picker')).toBeDefined();
  await click('fms-product-register-p1');
  await click('registered-nutrition-restart');
  expect(byId('registered-nutrition-editor')).toBeUndefined();
  expect(byId('nutrition-registration-screen')).toBeDefined();
  expect(client.saveNutrition).not.toHaveBeenCalled();
});

test('a public DB reference keeps its 100g values while only the total content is edited', async () => {
  await click('registered-product-p3');
  expect(byId('registered-value-A001').props.children).toBe('200 kcal');
  expect([byId('registered-nutrition-package').props.children].flat().join('')).toBe('총 내용량 300 g');
  await click('registered-nutrition-edit');
  expect(byId('reference-question')).toBeUndefined();
  await click('reference-package-change');
  expect(byId('package-option-estimated')).toBeUndefined();
  await click('package-option-unknown');
  await click('register-nutrition');
  expect(byId('nutrition-registration-title').props.children).toBe('수정 완료');
  const [, payload] = client.saveNutrition.mock.calls[0];
  expect(payload.packageStatus).toBe('unknown');
  expect(payload.required[0].value).toBe('200');
  await click('nutrition-register-close');
  await click('registered-product-p3');
  expect([byId('registered-nutrition-package').props.children].flat().join('')).toBe('총 내용량 미확인');
});

test('editing a converted record returns to the retained source values and keeps the attribution', async () => {
  products = products.map(p => p.id === 'p3' ? { ...p, nutrition: converted() } : p);
  await click('fms-products-refresh');
  await click('registered-product-p3');
  expect(byId('registered-value-A001').props.children).toBe('600 kcal');
  expect(byId('registered-nutrition-kind').props.children).toContain('공공 DB 참고');
  expect(byId('registered-nutrition-attribution')).toBeDefined();
  await click('registered-nutrition-edit');
  expect(byId('nutrition-value-A001').props.value).toBe('200');
  await act(async () => { byId('manual-package-quantity').props.onChangeText('600'); });
  expect(byId('nutrition-value-A001').props.value).toBe('200');
  await click('register-nutrition');
  const [, payload, revision] = client.saveNutrition.mock.calls[0];
  expect(revision).toBe(7);
  expect(payload.source.required[0].value).toBe('200');
  expect(payload.required[0].value).toBe('200');
  expect(payload.valueBasis).toBe('label');
  expect(payload.package.quantity).toBe('600');
  expect(payload.provenance.publisher).toBe('식품의약품안전처');
});

test('canceling an edit leaves saved data intact and failed saves keep the editor open', async () => {
  await click('registered-product-p1');
  await click('registered-nutrition-edit');
  await act(async () => { byId('nutrition-value-A001').props.onChangeText('210'); });
  await click('back-button');
  expect(byId('registered-value-A001').props.children).toBe('200 kcal');
  expect(client.saveNutrition).not.toHaveBeenCalled();
  await click('registered-nutrition-edit');
  await act(async () => { byId('nutrition-value-A001').props.onChangeText('220'); });
  client.saveNutrition.mockRejectedValueOnce(new Error('새로고침한 뒤 확인해 주세요.'));
  await click('register-nutrition');
  await click('nutrition-register-close');
  expect(byId('registered-nutrition-editor')).toBeDefined();
  expect(byId('nutrition-value-A001').props.value).toBe('220');
  expect(client.loadProducts).toHaveBeenCalledTimes(1);
});

test('preserved excluded records remain viewable, but cannot be edited until restored', async () => {
  products = products.map(p => p.id === 'p1' ? { ...p, nutritionRegistrationMode: 'mixed' } : p);
  await click('fms-products-refresh');
  await click('registered-product-p1');
  expect(byId('registered-value-A001').props.children).toBe('200 kcal');
  expect(byId('registered-nutrition-excluded')).toBeDefined();
  expect(byId('registered-nutrition-edit')).toBeUndefined();
});

test('changed FMS units and malformed saved records do not open an unsafe editor', async () => {
  products = products.map(p => p.id === 'p1' ? { ...p, unit: '봉' } : p);
  await click('fms-products-refresh');
  await click('registered-product-p1');
  expect(byId('registered-nutrition-unit-changed')).toBeDefined();
  expect(byId('registered-nutrition-edit')).toBeUndefined();
  await click('back-button');
  products = products.map(p => p.id === 'p1' ? { ...p, nutrition: {} } : p);
  await click('fms-products-refresh');
  await click('registered-product-p1');
  expect(byId('registered-nutrition-invalid')).toBeDefined();
  expect(byId('registered-nutrition-edit')).toBeUndefined();
  expect(client.saveNutrition).not.toHaveBeenCalled();
});
