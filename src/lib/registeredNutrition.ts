import type { NutritionBasis, NutritionLabelResult, NutritionValue } from './nutrition.types';
import type { NutritionRegistration, Preparation } from './nutritionNormalization';
import { describeNutritionBasis } from './nutritionReview';

export type RegisteredNutrition = NutritionRegistration & { savedAt?: string };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const bases = new Set(['total_package', 'per_quantity', 'per_serving', 'per_unit', 'per_daily_intake', 'unknown']);
const states = new Set(['exact', 'explicit_zero', 'bounded', 'trace', 'none_declared', 'dash', 'ambiguous', 'not_detected', 'conflict']);
const optionalText = (value: unknown) => value === undefined || typeof value === 'string';
const basis = (value: unknown): value is NutritionBasis => object(value) && typeof value.type === 'string' && bases.has(value.type)
  && ['quantity', 'unit', 'count', 'countUnit', 'printedText'].every(key => optionalText(value[key]));
const values = (value: unknown): value is NutritionValue[] => Array.isArray(value) && value.length <= 299 && value.every(item => object(item)
  && typeof item.name === 'string' && typeof item.state === 'string' && states.has(item.state)
  && ['code', 'value', 'unit', 'unitQualifier', 'operator'].every(key => optionalText(item[key]))
  && Array.isArray(item.alternatives) && item.alternatives.every(choice => object(choice) && typeof choice.value === 'string' && typeof choice.unit === 'string')
  && Array.isArray(item.notices) && item.notices.every(note => typeof note === 'string')
  && Array.isArray(item.reviewReasons) && item.reviewReasons.every(note => typeof note === 'string'));

// A stored record remains visible even if malformed; the detail screen reports it
// instead of silently presenting it as unregistered or substituting zero values.
export const hasRegisteredNutrition = (food: { nutrition?: unknown }) => food.nutrition !== undefined && food.nutrition !== null;

export function readRegisteredNutrition(value: unknown): RegisteredNutrition | undefined {
  if (!object(value) || value.schemaVersion !== 1 || !object(value.package)
      || typeof value.package.quantity !== 'string' || typeof value.package.unit !== 'string'
      || !basis(value.basis) || !values(value.required) || !values(value.additional)
      || !['photo', 'manual', 'reference'].includes(String(value.origin)) || typeof value.fmsUnit !== 'string'
      || !['label', 'fms_unit'].includes(String(value.valueBasis ?? 'fms_unit'))
      || ((value.valueBasis ?? 'fms_unit') === 'fms_unit' && value.basis.type !== 'total_package')
      || !object(value.source) || !basis(value.source.basis) || !values(value.source.required) || !values(value.source.additional)) return undefined;
  if (value.packageStatus !== undefined && !['entered', 'estimated', 'unknown'].includes(String(value.packageStatus))) return undefined;
  if (value.preparation !== undefined && (!object(value.preparation) || !['whole', 'prepared'].includes(String(value.preparation.state))
      || typeof value.preparation.wastePercent !== 'string')) return undefined;
  const provenance = value.provenance;
  if (provenance !== undefined && (!object(provenance)
      || !['name', 'publisher', 'title', 'version', 'sourceKey', 'recordKey', 'basis'].every(key => typeof provenance[key] === 'string'))) return undefined;
  return value as RegisteredNutrition;
}

export const registrationKind = (saved: RegisteredNutrition): string => saved.origin === 'reference' ? '공공 DB 참고' : '일반 등록';

export function registeredBasisLabel(saved: RegisteredNutrition): string {
  if (saved.basis.type !== 'total_package') return `${saved.preparation ? '먹는 부분 ' : ''}${describeNutritionBasis(saved.basis)}`;
  const amount = `${saved.package.quantity} ${saved.package.unit}`.trim();
  return (saved.valueBasis ?? 'fms_unit') === 'fms_unit'
    ? `1${saved.fmsUnit} 전체(${amount})당` : `총 내용량 ${amount}당`;
}

export function registeredPackageLabel(saved: RegisteredNutrition): string {
  if (saved.packageStatus === 'unknown') return '미확인';
  return `${saved.package.quantity} ${saved.package.unit}${saved.packageStatus === 'estimated' ? ' (추정)' : ''}`;
}

export function preparationLabel(preparation: Preparation): string {
  return preparation.state === 'whole' ? `통째로 (버리는 부분 ${preparation.wastePercent}%)` : '손질된 것';
}

// Records with a changed FMS unit, an unreadable format or an exclusion cannot be edited in place.
export function canEditNutrition(food: { nutrition?: unknown; unit?: string; nutritionRegistrationMode?: string }): boolean {
  const saved = readRegisteredNutrition(food.nutrition);
  return !!saved && !!food.unit && saved.fmsUnit === food.unit && food.nutritionRegistrationMode !== 'mixed';
}

export function registeredValueLabel(item: NutritionValue): string {
  if (item.state === 'trace') return '미량';
  if (item.state === 'none_declared') return '없음 표시';
  if (item.state === 'dash') return '—';
  if (item.state === 'ambiguous' || item.state === 'conflict') return '확인 필요';
  if (item.state === 'not_detected' || item.value === undefined || !item.value.trim()) return '미등록';
  if (!/^\d+(?:\.\d+)?$/.test(item.value)) return '확인 필요';
  const amount = [item.value, item.unit, item.unitQualifier].filter(Boolean).join(' ');
  if (item.state !== 'bounded') return amount;
  const bound = { lt: '미만', lte: '이하', gt: '초과', gte: '이상' }[item.operator ?? 'lt'];
  return item.operator && bound ? `${amount} ${bound}` : '확인 필요';
}

export function registeredDateLabel(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return '확인 필요';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '확인 필요';
  const parts = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type: string) => parts.find(part => part.type === type)?.value;
  return `${get('year')}.${get('month')}.${get('day')}`;
}

// Older reference records hold converted totals. Re-edit from their retained source,
// while ordinary label/manual entries open with the actual saved basis and values.
export function registeredNutritionForEditing(saved: RegisteredNutrition): NutritionLabelResult {
  const input = saved.origin === 'reference' ? saved.source : saved;
  return JSON.parse(JSON.stringify({
    package: saved.package, basis: input.basis, required: input.required, additional: input.additional,
    review: { unmatched: [], ambiguous: [], conflicts: [], leftoverText: [], notes: [] },
  }));
}

export function registeredProvenance(saved: RegisteredNutrition) {
  const value: unknown = saved.provenance;
  if (!object(value)) return undefined;
  return {
    name: typeof value.name === 'string' ? value.name : '확인 필요',
    publisher: typeof value.publisher === 'string' ? value.publisher : '확인 필요',
    title: typeof value.title === 'string' ? value.title : '확인 필요',
    version: typeof value.version === 'string' ? value.version : '확인 필요',
  };
}
