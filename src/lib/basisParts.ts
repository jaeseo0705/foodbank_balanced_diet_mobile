import type { NutritionBasis } from './nutrition.types';
import { canonicalQuantityUnit } from './nutritionNormalization';

/** A basis split into fields: "60g 당", or "1봉(40g) 당" with the weight of that unit when it is known. */
export type BasisParts = { quantity: string; unit: string; innerQuantity: string; innerUnit: string };
export const emptyParts: BasisParts = { quantity: '', unit: '', innerQuantity: '', innerUnit: 'g' };
export const isMeasured = (unit: string) => ['mg', 'g', 'kg', 'mL', 'L'].includes(canonicalQuantityUnit(unit));

export function partsFromBasis(basis: NutritionBasis | undefined): BasisParts {
  if (!basis || basis.type === 'unknown' || basis.type === 'total_package') return emptyParts;
  const inner = { innerQuantity: basis.quantity ?? '', innerUnit: basis.unit ?? 'g' };
  if (basis.type === 'per_quantity') return { ...emptyParts, quantity: basis.quantity ?? '', unit: basis.unit ?? '' };
  if (basis.type === 'per_serving') return { quantity: '1', unit: '회 제공량', ...inner };
  if (basis.type === 'per_daily_intake') return { quantity: '1', unit: '일 섭취량', ...inner };
  return { quantity: basis.count ?? '1', unit: basis.countUnit ?? '', ...inner };
}

/** The text that is stored and shown. Empty until both the amount and its unit are filled in. */
export function textFromParts({ quantity, unit, innerQuantity, innerUnit }: BasisParts): string {
  if (!quantity.trim() || !unit.trim()) return '';
  const inner = !isMeasured(unit) && innerQuantity.trim() ? `(${innerQuantity.trim()}${innerUnit.trim()})` : '';
  return `${quantity.trim()}${isMeasured(unit) ? canonicalQuantityUnit(unit) : unit.trim()}${inner} 당`;
}
