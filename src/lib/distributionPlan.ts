import type { DistributionLot, DistributionProduct, DistributionStock } from './distribution.types';
import { planNutrients, productNutrients, type NutrientGap } from './distributionNutrition';

// One saved plan: what one person is meant to receive. It is not a provision and
// never changes FMS stock. The actual items are checked separately on the day.
export type PlanItem = { productId: string; name: string; unit: string; quantity: string; expiryDate: string; deadlineType: string };
export type DistributionPlan = { id: string; revision: number; date: string; items: PlanItem[]; updatedAt: string };
export const MAX_PLAN_ITEMS = 50;
export function validDistributionDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
const quantityText = /^\d{1,12}(?:\.\d{1,6})?$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const localToday = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
export function planDay(date: string, thisYear = new Date().getFullYear()): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${year === thisYear ? '' : `${year}년 `}${month}월 ${day}일`;
}
export const validPlanQuantity = (value: string) => quantityText.test(value.trim()) && Number(value) > 0;
// Only names a new row, so retrying a lost reply cannot create a second plan.
export function newPlanId(random: () => number = Math.random): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, mark => {
    const value = Math.floor(random() * 16);
    return (mark === 'x' ? value : (value & 3) | 8).toString(16);
  });
}
export function validatePlan(date: string, items: PlanItem[]): void {
  if (!validDistributionDate(date)) throw Error('배분일을 2026-12-18처럼 입력해 주세요.');
  if (!items.length) throw Error('꾸러미에 물품을 추가해 주세요.');
  if (items.length > MAX_PLAN_ITEMS) throw Error(`꾸러미에는 물품을 ${MAX_PLAN_ITEMS}개까지 담을 수 있습니다.`);
  if (new Set(items.map(item => item.productId)).size !== items.length) throw Error('같은 물품이 두 번 담겨 있습니다.');
  const wrong = items.find(item => !validPlanQuantity(item.quantity));
  if (wrong) throw Error(`${wrong.name}의 1인당 수량을 확인해 주세요.`);
}
export function readPlans(source: unknown): DistributionPlan[] {
  const invalid = () => Error('저장한 배분안의 형식을 확인해 주세요.');
  if (!Array.isArray(source)) throw invalid();
  const seen = new Set<string>();
  return source.map((row: any) => {
    if (!row || typeof row.id !== 'string' || !uuid.test(row.id) || seen.has(row.id) || !Number.isSafeInteger(row.revision) || row.revision < 1 ||
        typeof row.date !== 'string' || !validDistributionDate(row.date) || typeof row.updatedAt !== 'string' || !Array.isArray(row.items)) throw invalid();
    seen.add(row.id);
    const items = row.items.map((item: any): PlanItem => {
      if (!item || ['productId', 'name', 'unit', 'quantity', 'expiryDate', 'deadlineType'].some(key => typeof item[key] !== 'string') || !item.productId || !validPlanQuantity(item.quantity)) throw invalid();
      return { productId: item.productId, name: item.name, unit: item.unit, quantity: item.quantity, expiryDate: item.expiryDate, deadlineType: item.deadlineType };
    });
    return { id: row.id, revision: row.revision, date: row.date, items, updatedAt: row.updatedAt };
  }).sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
}

const expired = (lot: DistributionLot, day: string) => !!lot.expiryDate && lot.expiryDate < day;
// Soonest expiry first; undated stock follows the dated stock.
const byExpiry = (a: { expiryDate: string }, b: { expiryDate: string }) => (a.expiryDate || '9999-99-99').localeCompare(b.expiryDate || '9999-99-99');
function blocked(product: DistributionProduct): string {
  if (product.unsafe) return '위해상품';
  if (!product.enabled) return '사용 중지 물품';
  if (product.category.trim() === '생활용품') return '생활용품';
  return product.unit.trim() ? '' : '기준단위 미등록';
}
export type PlanCandidate = { product: DistributionProduct; quantity: number; locations: string[]; expiryDate: string; deadlineType: string; expired: boolean; reason: string };
// Products for "물품 추가". Stock is only a reference: it may be entered late, so a
// product without recorded stock can still be chosen. Expired stock cannot.
export function planCandidates(stock: DistributionStock, day: string): PlanCandidate[] {
  const lots = new Map<string, DistributionLot[]>();
  for (const lot of stock.lots) if (lot.quantity > 0) lots.set(lot.productId, [...(lots.get(lot.productId) ?? []), lot]);
  return stock.products.flatMap((product): PlanCandidate[] => {
    const all = lots.get(product.id) ?? [], usable = all.filter(lot => !expired(lot, day)).sort(byExpiry);
    const reason = blocked(product);
    if (reason && !all.length) return [];
    const late = all.length > 0 && !usable.length, shown = late ? [...all].sort(byExpiry) : usable;
    return [{ product, quantity: Math.round(shown.reduce((sum, lot) => sum + lot.quantity, 0) * 1000000) / 1000000,
      locations: [...new Set(shown.map(lot => lot.location))], expiryDate: shown[0]?.expiryDate ?? '', deadlineType: shown[0]?.deadlineType ?? '',
      expired: late, reason: late ? '기한 경과' : reason }];
  }).sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || Number(!a.quantity) - Number(!b.quantity) || byExpiry(a, b) || a.product.name.localeCompare(b.product.name, 'ko'));
}
// Rows for "우선 출고 물품": stock by place and expiry, then products without recorded
// stock, so that anything left out of a recommendation can still be put in.
export type PriorityRow = { id: string; product: DistributionProduct; location: string; quantity: number; expiryDate: string; deadlineType: string; reason: string };
export const productPriority = (productId: string) => `product:${productId}`;
export function priorityRows(stock: DistributionStock, day: string): PriorityRow[] {
  const products = new Map(stock.products.map(product => [product.id, product])), stocked = new Set<string>();
  const rows = stock.lots.flatMap((lot): PriorityRow[] => {
    const product = products.get(lot.productId);
    if (!product || lot.quantity <= 0) return [];
    stocked.add(product.id);
    return [{ id: lot.id, product, location: lot.location, quantity: lot.quantity, expiryDate: lot.expiryDate, deadlineType: lot.deadlineType, reason: expired(lot, day) ? '기한 경과' : blocked(product) }];
  });
  const none = stock.products.filter(product => !stocked.has(product.id) && !blocked(product))
    .map((product): PriorityRow => ({ id: productPriority(product.id), product, location: '', quantity: 0, expiryDate: '', deadlineType: '', reason: '' }));
  return [...rows, ...none].sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || Number(!a.quantity) - Number(!b.quantity) || byExpiry(a, b) || a.product.name.localeCompare(b.product.name, 'ko') || a.location.localeCompare(b.location));
}
export function expiryLabel(expiryDate: string, deadlineType: string): string {
  return expiryDate ? `${deadlineType === '유통기한' || deadlineType === '소비기한' ? deadlineType : '기한'} ${expiryDate}` : '기한 미등록';
}
// A coming plan follows the current stock; a past plan keeps what was saved.
export function refreshItem(item: PlanItem, candidates: PlanCandidate[], live: boolean): PlanItem & { expired: boolean } {
  const found = live ? candidates.find(candidate => candidate.product.id === item.productId) : undefined;
  return found && found.quantity > 0 ? { ...item, expiryDate: found.expiryDate, deadlineType: found.deadlineType, expired: found.expired } : { ...item, expired: false };
}

const gapText: Record<NutrientGap, string> = { mixed: '혼합 물품', missing: '영양정보 미등록', unit: 'FMS 단위가 바뀜', package: '총 내용량 모름', basis: '영양정보 기준량 확인 필요' };
export type PlanNutrition = {
  rows: { code: string; name: string; unit: string; value: number | null; excluded: number }[];
  excluded: { productId: string; name: string; reason: string }[]; estimated: boolean;
};
// Adds only confirmed values. Missing values are counted and explained, never added as zero.
export function planNutrition(stock: DistributionStock, items: PlanItem[]): PlanNutrition {
  const products = new Map(stock.products.map(product => [product.id, product]));
  const sums = new Map<string, number>(), counts = new Map<string, number>(), excluded: PlanNutrition['excluded'] = [];
  let estimated = false;
  for (const item of items) {
    const product = products.get(item.productId);
    const gone = (reason: string) => excluded.push({ productId: item.productId, name: item.name, reason });
    if (!product) { gone('FMS에서 찾을 수 없는 물품'); continue; }
    if (product.unit !== item.unit) { gone(gapText.unit); continue; }
    const nutrients = productNutrients(product);
    if (nutrients.gap) { gone(gapText[nutrients.gap]); continue; }
    if (!validPlanQuantity(item.quantity)) { gone('1인당 수량 확인 필요'); continue; }
    const missing = planNutrients.filter(nutrient => nutrients.values[nutrient.code] === undefined);
    if (missing.length === planNutrients.length) { gone(gapText.missing); continue; }
    if (missing.length) gone(`${missing.map(nutrient => nutrient.name).join(', ')} 값 없음`);
    if (nutrients.estimated) estimated = true;
    for (const [code, value] of Object.entries(nutrients.values)) {
      sums.set(code, (sums.get(code) ?? 0) + value * Number(item.quantity)); counts.set(code, (counts.get(code) ?? 0) + 1);
    }
  }
  return { estimated, excluded, rows: planNutrients.map(nutrient => ({ ...nutrient, value: sums.get(nutrient.code) ?? null, excluded: items.length - (counts.get(nutrient.code) ?? 0) })) };
}
export function nutrientAmount(value: number | null, unit: string): string {
  return value === null ? '미확인' : `${value.toLocaleString('ko-KR', { maximumFractionDigits: unit === 'g' ? 1 : 0 })} ${unit}`;
}
