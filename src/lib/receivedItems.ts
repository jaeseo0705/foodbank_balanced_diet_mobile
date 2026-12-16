import type { DistributionPlan } from './distributionPlan';
import type { DistributionProduct } from './distribution.types';
import { normalizeNutrition, parseNutritionBasis, type NormalizedNutrition } from './nutritionNormalization';
import { publicFoodDetails, publicFoodNutrition, readPublicFoods, type PublicFood } from './publicFood';

// What one person actually received, checked by staff before a meal is suggested.
// It starts from a saved plan and changes neither that plan nor FMS stock.
export type ActualItem = { id: string; name: string; quantity: string; weightG: string; reference: PublicFood | null };
export type ReceivedItem = { productId: string; name: string; unit: string; quantity: string; actual: ActualItem[] };
export type Recipient = { id: string; name: string; note: string };
export type ReceivedRecord = { recipientId: string; revision: number; items: ReceivedItem[]; updatedAt: string };
export type ReceivedItemsReply = { recipients: Recipient[]; received: ReceivedRecord[] };
export const MAX_ACTUAL = 20;
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const numberText = /^\d{1,12}(?:\.\d{1,6})?$/;
const scale = 1000000n;
function amount(value: string): bigint | undefined {
  const text = value.trim();
  if (!numberText.test(text)) return undefined;
  const [whole, fraction = ''] = text.split('.'), result = BigInt(whole) * scale + BigInt(fraction.padEnd(6, '0'));
  return result > 0n ? result : undefined;
}
function format(value: bigint): string {
  const fraction = (value % scale).toString().padStart(6, '0').replace(/0+$/, '');
  return `${value / scale}${fraction ? `.${fraction}` : ''}`;
}
export const itemsFromPlan = (plan: DistributionPlan): ReceivedItem[] => plan.items.map(({ productId, name, unit, quantity }) => ({ productId, name, unit, quantity, actual: [] }));
export const leftOut = (plan: DistributionPlan, items: ReceivedItem[]): ReceivedItem[] => itemsFromPlan(plan).filter(row => !items.some(item => item.productId === row.productId));
// A product such as 빵 says little about the food. 즉석밥 with its own nutrition needs no question.
export const needsActual = (product: DistributionProduct | undefined): boolean => !!product && (product.mixed || !object(product.nutrition));

// How much of the product has not been named. Undefined when more is named than was received.
export function unnamedQuantity(quantity: string, actual: ActualItem[]): string | undefined {
  const total = amount(quantity);
  if (total === undefined) return undefined;
  const rest = actual.reduce((sum, item) => sum - (amount(item.quantity) ?? 0n), total);
  return rest < 0n ? undefined : format(rest);
}
export function validateActual(item: Pick<ReceivedItem, 'name' | 'unit' | 'quantity'>, actual: ActualItem[]): void {
  if (actual.length > MAX_ACTUAL) throw Error(`실제 받은 물품은 ${MAX_ACTUAL}개까지 입력할 수 있습니다.`);
  for (const part of actual) {
    if (!part.name.trim()) throw Error('물품명을 입력해 주세요.');
    if (part.name.trim().length > 100) throw Error('물품명을 100자 이내로 입력해 주세요.');
    if (amount(part.quantity) === undefined) throw Error(`${part.name.trim()}의 수량을 확인해 주세요.`);
    if (part.weightG.trim() && amount(part.weightG) === undefined) throw Error(`${part.name.trim()}의 중량을 확인해 주세요.`);
  }
  if (unnamedQuantity(item.quantity, actual) === undefined) throw Error(`실제 받은 물품의 수량이 ${item.name} ${item.quantity.trim()}${item.unit}보다 많습니다.`);
}
export function validateReceived(items: ReceivedItem[]): void {
  if (!items.length) throw Error('받은 물품을 추가해 주세요.');
  if (items.length > 50) throw Error('받은 물품은 50개까지 저장할 수 있습니다.');
  if (new Set(items.map(item => item.productId)).size !== items.length) throw Error('같은 물품이 두 번 들어 있습니다.');
  for (const item of items) {
    if (amount(item.quantity) === undefined) throw Error(`${item.name}의 수량을 확인해 주세요.`);
    validateActual(item, item.actual);
  }
}
export const trimReceived = (items: ReceivedItem[]): ReceivedItem[] => items.map(item => ({ productId: item.productId, name: item.name, unit: item.unit, quantity: item.quantity.trim(),
  actual: item.actual.map(part => ({ id: part.id, name: part.name.trim(), quantity: part.quantity.trim(), weightG: part.weightG.trim(), reference: part.reference })) }));
