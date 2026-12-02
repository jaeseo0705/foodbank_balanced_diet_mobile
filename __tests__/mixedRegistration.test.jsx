import { act, create } from 'react-test-renderer';
import { Alert } from 'react-native';
import { FmsCloudContext } from '../src/context/FmsCloudContext';
import { FmsNutritionScreen } from '../src/screens/FmsNutritionScreen';

jest.mock('../src/screens/NutritionRegistrationScreen', () => ({ NutritionRegistrationScreen: () => null }));

const ordinary = { id: 'p1', name: '포장 빵', workspaceUserId: 'u1', barcode: '880001', unit: '개', nutritionRevision: 7, nutritionPolicyRevision: 0, nutritionRegistrationMode: 'individual' };
const mixed = { id: 'p2', name: '혼합 떡', workspaceUserId: 'u1', unit: '개', nutritionPolicyRevision: 2, nutritionRegistrationMode: 'mixed' };
let renderer, client;
const byId = id => renderer.root.findAllByProps({ testID: id })[0];

beforeEach(async () => {
  client = { loadProducts: jest.fn().mockResolvedValue([ordinary, mixed]), setNutritionRegistrationMode: jest.fn().mockResolvedValue(1) };
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => { renderer = create(<FmsCloudContext.Provider value={client}><FmsNutritionScreen onBack={() => {}} /></FmsCloudContext.Provider>); });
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
  await act(async () => { byId('fms-product-mode-p1').props.onPress(); });
  expect(client.setNutritionRegistrationMode).not.toHaveBeenCalled();
  const buttons = Alert.alert.mock.calls.at(-1)[2];
  await act(async () => { buttons.find(button => button.text === '제외').onPress(); });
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
  await act(async () => { byId('fms-product-mode-p1').props.onPress(); });
  await act(async () => { Alert.alert.mock.calls.at(-1)[2].find(button => button.text === '제외').onPress(); });
  expect(byId('fms-product-p1')).toBeDefined();
  expect(byId('fms-policy-error').props.children).toBe('새로고침한 뒤 다시 확인해 주세요.');
});

test('canceling confirmation performs no write', async () => {
  await act(async () => { byId('fms-product-mode-p1').props.onPress(); });
  await act(async () => { Alert.alert.mock.calls.at(-1)[2].find(button => button.text === '취소').onPress(); });
  expect(client.setNutritionRegistrationMode).not.toHaveBeenCalled();
  expect(byId('fms-product-p1')).toBeDefined();
});
