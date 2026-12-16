import type { DistributionProduct, DistributionStock } from './distribution.types';
import { productNutrients } from './distributionNutrition';
import { isDayOff } from './holidays';
import { planCandidates, type DistributionPlan, type PlanCandidate, type PlanItem } from './distributionPlan';

// Recommends one common parcel from the food that is in stock on that day.
//  1. Priority products chosen by staff are always included.
//  2. Products close to expiry come next.
//  3. Remaining places go to the other products.
// Steps 2 and 3 spread the parcel over the FMS product categories as evenly as possible.
// Categories have no rank: when they are used equally often, the one that was left out of
// saved plans for the longest time comes first, so every category and product gets a turn.
export type ParcelOptions = { recipients: number; day: string; maxItems: number; nearDays: number; priority: string[]; energyKcal?: number; proteinG?: number };
// Product ID -> the latest earlier plan date it was part of, and in how many plans.
export type LastIncluded = Map<string, { date: string; times: number }>;
// Sorts by date, then by times: whatever was left out longest, then least often, comes first.
const turn = (used?: { date: string; times: number }) => used ? `${used.date}/${String(used.times).padStart(6, '0')}` : '';
export const MAX_PER_CATEGORY = 2;
// These two hold very different foods (rice, canned fish, noodles), so they are not limited.
const unlimited = ['가공식품', '기타'];
const categoryOf = (product: DistributionProduct) => product.category.trim() || '기타';
export function lastIncluded(plans: DistributionPlan[], day: string, currentId: string): LastIncluded {
  const result: LastIncluded = new Map();
  for (const plan of plans) if (plan.id !== currentId && plan.date <= day) for (const item of plan.items) {
    const before = result.get(item.productId);
    result.set(item.productId, { date: before && before.date > plan.date ? before.date : plan.date, times: (before?.times ?? 0) + 1 });
  }
  return result;
}
const unitName = (unit: string) => unit.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, '');
const large = ['kg', '킬로그램', 'l', '리터'], small = ['g', '그램', 'ml', '밀리리터'];

