import type { OcrLine } from './ocr.types';
import type { NutritionBasis, NutritionLabelResult, NutritionValue } from './nutrition.types';

/** One spelling for amounts on every screen: number and unit together, 당 apart ("100g 당"). */
export function formatBasisText(text: string): string {
  const units: Record<string, string> = { kg: 'kg', g: 'g', mg: 'mg', ml: 'mL', l: 'L' };
  return text.normalize('NFKC').replace(/(\d)\s*(kg|mg|ml|g|l)(?![a-z])/gi, (_, digit: string, unit: string) => digit + units[unit.toLowerCase()])
    .replace(/\s+/g, ' ').trim().replace(/\s*당$/, ' 당');
}
export function describeNutritionBasis(basis: NutritionBasis): string { return formatBasisText(describeBasis(basis)); }
function describeBasis(basis: NutritionBasis): string {
  if (basis.printedText?.trim()) return basis.printedText;
  const amount = basis.quantity && basis.unit ? `${basis.quantity}${basis.unit}` : '';
  switch (basis.type) {
    case 'total_package': return '총 내용량당';
    case 'per_quantity': return amount ? `${amount}당` : '확인 필요';
    case 'per_serving': return `1회 제공량${amount ? `(${amount})` : ''}당`;
    case 'per_unit': return basis.countUnit && basis.count ? `${basis.count}${basis.countUnit}${amount ? `(${amount})` : ''}당` : '확인 필요';
    case 'per_daily_intake': return '1일 섭취량당';
    default: return '확인 필요';
  }
}

const compact = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s·ㆍ:|]/g, '');

// One order for every screen: fiber right after sugars; saturated, trans and unsaturated fat right after fat.
const labelOrder = ['A001', 'A002', 'A003', 'A004', 'D005', 'A005', 'A007', 'A006', 'E001', 'A008', 'A009'];
// Amounts already counted inside another nutrient: sugars and fiber in carbohydrate, the fats in fat.
const partOf: Record<string, string> = { A004: 'A003', D005: 'A003', A007: 'A005', A006: 'A005', E001: 'A005' };
const labelRank = (code: string | undefined) => { const index = labelOrder.indexOf(code ?? ''); return index < 0 ? labelOrder.length : index; };

export const inLabelOrder = <T extends { code?: string }>(items: readonly T[]): T[] => [...items].sort((a, b) => labelRank(a.code) - labelRank(b.code));

/** True when the row sits under the nutrient that contains it, so it is shown indented. Elsewhere an indent would mislead. */
export function isPartOfAbove(items: readonly { code?: string }[], index: number): boolean {
  const parent = partOf[items[index]?.code ?? ''];
  if (!parent) return false;
  let above = index - 1;
  while (above >= 0 && partOf[items[above].code ?? ''] === parent) above--;
  return above >= 0 && items[above].code === parent;
}

/** Every nutrient keeps its usual place, read or not; vitamins, minerals and others follow in the order of the photo. */
export function orderNutritionValues(result: NutritionLabelResult, lines: OcrLine[]): NutritionValue[] {
  const sorted = [...lines].sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x), text = sorted.map(line => compact(line.text));
  const lineOf = new Map([...result.required, ...result.additional].map(item => {
    const names = [item.printedName, item.name].filter((s): s is string => !!s).map(compact);
    const whole = text.findIndex(row => names.includes(row));
    return [item, whole >= 0 ? whole : text.findIndex(row => names.some(name => row.includes(name)))] as const;
  }));
  // A table in two or three columns is followed down one column at a time.
  const lefts = [...lineOf.values()].filter(i => i >= 0).map(i => sorted[i].bounds.x).sort((a, b) => a - b);
  const starts = lefts.filter((x, i) => i === 0 || x - lefts[i - 1] > 0.15);
  const columnOf = (x: number) => starts.filter(start => x >= start).length;
  const columns = starts.length > 1 && starts.every((_, i) => lefts.filter(x => columnOf(x) === i + 1).length >= 3);
  const printedAt = (item: NutritionValue) => {
    const index = lineOf.get(item)!;
    return index < 0 ? Infinity : index + (columns ? columnOf(sorted[index].bounds.x) * text.length : 0);
  };
  return [...result.required, ...result.additional]
    .map((item, index) => ({ item, index, rank: labelRank(item.code), at: printedAt(item) }))
    .sort((a, b) => a.rank - b.rank || (a.rank === labelOrder.length && a.at !== b.at ? a.at - b.at : 0) || a.index - b.index).map(({ item }) => item);
}

/** Where a nutrient added by hand goes: its usual place on the label, otherwise the end. */
export function insertInLabelOrder(order: (string | undefined)[], code: string): (string | undefined)[] {
  const rank = labelRank(code), at = rank === labelOrder.length ? -1 : order.findIndex(other => labelRank(other) > rank);
  return at < 0 ? [...order, code] : [...order.slice(0, at), code, ...order.slice(at)];
}
