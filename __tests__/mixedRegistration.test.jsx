import { act, create } from 'react-test-renderer';
import { FmsCloudContext } from '../src/context/FmsCloudContext';
import { FmsNutritionScreen } from '../src/screens/FmsNutritionScreen';

jest.mock('../src/screens/NutritionRegistrationScreen', () => ({ NutritionRegistrationScreen: () => null }));

const ordinary = { id: 'p1', name: '포장 빵', workspaceUserId: 'u1', barcode: '880001', unit: '개', nutrition: { saved: true }, nutritionRevision: 7, nutritionPolicyRevision: 0, nutritionRegistrationMode: 'individual' };
const unregistered = { id: 'p3', name: '미등록 빵', workspaceUserId: 'u1', unit: '개' };
const mixed = { id: 'p2', name: '혼합 떡', workspaceUserId: 'u1', unit: '개', nutritionPolicyRevision: 2, nutritionRegistrationMode: 'mixed' };
let renderer, client;
const byId = id => renderer.root.findAllByProps({ testID: id })[0];
// The native component mock answers measureInWindow with nothing; give the menu button a place on screen.
const placeButtons = () => renderer.root.findAll(node => !!node.instance?.measureInWindow).forEach(node => { node.instance.measureInWindow = callback => callback(280, 340, 44, 44); });
const press = async id => act(async () => { placeButtons(); await byId(id).props.onPress(); });
const openExclusion = async () => {
  await press('fms-product-menu-p1');
  await press('fms-product-mode-p1');
};

beforeEach(async () => {
  client = {
    loadProducts: jest.fn().mockResolvedValue([ordinary, mixed, unregistered]),
    setNutritionRegistrationMode: jest.fn().mockResolvedValue(1),
    deleteNutrition: jest.fn().mockResolvedValue(8),
  };
  await act(async () => {
    renderer = create(<FmsCloudContext.Provider value={client}><FmsNutritionScreen onBack={() => {}} /></FmsCloudContext.Provider>);
  });
});

afterEach(async () => { await act(async () => { renderer.unmount(); }); jest.restoreAllMocks(); });

test('default list excludes only explicitly mixed products and excluded list permits restoration', async () => {
  expect(byId('fms-product-p1')).toBeDefined();
  expect(byId('fms-product-p2')).toBeUndefined();
  await act(async () => { byId('fms-products-mixed').props.onPress(); });
  expect(byId('fms-product-excluded-p2')).toBeDefined();
  expect(byId('fms-product-p2')).toBeUndefined();
  await act(async () => { await byId('fms-product-mode-p2').props.onPress(); });
  expect(client.setNutritionRegistrationMode).toHaveBeenCalledWith(mixed, 'individual');
  expect(byId('fms-product-excluded-p2')).toBeUndefined();
  await act(async () => { byId('fms-products-individual').props.onPress(); });
  expect(byId('fms-product-p2')).toBeDefined();
});

test('exclusion requires confirmation and leaves nutrition revision intact', async () => {
  await openExclusion();
  expect(client.setNutritionRegistrationMode).not.toHaveBeenCalled();
  await press('fms-product-action-confirm');
  expect(client.setNutritionRegistrationMode).toHaveBeenCalledWith(ordinary, 'mixed');
  expect(byId('fms-product-p1')).toBeUndefined();
  await act(async () => { byId('fms-products-mixed').props.onPress(); });
  expect(byId('fms-product-excluded-p1')).toBeDefined();
  client.setNutritionRegistrationMode.mockResolvedValueOnce(2);
  await act(async () => { byId('fms-product-mode-p1').props.onPress(); });
  expect(client.setNutritionRegistrationMode.mock.calls.at(-1)[0]).toMatchObject({ nutritionRevision: 7, nutritionPolicyRevision: 1 });
});

test('failed exclusion keeps the product available and shows the server error', async () => {
  client.setNutritionRegistrationMode.mockRejectedValueOnce(new Error('새로고침한 뒤 다시 확인해 주세요.'));
  await openExclusion();
  await press('fms-product-action-confirm');
  expect(byId('fms-product-p1')).toBeDefined();
  expect(byId('fms-policy-error').props.children).toBe('새로고침한 뒤 다시 확인해 주세요.');
});

test('canceling confirmation performs no write', async () => {
  await openExclusion();
  await press('fms-product-action-cancel');
  expect(client.setNutritionRegistrationMode).not.toHaveBeenCalled();
  expect(byId('fms-product-p1')).toBeDefined();
});

test('unregistered products come first and only registered products offer deletion', async () => {
  const actions = renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID?.startsWith('fms-product-register-'));
  expect(actions.map(node => node.props.accessibilityLabel)).toEqual(['미등록 빵 등록', '포장 빵 재등록']);
  expect(byId('fms-product-mode-p1')).toBeUndefined();
  await press('fms-product-menu-p3');
  expect(byId('fms-product-mode-p3')).toBeDefined();
  expect(byId('fms-product-delete-p3')).toBeUndefined();
});

test('deletion requires confirmation and returns the same product to registration', async () => {
  await press('fms-product-menu-p1');
  await press('fms-product-delete-p1');
  await press('fms-product-action-cancel');
  expect(client.deleteNutrition).not.toHaveBeenCalled();
  await press('fms-product-menu-p1');
  await press('fms-product-delete-p1');
  await press('fms-product-action-confirm');
  expect(client.deleteNutrition).toHaveBeenCalledWith(ordinary, 7);
  expect(byId('fms-product-register-p1').props.accessibilityLabel).toBe('포장 빵 등록');
  await press('nutrition-section-browse');
  expect(byId('registered-product-p1')).toBeUndefined();
});

test('failed deletion keeps the saved nutrition available', async () => {
  client.deleteNutrition.mockRejectedValueOnce(new Error('영양정보가 변경됐습니다.'));
  await press('fms-product-menu-p1');
  await press('fms-product-delete-p1');
  await press('fms-product-action-confirm');
  expect(byId('fms-policy-error').props.children).toBe('영양정보가 변경됐습니다.');
  expect(byId('fms-product-register-p1').props.accessibilityLabel).toBe('포장 빵 재등록');
});

test('registered and unregistered products are separated by headings and a status on each card', async () => {
  const text = id => [byId(id)].flatMap(node => node.findAll(child => typeof child.type === 'string' && child.children.every(c => typeof c === 'string'))).map(node => node.children.join('')).filter(Boolean);
  expect(text('fms-group-unregistered')).toEqual(['미등록', '1']);
  expect(text('fms-group-registered')).toEqual(['등록 완료', '1']);
  expect(byId('fms-product-status-p3').props.children).toBe('미등록');
  expect(byId('fms-product-status-p1').props.children).toContain('등록됨');
  expect(byId('fms-product-p3').props.accessibilityLabel).toBe('미등록 빵 선택, 미등록');
  await press('fms-products-mixed');
  expect(byId('fms-group-unregistered')).toBeUndefined();
});
