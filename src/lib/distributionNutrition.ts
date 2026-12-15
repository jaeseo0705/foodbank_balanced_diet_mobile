import type { NutritionBasis, NutritionValue } from './nutrition.types';
import type { DistributionProduct, UnitNutrients } from './distribution.types';
import { normalizeNutrition } from './nutritionNormalization';

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const empty = (reason: string): UnitNutrients => ({ energyKcal: null, proteinG: null, sodiumMg: null, saturatedFatG: null, reason });
const codes = { energyKcal: 'A001', proteinG: 'A009', sodiumMg: 'A002', saturatedFatG: 'A007' } as const;
// Public tables describe the edible part, so a whole product counts only that share.
function edibleShare(preparation: unknown): number | undefined {
  if (preparation === undefined) return 1;
  if (!object(preparation)) return undefined;
  if (preparation.state === 'prepared') return 1;
  const waste = typeof preparation.wastePercent === 'string' ? Number(preparation.wastePercent) : NaN;
  return preparation.state === 'whole' && waste > 0 && waste < 100 ? (100 - waste) / 100 : undefined;
}
const numberText = /^\d{1,24}(?:\.\d{1,24})?$/;

// Read each product's saved basis explicitly. A per-100g label must be scaled to
// the FMS unit before summing; older public references saved as converted totals must not be scaled twice.
export function nutritionPerFmsUnit(product: DistributionProduct): UnitNutrients {
  if (product.mixed) return empty('혼합 물품은 꾸러미 영양 합계에서 제외합니다.');
  const saved = product.nutrition;
  if (!object(saved)) return empty('영양정보가 등록되지 않았습니다.');
  if (!product.unit || saved.fmsUnit !== product.unit) return empty('영양정보의 FMS 기준단위를 확인해 주세요.');
  if (!object(saved.basis) || !object(saved.package) || !Array.isArray(saved.required) ||
      typeof saved.package.quantity !== 'string' || typeof saved.package.unit !== 'string') return empty('저장된 영양정보의 기준량을 확인해 주세요.');
  if (saved.packageStatus === 'unknown') return empty('총 내용량이 미확인입니다.');
  const edible = edibleShare(saved.preparation);
  if (edible === undefined) return empty('물품 상태를 다시 확인해 주세요.');
  const valueBasis = saved.valueBasis ?? 'fms_unit';
  if (!['label', 'fms_unit'].includes(String(valueBasis)) || (valueBasis === 'fms_unit' && saved.basis.type !== 'total_package'))
    return empty('저장된 영양정보의 함량 기준을 확인해 주세요.');
  const wanted = new Set<string>(Object.values(codes));
  const values = [...saved.required, ...(Array.isArray(saved.additional) ? saved.additional : [])].filter((item): item is NutritionValue =>
    object(item) && typeof item.code === 'string' && wanted.has(item.code) && typeof item.value === 'string' &&
    numberText.test(item.value) && ['exact', 'explicit_zero'].includes(String(item.state)) && typeof item.unit === 'string');
  let normalized: NutritionValue[];
  try {
    // This also validates positive package amounts and compatible dimensions.
    const result = normalizeNutrition({ package: { quantity: saved.package.quantity, unit: saved.package.unit },
      basis: saved.basis as NutritionBasis, required: values, additional: [] });
    if (valueBasis === 'fms_unit' && result.factor !== '1') return empty('이미 환산된 영양정보의 기준량을 다시 확인해 주세요.');
    normalized = result.required;
  } catch { return empty('표시 기준을 FMS 기준단위로 환산할 수 없습니다.'); }
  const nutrients = empty('일부 영양성분이 미등록이거나 정확한 수치가 아닙니다.');
  for (const [key, code] of Object.entries(codes) as [keyof typeof codes, string][]) {
    const matches = normalized.filter(item => item.code === code);
    if (matches.length !== 1) continue;
    const item = matches[0], value = Number((Number(item.value) * edible).toPrecision(15));
    if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) continue;
    const unit = item.unit?.normalize('NFKC').replace(/µ/g, 'μ').toLowerCase();
    let converted: number | undefined;
    if (key === 'energyKcal') { if (unit === 'kcal') converted = value; }
    else {
      const grams = unit === 'g' ? value : unit === 'mg' ? value / 1000 : ['μg', 'ug'].includes(unit ?? '') ? value / 1000000 : undefined;
      if (grams !== undefined) converted = key === 'sodiumMg' ? grams * 1000 : grams;
    }
    if (converted !== undefined && Number.isFinite(converted) && converted <= Number.MAX_SAFE_INTEGER) nutrients[key] = converted;
  }
  if (Object.keys(codes).every(key => nutrients[key as keyof typeof codes] !== null)) delete nutrients.reason;
  if (saved.origin === 'reference') nutrients.estimated = true;
  return nutrients;
}
