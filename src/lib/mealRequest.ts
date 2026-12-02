import { normalizeNutrition, parseNutritionBasis, type NormalizedNutrition } from './nutritionNormalization';
import { publicFoodNutrition, readPublicFoods, type PublicFood } from './publicFood';

export type MixedKind = '' | 'plain' | 'filled' | 'pastry' | 'rice_cake' | 'unknown';
export type MixedPortion = {
  id: string; lineKey: string; quantity: string; name: string; kind: MixedKind;
  // Weight of this entire portion, not weight of one piece. Unknown stays empty.
  weightG: string; reference: PublicFood | null;
};
export type MealRequestDetails = { schemaVersion: 1; portions: MixedPortion[] };
export type MealLine = { lineKey: string; productId: string; name: string; unit: string; quantity: string; mixed: boolean };
export type MealContext = { provisionId: string; date: string; recipientName: string; contextToken: string; items: MealLine[]; workspaceUserId?: string;
  request: null | { revision: number; details: MealRequestDetails; updatedAt: string; contextChanged?: boolean };
};
const kinds = ['', 'plain', 'filled', 'pastry', 'rice_cake', 'unknown'];
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const quantityPattern = /^\d{1,12}(?:\.\d{1,6})?$/;
const scale = 1000000n;
function amount(value: unknown): bigint {
  if (typeof value !== 'string' || !quantityPattern.test(value)) throw Error('수량은 소수점 아래 6자리 이내의 양수로 입력해 주세요.');
  const [whole, fraction = ''] = value.split('.');
  const result = BigInt(whole) * scale + BigInt(fraction.padEnd(6, '0'));
  if (result <= 0n) throw Error('수량은 0보다 커야 합니다.');
  return result;
}
function format(value: bigint): string {
  const fraction = (value % scale).toString().padStart(6, '0').replace(/0+$/, '');
  return `${value / scale}${fraction ? `.${fraction}` : ''}`;
}

// An empty or partially identified list is valid. Only the upper stock bound matters.
export function validateMealRequest(context: MealContext, details: MealRequestDetails): void {
  if (!object(details) || details.schemaVersion !== 1 || !Array.isArray(details.portions) || details.portions.length > 100)
    throw Error('식단 물품은 100개 항목 이내로 입력해 주세요.');
  if (JSON.stringify(details).length > 262144) throw Error('식단 물품 정보가 너무 큽니다. 항목 수를 줄여 주세요.');
  const seen = new Set<string>(), totals = new Map<string, bigint>();
  for (const part of details.portions) {
    if (!object(part) || !text(part.id, 80) || !part.id || seen.has(part.id) || !text(part.lineKey, 20) ||
        !text(part.name, 100) || !text(part.kind, 20) || !kinds.includes(part.kind) || !text(part.weightG, 30))
      throw Error('식단 물품의 입력 형식을 확인해 주세요.');
    seen.add(part.id);
    const line = context.items.find(item => item.lineKey === part.lineKey);
    if (!line?.mixed) throw Error('배분 내역의 혼합 물품을 다시 확인해 주세요.');
    const sum = (totals.get(part.lineKey) ?? 0n) + amount(part.quantity);
    if (sum > amount(line.quantity)) throw Error(`${line.name}의 실제 배분 수량을 초과할 수 없습니다.`);
    totals.set(part.lineKey, sum);
    if (part.weightG !== '') amount(part.weightG);
    if (part.reference !== null) readPublicFoods([part.reference]);
  }
}

// 'identified' means separately listed quantity, even when its bread type is unknown.
export function summarizeMixedLine(line: MealLine, portions: MixedPortion[]): { identified: string; unidentified: string } {
  const total = amount(line.quantity);
  let listed = 0n;
  for (const part of portions.filter(p => p.lineKey === line.lineKey)) listed += amount(part.quantity);
  if (listed > total) throw Error(`${line.name}의 실제 배분 수량을 초과할 수 없습니다.`);
  return { identified: format(listed), unidentified: format(total - listed) };
}

// A name/category/photo alone never supplies an exact nutritional value.
// A selected public reference plus actual weight produces an explicitly estimated snapshot.
export function estimateMixedPortion(portion: MixedPortion): { status: 'estimated' | 'unknown'; nutrition?: NormalizedNutrition; reason?: string } {
  if (!portion.reference || !portion.weightG) return { status: 'unknown', reason: '유사 식품과 중량을 확인하지 않아 영양량은 미확인입니다.' };
  try {
    amount(portion.weightG);
    const reference = readPublicFoods([portion.reference])[0];
    const result = publicFoodNutrition(reference);
    const nutrition = normalizeNutrition({ package: { quantity: portion.weightG, unit: 'g' },
      basis: parseNutritionBasis(reference.basis), required: result.required, additional: result.additional });
    const known = [...nutrition.required, ...nutrition.additional].some(v => ['exact', 'explicit_zero', 'bounded'].includes(v.state) && v.value !== undefined);
    if (!known) return { status: 'unknown', reason: '선택한 자료에서 계산할 수 있는 영양정보를 확인하지 못했습니다.' };
    return { status: 'estimated', nutrition };
  } catch { return { status: 'unknown', reason: '자료의 기준량과 중량을 환산할 수 없어 영양량은 미확인입니다.' }; }
}

export function readMealContexts(value: unknown): MealContext[] {
  const invalid = () => Error('식단용 배분 내역의 형식을 확인하지 못했습니다. 다시 불러와 주세요.');
  if (!Array.isArray(value)) throw invalid();
  const provisionIds = new Set<string>();
  for (const row of value) {
    if (!object(row) || !text(row.provisionId, 200) || !row.provisionId || provisionIds.has(row.provisionId) ||
        !text(row.date, 30) || !text(row.recipientName, 200) || !text(row.contextToken, 100) || !row.contextToken || !Array.isArray(row.items)) throw invalid();
    provisionIds.add(row.provisionId);
    const keys = new Set<string>();
    for (const line of row.items) {
      if (!object(line) || !text(line.lineKey, 20) || !line.lineKey || keys.has(line.lineKey) || !text(line.productId, 200) ||
          !line.productId || !text(line.name, 200) || !text(line.unit, 20) || typeof line.mixed !== 'boolean') throw invalid();
      amount(line.quantity); keys.add(line.lineKey);
    }
    if (row.request !== null) {
      if (!object(row.request) || !Number.isSafeInteger(row.request.revision) || Number(row.request.revision) < 1 || !text(row.request.updatedAt, 100) ||
          (row.request.contextChanged !== undefined && typeof row.request.contextChanged !== 'boolean')) throw invalid();
      validateMealRequest(row as MealContext, row.request.details as MealRequestDetails);
    }
  }
  return value as MealContext[];
}