export function actualSummary(item: ReceivedItem): string {
  const rest = unnamedQuantity(item.quantity, item.actual);
  return [...item.actual.map(part => `${part.name.trim()} ${part.quantity.trim()}${item.unit}`), ...(item.actual.length && rest && rest !== '0' ? [`나머지 ${rest}${item.unit}`] : [])].join(', ');
}

// The weight of one unit, when the FMS unit or the public table states it.
export function referenceWeight(unit: string, reference: PublicFood): string {
  const measured = { kg: '1000', g: '1' }[unit.trim().toLowerCase()];
  if (measured) return measured;
  const weight = publicFoodDetails({ sourceKey: reference.source_key, basis: reference.basis, headers: reference.headers, rawValues: reference.raw_values }).weight;
  return weight?.unit === 'g' ? weight.quantity : weight?.unit === 'kg' ? format((amount(weight.quantity) ?? 0n) * 1000n) : '';
}
// A similar public food and a weight give an estimate for the whole quantity; a name alone never does.
export function estimateActual(part: ActualItem): NormalizedNutrition | undefined {
  const weight = amount(part.weightG), quantity = amount(part.quantity);
  if (!part.reference || weight === undefined || quantity === undefined) return undefined;
  try {
    const reference = readPublicFoods([part.reference])[0], result = publicFoodNutrition(reference), total = weight * quantity / scale;
    if (total <= 0n) return undefined;
    return normalizeNutrition({ package: { quantity: format(total), unit: 'g' }, basis: parseNutritionBasis(reference.basis), required: result.required, additional: result.additional });
  } catch { return undefined; }
}

export function readReceivedItems(value: unknown): ReceivedItemsReply {
  const invalid = () => Error('받은 물품 자료의 형식을 확인하지 못했습니다. 다시 불러와 주세요.');
  if (!object(value) || !Array.isArray(value.recipients) || !Array.isArray(value.received)) throw invalid();
  const ids = new Set<string>(), seen = new Set<string>();
  for (const person of value.recipients) {
    if (!object(person) || ['id', 'name', 'note'].some(key => typeof person[key] !== 'string') || !person.id || ids.has(person.id)) throw invalid();
    ids.add(person.id);
  }
  for (const row of value.received) {
    if (!object(row) || typeof row.recipientId !== 'string' || seen.has(row.recipientId) || !Number.isSafeInteger(row.revision) || row.revision < 1 || typeof row.updatedAt !== 'string' || !Array.isArray(row.items)) throw invalid();
    seen.add(row.recipientId);
    for (const item of row.items) {
      if (!object(item) || ['productId', 'name', 'unit', 'quantity'].some(key => typeof item[key] !== 'string') || !Array.isArray(item.actual)) throw invalid();
      for (const part of item.actual) if (!object(part) || ['id', 'name', 'quantity', 'weightG'].some(key => typeof part[key] !== 'string') || part.reference === undefined) throw invalid();
      readPublicFoods(item.actual.flatMap((part: ActualItem) => part.reference ? [part.reference] : []));
    }
    // No items: the person asked for a meal, but what they received is not checked yet.
    if (row.items.length) try { validateReceived(row.items); } catch { throw invalid(); }
  }
  return value as ReceivedItemsReply;
}