// Stock is assumed to go out over five distribution days a week, or over the days left before its date.
export const DISTRIBUTION_DAYS = 5;
// One product never gives a person more than this much energy: half of a 2,000 kcal day.
export const MAX_KCAL_PER_PERSON = 1000;
// Nor more than 2 kg (2 L for drinks) to carry home: one visit a week, but not a load. A bigger single unit still goes out as one.
export const MAX_GRAMS_PER_PERSON = 2000;
// Weight or volume of one FMS unit, from the total content saved with its nutrition. Unknown is undefined.
function unitGrams(product: DistributionProduct): number | undefined {
  const saved = product.nutrition as { package?: { quantity?: unknown; unit?: unknown } } | undefined;
  const amount = Number(saved?.package?.quantity), unit = typeof saved?.package?.unit === 'string' ? unitName(saved.package.unit) : '';
  const factor = ({ g: 1, kg: 1000, ml: 1, l: 1000 } as Record<string, number>)[unit];
  return productNutrients(product).gap || !factor || !(amount > 0) ? undefined : amount * factor;
}
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
// Nothing is handed out on Saturday, Sunday or a public holiday, so a date that ends on one of those
// really ends on the last working day before it (a Sunday after a Friday holiday ends on Thursday).
export function lastDistributionDay(date: string): string {
  if (!date || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) return date;
  let day = date;
  for (let i = 0; i < 14 && isDayOff(day); i++) day = shift(day, -1);
  return day;
}
// Working days (no weekend, no public holiday) from the plan day up to the last day it can still go out.
function daysToGo(day?: string, expiryDate?: string): number {
  if (!day || !expiryDate) return DISTRIBUTION_DAYS;
  const start = Date.parse(`${day}T00:00:00Z`), end = Date.parse(`${lastDistributionDay(expiryDate)}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return DISTRIBUTION_DAYS;
  let left = 0;
  for (let time = start; time <= end && left < DISTRIBUTION_DAYS; time += 86400000) if (!isDayOff(new Date(time).toISOString().slice(0, 10))) left++;
  return Math.max(1, left);
}
// Counted units: today's share (stock ÷ days) divided by today's people, but never more than
// MAX_KCAL_PER_PERSON or MAX_GRAMS_PER_PERSON of one product. Without registered energy the size is unknown, so one each.
// Bulk units are divided into amounts that can be weighed.
export function parcelQuantity(product: DistributionProduct, available: number, recipients: number, day?: string, expiryDate?: string): number {
  const unit = unitName(product.unit), share = available / recipients;
  if (large.includes(unit)) return share >= 1 || share <= 0 ? 1 : Math.max(0.1, Math.floor(share * 10 + 1e-9) / 10);
  if (small.includes(unit)) return share <= 0 ? 100 : Math.max(10, Math.floor(Math.min(1000, share) / 10 + 1e-9) * 10);
  const kcal = productNutrients(product).values.A001;
  if (!(kcal > 0)) return 1;
  const today = Math.floor(available / daysToGo(day, expiryDate) / recipients + 1e-9);
  const grams = unitGrams(product), byWeight = grams ? Math.floor(MAX_GRAMS_PER_PERSON / grams + 1e-9) : Infinity;
  return Math.max(1, Math.min(today, Math.floor(MAX_KCAL_PER_PERSON / kcal + 1e-9), byWeight));
}
const nearEnd = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const isUrgent = (row: PlanCandidate, end: string) => !row.reason && row.quantity > 0 && !!row.expiryDate && lastDistributionDay(row.expiryDate) <= end;
export function urgentCandidates(candidates: PlanCandidate[], day: string, nearDays: number): PlanCandidate[] {
  const end = nearEnd(day, nearDays);
  return candidates.filter(row => isUrgent(row, end));
}
export function parcelItem(row: PlanCandidate, recipients: number, day?: string, available = row.quantity): PlanItem {
  return { productId: row.product.id, name: row.product.name, unit: row.product.unit, quantity: String(parcelQuantity(row.product, available, recipients, day, row.expiryDate)), expiryDate: row.expiryDate, deadlineType: row.deadlineType };
}
export function readParcelOptions(input: { recipients: string; maxItems: string; nearDays: string; energy: string; protein: string; priority: string[] }, day: string): ParcelOptions {
  const whole = (text: string, low: number, high: number, message: string) => {
    if (!/^\d+$/.test(text.trim()) || Number(text) < low || Number(text) > high) throw Error(message);
    return Number(text);
  };
  const goal = (text: string, label: string) => {
    if (!text.trim()) return undefined;
    if (!/^\d+(?:\.\d+)?$/.test(text.trim()) || !(Number(text) > 0)) throw Error(`${label} 목표는 0보다 큰 수로 입력하거나 비워 두세요.`);
    return Number(text);
  };
  return { day, priority: input.priority, recipients: whole(input.recipients, 1, 100000, '배분 인원을 입력해 주세요.'), maxItems: whole(input.maxItems, 1, 20, '목표 품목 수를 1~20개로 입력해 주세요.'),
    nearDays: whole(input.nearDays, 0, 365, '기한 임박 기준을 0~365일로 입력해 주세요.'), energyKcal: goal(input.energy, '열량'), proteinG: goal(input.protein, '단백질') };
}

// More protein and less sodium, saturated fat and sugar for the same energy, relative
// to the other products of that category today. A missing value earns nothing.
function nutritionScores(rows: { row: PlanCandidate; category: string }[]): Map<string, number> {
  const measures = [['A009', 1], ['A002', -1], ['A007', -1], ['A004', -1]] as const, result = new Map<string, number>();
  for (const category of new Set(rows.map(item => item.category))) {
    const group = rows.filter(item => item.category === category).map(({ row }) => {
      const values = productNutrients(row.product).values, energy = values.A001;
      return { id: row.product.id, density: measures.map(([code]) => energy > 0 && values[code] !== undefined ? values[code] / energy : undefined) };
    });
    for (const member of group) result.set(member.id, measures.reduce((sum, [, direction], i) => {
      const value = member.density[i], all = group.map(other => other.density[i]).filter((other): other is number => other !== undefined);
      if (value === undefined) return sum;
      const low = Math.min(...all), high = Math.max(...all);
      return sum + (high === low ? 0.5 : direction > 0 ? (value - low) / (high - low) : (high - value) / (high - low));
    }, 0));
  }
  return result;
}

// Products that are practically one product ("야채채움 퍼플" and "야채채움 녹황") share their stock when the
// amount per person is worked out, and only one of them goes into a parcel. All four must hold:
//  1. after leaving out words used in two or more categories (usually a company name), the names share a word of 2+ letters;
//  2. the same category and unit;
//  3. energy, carbohydrate, sugars, protein, fat and sodium are all registered and each within 20 % (or a tiny absolute gap);
//  4. their nearest dates are at most 7 days apart.
const SIBLING_DAYS = 7, SIBLING_RATIO = 0.2;
const siblingTolerance: Record<string, number> = { A001: 10, A003: 1, A004: 1, A009: 1, A005: 1, A002: 20 };
const words = (name: string) => name.normalize('NFKC').toLocaleLowerCase().split(/[^0-9a-z가-힣]+/).filter(Boolean);
export function siblingGroups(products: DistributionProduct[], rows: PlanCandidate[]): Map<string, string[]> {
  const categories = new Map<string, Set<string>>();
  for (const product of products) for (const word of new Set(words(product.name))) categories.set(word, (categories.get(word) ?? new Set()).add(categoryOf(product)));
  const own = (product: DistributionProduct) => new Set(words(product.name).filter(word => word.length >= 2 && (categories.get(word)?.size ?? 0) < 2));
  const days = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000;
  const alike = (a: PlanCandidate, b: PlanCandidate) => {
    if (categoryOf(a.product) !== categoryOf(b.product) || unitName(a.product.unit) !== unitName(b.product.unit)) return false;
    if (!a.expiryDate || !b.expiryDate || !(days(lastDistributionDay(a.expiryDate), lastDistributionDay(b.expiryDate)) <= SIBLING_DAYS)) return false;
    const mine = own(a.product); if (![...own(b.product)].some(word => mine.has(word))) return false;
    const x = productNutrients(a.product).values, y = productNutrients(b.product).values;
    return Object.entries(siblingTolerance).every(([code, tolerance]) => x[code] !== undefined && y[code] !== undefined
      && Math.abs(x[code] - y[code]) <= Math.max(tolerance, Math.max(x[code], y[code]) * SIBLING_RATIO) + 1e-9);
  };
  const group = new Map<string, string[]>(rows.map(row => [row.product.id, [row.product.id]]));
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i].product.id, b = rows[j].product.id;
    if (group.get(a) === group.get(b) || !alike(rows[i], rows[j])) continue;
    const merged = [...group.get(a)!, ...group.get(b)!];
    for (const id of merged) group.set(id, merged);
  }
  return group;
}

export function recommendParcel(stock: DistributionStock, options: ParcelOptions, history: LastIncluded = new Map()): PlanItem[] {
  const candidates = planCandidates(stock, options.day).filter(row => !row.reason), priority = new Set(options.priority);
  const owners = new Set(stock.lots.filter(lot => priority.has(lot.id)).map(lot => lot.productId));
  const rows = candidates.map(row => ({ row, category: categoryOf(row.product) }));
  const scores = nutritionScores(rows), end = nearEnd(options.day, options.nearDays);
  const chosen: typeof rows = [], count = (category: string) => chosen.filter(item => item.category === category).length;
  const siblings = siblingGroups(stock.products, candidates.filter(row => row.quantity > 0));
  const pooled = (row: PlanCandidate) => (siblings.get(row.product.id) ?? [row.product.id]).reduce((sum, id) => sum + (candidates.find(other => other.product.id === id)?.quantity ?? 0), 0);
  const quantity = (row: PlanCandidate) => parcelQuantity(row.product, pooled(row), options.recipients, options.day, row.expiryDate);
  const siblingChosen = (item: { row: PlanCandidate }) => (siblings.get(item.row.product.id) ?? []).some(id => id !== item.row.product.id && chosen.some(other => other.row.product.id === id));
  const coverage = (row: PlanCandidate) => Math.min(1, Math.floor(row.quantity / quantity(row) + 1e-9) / options.recipients);
  const total = (code: string) => chosen.reduce((sum, { row }) => sum + (productNutrients(row.product).values[code] ?? 0) * quantity(row), 0);
  // How much closer the parcel gets to an optional goal. Reached goals earn nothing more.
  const goalGain = (row: PlanCandidate) => ([['A001', options.energyKcal], ['A009', options.proteinG]] as const).reduce((sum, [code, goal]) => {
    const value = productNutrients(row.product).values[code], before = total(code);
    return !goal || value === undefined || before >= goal ? sum : sum + (goal - before - Math.abs(goal - before - value * quantity(row))) / goal;
  }, 0);
  const productTurn = (row: PlanCandidate) => turn(history.get(row.product.id));
  const usedCategories: LastIncluded = new Map();
  for (const product of stock.products) {
    const used = history.get(product.id), category = categoryOf(product), before = usedCategories.get(category);
    if (used) usedCategories.set(category, { date: before && before.date > used.date ? before.date : used.date, times: (before?.times ?? 0) + used.times });
  }
  const categoryTurn = (category: string) => turn(usedCategories.get(category));
  type Row = typeof rows[number];
  const expiry = (a: Row, b: Row) => (lastDistributionDay(a.row.expiryDate) || '9999').localeCompare(lastDistributionDay(b.row.expiryDate) || '9999');
  const name = (a: Row, b: Row) => a.row.product.name.localeCompare(b.row.product.name, 'ko') || a.row.product.id.localeCompare(b.row.product.id);
  // First the best product of each category, then the category whose turn it is.
  const fill = (pool: Row[], urgent: boolean) => {
    const first = (a: Row, b: Row) => urgent ? expiry(a, b) : goalGain(b.row) - goalGain(a.row);
    // Between two near-identical products the one with the nearer date goes first.
    const sameGroup = (a: Row, b: Row) => { const group = siblings.get(a.row.product.id); return !!group && group.length > 1 && group === siblings.get(b.row.product.id); };
    const withinCategory = (a: Row, b: Row) => (sameGroup(a, b) ? expiry(a, b) : 0) || first(a, b) || productTurn(a.row).localeCompare(productTurn(b.row)) || coverage(b.row) - coverage(a.row)
      || scores.get(b.row.product.id)! - scores.get(a.row.product.id)! || expiry(a, b) || name(a, b);
    const betweenCategories = (a: Row, b: Row) => count(a.category) - count(b.category) || first(a, b)
      || categoryTurn(a.category).localeCompare(categoryTurn(b.category)) || expiry(a, b) || name(a, b);
    while (chosen.length < options.maxItems) {
      const best = new Map<string, Row>();
      for (const item of pool) {
        if (chosen.includes(item) || siblingChosen(item) || (!unlimited.includes(item.category) && count(item.category) >= MAX_PER_CATEGORY)) continue;
        const current = best.get(item.category);
        if (!current || withinCategory(item, current) < 0) best.set(item.category, item);
      }
      const next = [...best.values()].sort(betweenCategories)[0];
      if (!next) return;
      chosen.push(next);
    }
  };
  for (const item of rows) if (owners.has(item.row.product.id) || priority.has(`product:${item.row.product.id}`)) chosen.push(item);
  const available = rows.filter(item => item.row.quantity > 0);
  fill(available.filter(item => isUrgent(item.row, end)), true);
  fill(available, false);
  return chosen.map(({ row }) => parcelItem(row, options.recipients, options.day, pooled(row)));
}
