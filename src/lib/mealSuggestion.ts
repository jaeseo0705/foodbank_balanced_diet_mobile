import type { DistributionProduct } from './distribution.types';
import { productNutrients } from './distributionNutrition';
import type { ReceivedItem } from './receivedItems';

// What the server sends to the AI (shown to staff first) and the meal plan it returns.
export type MealOutgoing = {
  age: number | null; gender: string | null; specialNotes: string; memo: string;
  consultations: { date: string; note: string }[];
  items: { name: string; unit: string; quantity: string; parts: string[]; perUnit: Record<string, number> }[];
};
export type Meal = { time: string; short: string; menu: string; uses: string[]; extra: string[]; steps: string[]; tip?: string };
export type MealPlan = { summary: string; leftovers: string[]; days: { day: string; meals: Meal[] }[]; cautions: { title: string; reason: string }[]; staffNotes: string[] };
export type MealSuggestionReply = { outgoing: MealOutgoing; plan?: MealPlan };

const object = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown) => Array.isArray(value) && value.every(v => typeof v === 'string');
export function readMealSuggestion(value: unknown, mode: 'preview' | 'suggest'): MealSuggestionReply {
  const invalid = () => Error('식단 추천 결과의 형식을 확인하지 못했습니다. 다시 시도해 주세요.');
  if (!object(value) || !object(value.outgoing)) throw invalid();
  const o = value.outgoing;
  if (!['specialNotes', 'memo'].every(key => typeof o[key] === 'string') || !Array.isArray(o.consultations) || !Array.isArray(o.items)
    || !o.consultations.every((c: unknown) => object(c) && typeof c.date === 'string' && typeof c.note === 'string')
    || !o.items.every((i: unknown) => object(i) && typeof i.name === 'string' && typeof i.quantity === 'string' && typeof i.unit === 'string' && strings(i.parts) && object(i.perUnit))) throw invalid();
  if (mode === 'preview') return { outgoing: o as MealOutgoing };
  const plan = value.plan;
  if (!object(plan) || typeof plan.summary !== 'string' || !strings(plan.leftovers) || !strings(plan.staffNotes) || !Array.isArray(plan.days) || !plan.days.length
    || !Array.isArray(plan.cautions) || !plan.cautions.every((c: unknown) => object(c) && typeof c.title === 'string' && typeof c.reason === 'string')
    || !plan.days.every((d: unknown) => object(d) && typeof d.day === 'string' && Array.isArray(d.meals)
      && d.meals.every((m: unknown) => object(m) && ['time', 'short', 'menu'].every(key => typeof m[key] === 'string') && strings(m.uses) && strings(m.extra) && strings(m.steps) && (m.tip === undefined || typeof m.tip === 'string')))) throw invalid();
  return { outgoing: o as MealOutgoing, plan: plan as MealPlan };
}

/** Registered nutrition per FMS unit of each received product. Products are not personal data. */
export function nutritionFor(items: ReceivedItem[], products: Map<string, DistributionProduct>): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {};
  for (const item of items) {
    const product = products.get(item.productId);
    if (!product) continue;
    const values = productNutrients(product).values;
    if (Object.keys(values).length) result[item.productId] = values;
  }
  return result;
}
