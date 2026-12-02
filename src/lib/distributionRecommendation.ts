import type { DistributionLot, DistributionOptions, DistributionProduct, DistributionResult, DistributionRow, DistributionStock, UnitNutrients } from './distribution.types';
import { nutritionPerFmsUnit } from './distributionNutrition';

const SCALE = 1000000n;
const metrics = ['energyKcal', 'proteinG', 'sodiumMg', 'saturatedFatG'] as const;
const maximumScaled = BigInt(Number.MAX_SAFE_INTEGER);
const quantityError = () => Error('재고와 1인당 수량은 소수점 아래 6자리 이내로 확인해 주세요.');
function scaled(value: number): bigint {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER / 1000000) throw quantityError();
  const fixed = value.toFixed(6);
  // Arithmetic such as 0.1 + 0.2 is accepted; actual seventh-place stock is not rounded up.
  if (Math.abs(Number(fixed) - value) > 1e-10) throw quantityError();
  const result = BigInt(fixed.replace('.', ''));
  if (value > 0 && result === 0n) throw quantityError();
  return result;
}
const number = (value: bigint) => {
  if (value > maximumScaled || value < 0n) throw quantityError();
  return Number(value) / 1000000;
};
const minimum = (a: bigint, b: bigint) => a < b ? a : b;
export function validDistributionDate(value: string): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
const day = (date: string) => new Date(`${date}T00:00:00Z`).getTime();
const lotOrder = (a: DistributionLot, b: DistributionLot) => (a.expiryDate || '9999-99-99').localeCompare(b.expiryDate || '9999-99-99') || a.location.localeCompare(b.location) || a.id.localeCompare(b.id);
const productOrder = (a: DistributionProduct, b: DistributionProduct) => a.name.localeCompare(b.name, 'ko') || a.id.localeCompare(b.id);
const distinct = (values: string[]) => [...new Set(values)];
const nonFood = (p: DistributionProduct) => p.category.trim() === '생활용품';
const group = (p: DistributionProduct) => p.category.trim() || '미분류';
const blankNutrients = (): UnitNutrients => ({ energyKcal: null, proteinG: null, sodiumMg: null, saturatedFatG: null });

type Prepared = {
  stock: DistributionStock; options: DistributionOptions; products: Map<string, DistributionProduct>;
  eligible: Map<string, DistributionLot[]>; available: Map<string, bigint>;
  selected: Set<string>; forced: Set<string>; warnings: string[]; issues: string[]; urgentEnd: number;
  nutrients: Map<string, UnitNutrients>;
};
function prepare(stock: DistributionStock, options: DistributionOptions): Prepared {
  if (!Number.isInteger(options.recipients) || options.recipients < 1 || options.recipients > 100000) throw Error('배분 인원은 1~100,000명의 정수로 입력해 주세요.');
  if (!validDistributionDate(options.distributionDate)) throw Error('배분일을 YYYY-MM-DD 형식의 실제 날짜로 입력해 주세요.');
  if (!Number.isInteger(options.nearExpiryDays) || options.nearExpiryDays < 0 || options.nearExpiryDays > 365) throw Error('임박 기준은 0~365일의 정수로 입력해 주세요.');
  if (!Number.isInteger(options.maxItems) || options.maxItems < 1 || options.maxItems > 20) throw Error('추천 품목 수는 1~20개로 입력해 주세요.');
  if (!Array.isArray(options.priorityLotIds) || options.priorityLotIds.some(id => typeof id !== 'string') || typeof options.includeUndated !== 'boolean') throw Error('우선출고 설정을 확인해 주세요.');
  for (const value of [options.targets?.energyKcal, options.targets?.proteinG]) if (value !== undefined && (!Number.isFinite(value) || value <= 0 || value > 1000000)) throw Error('영양 목표는 0보다 크고 1,000,000 이하인 값으로 입력해 주세요.');
  if (!stock || !Array.isArray(stock.products) || !Array.isArray(stock.lots) || !Array.isArray(stock.warnings)) throw Error('추천용 재고 자료를 다시 불러와 주세요.');
  const products = new Map<string, DistributionProduct>(), eligible = new Map<string, DistributionLot[]>(), available = new Map<string, bigint>();
  const selected = new Set<string>(options.priorityLotIds), forced = new Set<string>(), warnings = [...stock.warnings], issues: string[] = [];
  const nutrients = new Map<string, UnitNutrients>(), knownLotIds = new Set<string>(), allLotTotals = new Map<string, bigint>();
  for (const product of stock.products) {
    if (!product || typeof product.id !== 'string' || !product.id || products.has(product.id) || typeof product.name !== 'string' || typeof product.unit !== 'string' || typeof product.category !== 'string') throw Error('추천용 물품 자료를 확인해 주세요.');
    scaled(product.quantity); products.set(product.id, product);
    // The mixed flag is authoritative even if the original product once had nutrition.
    nutrients.set(product.id, product.mixed ? { ...blankNutrients(), reason: '혼합 물품은 세부 영양 계산에서 제외합니다.' } : nutritionPerFmsUnit(product));
    if (product.unsafe) warnings.push(`${product.name}: 위해상품으로 추천에서 제외했습니다.`);
    else if (!product.enabled) warnings.push(`${product.name}: 사용 중지 물품으로 추천에서 제외했습니다.`);
    else if (nonFood(product)) warnings.push(`${product.name}: 생활용품은 식품 꾸러미 추천에서 제외했습니다.`);
    else if (!product.unit.trim()) warnings.push(`${product.name}: 기준단위를 먼저 확인해 주세요.`);
  }
  for (const lot of stock.lots) {
    const product = products.get(lot?.productId);
    if (!product || !lot || typeof lot.id !== 'string' || !lot.id || knownLotIds.has(lot.id) || typeof lot.location !== 'string' || typeof lot.expiryDate !== 'string') throw Error('추천용 재고 구분 자료를 확인해 주세요.');
    knownLotIds.add(lot.id);
    const amount = scaled(lot.quantity);
    allLotTotals.set(product.id, (allLotTotals.get(product.id) ?? 0n) + amount);
    if (lot.expiryDate && !validDistributionDate(lot.expiryDate)) throw Error(`${product.name}의 기한 날짜를 확인해 주세요.`);
    const reason = product.unsafe ? '위해상품' : !product.enabled ? '사용 중지' : nonFood(product) ? '생활용품' : !product.unit.trim() ? '기준단위 미등록'
      : amount <= 0n ? '재고 없음' : lot.expiryDate && lot.expiryDate < options.distributionDate ? '배분일 전에 기한 경과'
        : !lot.expiryDate && !options.includeUndated ? '기한 미등록 재고 제외 설정' : '';
    if (reason) {
      if (selected.has(lot.id)) issues.push(`${product.name} (${lot.location || '장소 미지정'}): 우선 선정한 재고를 사용할 수 없습니다 — ${reason}.`);
      if (amount > 0n && lot.expiryDate && lot.expiryDate < options.distributionDate) warnings.push(`${product.name}: 배분일 전에 기한이 지난 재고 ${lot.quantity} ${product.unit} 제외.`);
      continue;
    }
    const list = eligible.get(product.id) ?? []; list.push(lot); eligible.set(product.id, list);
    available.set(product.id, (available.get(product.id) ?? 0n) + amount);
    if (selected.has(lot.id)) forced.add(product.id);
    if (!lot.expiryDate) warnings.push(`${product.name}: 기한이 등록되지 않은 재고가 있어 출고 전 확인이 필요합니다.`);
    if (lot.deadlineType === '기한구분 미확인') warnings.push(`${product.name}: 같은 재고의 유통·소비기한 구분을 확인해 주세요.`);
  }
  for (const [id, sum] of allLotTotals) if (sum > scaled(products.get(id)!.quantity)) throw Error(`${products.get(id)!.name}의 재고 합계가 맞지 않습니다. FMS 자료를 확인해 주세요.`);
  for (const id of selected) if (!knownLotIds.has(id)) issues.push('우선 선정한 재고가 변경되거나 사라졌습니다. 재고를 새로고침해 주세요.');
  for (const list of eligible.values()) list.sort(lotOrder);
  return { stock, options, products, eligible, available, selected, forced, warnings, issues,
    urgentEnd: day(options.distributionDate) + options.nearExpiryDays * 86400000, nutrients };
}
function measuredUnit(product: DistributionProduct): boolean {
  return ['kg', 'g', 'mg', 'l', 'ml', '킬로그램', '그램', '밀리그램', '리터', '밀리리터'].includes(product.unit.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, ''));
}
function quantityStep(product: DistributionProduct): bigint {
  const unit = product.unit.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, '');
  // A kilogram/litre can be divided to grams/millilitres. Count-based FMS units
  // retain whole units; a package is never silently split into fractional pieces.
  return ['kg', '킬로그램', 'l', '리터'].includes(unit) ? 1000n : SCALE;
}
function baseQuantity(data: Prepared, productId: string): bigint {
  const product = data.products.get(productId);
  if (!product) return 0n;
  const step = quantityStep(product), available = data.available.get(productId) ?? 0n;
  const byPerson = available / BigInt(data.options.recipients) / step * step;
  return minimum(SCALE, byPerson);
}
function minimumSelectedUnits(data: Prepared, productId: string): bigint {
  const product = data.products.get(productId);
  if (!product) return 0n;
  const step = quantityStep(product);
  return (data.eligible.get(productId) ?? []).filter(lot => data.selected.has(lot.id)).reduce((sum, lot) => sum + minimum(step, scaled(lot.quantity)), 0n);
}
function initialQuantity(data: Prepared, productId: string): number {
  const product = data.products.get(productId);
  if (!product) return 0;
  const step = quantityStep(product), recipients = BigInt(data.options.recipients), need = minimumSelectedUnits(data, productId);
  const perPerson = (need + recipients * step - 1n) / (recipients * step) * step;
  const base = baseQuantity(data, productId);
  return number(perPerson > base ? perPerson : base);
}

export function defaultDistributionQuantity(stock: DistributionStock, options: DistributionOptions, productId: string): number {
  return initialQuantity(prepare(stock, options), productId);
}
function earliest(data: Prepared, productId: string): number {
  const first = data.eligible.get(productId)?.[0];
  return first?.expiryDate ? day(first.expiryDate) : Infinity;
}
function isUrgent(data: Prepared, productId: string): boolean { return earliest(data, productId) <= data.urgentEnd; }
function totalKnown(rows: DistributionRow[], key: typeof metrics[number]): number {
  return rows.reduce((sum, row) => sum + (row.nutrients[key] ?? 0) * row.perPersonQuantity, 0);
}

// Relative comparisons rank existing, known values only. They are not dietary
// reference cutoffs and never award a missing sodium/fat value the benefit of zero.
function nutritionScores(data: Prepared, candidates: DistributionProduct[]): Map<string, number> {
  const bounds = new Map<string, { low: number; high: number }>();
  for (const candidate of candidates) {
    const values = data.nutrients.get(candidate.id)!;
    if (values.energyKcal === null || values.energyKcal <= 0) continue;
    for (const key of ['proteinG', 'sodiumMg', 'saturatedFatG'] as const) {
      if (values[key] === null) continue;
      const density = values[key]! / values.energyKcal, id = `${group(candidate)}:${key}`;
      const previous = bounds.get(id);
      bounds.set(id, { low: previous ? Math.min(previous.low, density) : density, high: previous ? Math.max(previous.high, density) : density });
    }
  }
  const result = new Map<string, number>();
  for (const candidate of candidates) {
    const own = data.nutrients.get(candidate.id)!;
    let score = metrics.filter(key => own[key] !== null).length * 0.01;
    if (own.energyKcal !== null && own.energyKcal > 0) {
      for (const [key, higher] of [['proteinG', true], ['sodiumMg', false], ['saturatedFatG', false]] as const) {
        if (own[key] === null) continue;
        const range = bounds.get(`${group(candidate)}:${key}`);
        if (!range) continue;
        const density = own[key]! / own.energyKcal;
        score += range.high === range.low ? 0.5 : higher ? (density - range.low) / (range.high - range.low) : (range.high - density) / (range.high - range.low);
      }
    }
    result.set(candidate.id, score);
  }
  return result;
}
function targetScore(data: Prepared, candidate: DistributionProduct, rows: DistributionRow[]): number {
  const own = data.nutrients.get(candidate.id)!;
  let score = 0;
  for (const key of ['energyKcal', 'proteinG'] as const) {
    const target = data.options.targets?.[key], value = own[key];
    if (!target || value === null) continue;
    const before = totalKnown(rows, key), after = before + value * initialQuantity(data, candidate.id);
    // Once at/above a goal, do not keep adding energy/protein for more goal credit.
    if (before < target) score += (Math.abs(target - before) - Math.abs(target - after)) / target;
  }
  return score;
}
function allocate(data: Prepared, productId: string, perPersonQuantity: number, manual = false): { row?: DistributionRow; issue?: string } {
  const product = data.products.get(productId);
  if (!product) return { issue: '추천 물품이 변경됐습니다. 재고를 다시 불러와 주세요.' };
  const perPerson = scaled(perPersonQuantity), total = perPerson * BigInt(data.options.recipients);
  if (perPerson === 0n) return { issue: `${product.name}: 공통 수량을 제공하기에는 유효 재고가 부족합니다.` };
  if (total > maximumScaled) return { issue: `${product.name}: 배분할 수량이 너무 큽니다.` };
  const available = data.available.get(productId) ?? 0n;
  if (available < total) return { issue: `${product.name}: ${data.options.recipients}명에게 ${perPersonQuantity} ${product.unit}씩 같은 수량을 제공하기에는 유효 재고가 부족합니다.` };
  const lots = data.eligible.get(productId) ?? [], used = new Map<string, bigint>();
  const selected = lots.filter(lot => data.selected.has(lot.id));
  const standardMinimum = minimumSelectedUnits(data, productId);
  // Explicit manual mass/volume portions may be finer than the automatic 1g/mL
  // step. Still reserve a positive contribution from every chosen warehouse lot.
  const reservationStep = manual && measuredUnit(product) && selected.length && standardMinimum > total ? total / BigInt(selected.length) : quantityStep(product);
  const minimumRequired = selected.reduce((sum, lot) => sum + minimum(reservationStep, scaled(lot.quantity)), 0n);
  if ((selected.length > 0 && reservationStep === 0n) || minimumRequired > total) return { issue: `${product.name}: 선정한 각 재고에서 출고하려면 1인당 수량을 늘리거나 우선 선정을 줄여 주세요.` };
  let remaining = total;
  for (const lot of selected) {
    const take = minimum(reservationStep, scaled(lot.quantity)); used.set(lot.id, take); remaining -= take;
  }
  // Staff choices take precedence; the rest uses earliest remaining dates first.
  for (const lot of [...selected, ...lots.filter(lot => !data.selected.has(lot.id))]) {
    if (remaining === 0n) break;
    const already = used.get(lot.id) ?? 0n, take = minimum(scaled(lot.quantity) - already, remaining);
    if (take > 0n) { used.set(lot.id, already + take); remaining -= take; }
  }
  if (remaining !== 0n) return { issue: `${product.name}의 출고할 재고를 확인해 주세요.` };
  const picks = lots.filter(lot => (used.get(lot.id) ?? 0n) > 0n)
    .sort((a, b) => Number(data.selected.has(b.id)) - Number(data.selected.has(a.id)) || lotOrder(a, b)).map(lot => ({ lotId: lot.id, location: lot.location,
    expiryDate: lot.expiryDate, deadlineType: lot.deadlineType, quantity: number(used.get(lot.id)!) }));
  const reasons: string[] = [];
  if (selected.length) reasons.push('직원 우선출고 선정');
  if (selected.length && perPerson > baseQuantity(data, productId)) reasons.push('선정한 각 재고를 포함하도록 공통 수량 확대');
  if (picks.some(pick => pick.expiryDate && day(pick.expiryDate) <= data.urgentEnd)) reasons.push('기한 임박 재고 우선');
  if (product.mixed) reasons.push('혼합 물품 — 세부 영양 계산 제외');
  return { row: { productId, name: product.name, unit: product.unit, mixed: product.mixed,
    perPersonQuantity, totalQuantity: number(total), remainingQuantity: number(scaled(product.quantity) - total),
    lots: picks, reasons, nutrients: data.nutrients.get(productId)! } };
}
function complete(data: Prepared, rows: DistributionRow[], issues: string[]): DistributionResult {
  const used = new Map<string, bigint>();
  for (const row of rows) for (const pick of row.lots) used.set(pick.lotId, (used.get(pick.lotId) ?? 0n) + scaled(pick.quantity));
  const urgentUnallocated: DistributionResult['urgentUnallocated'] = [];
  for (const [productId, lots] of data.eligible) for (const lot of lots) {
    if (!lot.expiryDate || day(lot.expiryDate) > data.urgentEnd) continue;
    const remaining = scaled(lot.quantity) - (used.get(lot.id) ?? 0n);
    if (remaining > 0n) urgentUnallocated.push({ lotId: lot.id, productId, name: data.products.get(productId)!.name,
      quantity: number(remaining), expiryDate: lot.expiryDate, location: lot.location });
  }
  urgentUnallocated.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.name.localeCompare(b.name, 'ko') || a.lotId.localeCompare(b.lotId));
  const nutrition = Object.fromEntries(metrics.map(key => [key, { value: totalKnown(rows, key), knownItems: rows.filter(row => row.nutrients[key] !== null).length, totalItems: rows.length }])) as DistributionResult['nutrition'];
  for (const key of metrics) if (!Number.isFinite(nutrition[key].value)) throw Error('꾸러미 영양정보의 합계가 너무 큽니다. 등록값을 확인해 주세요.');
  const warnings = [...data.warnings];
  if (rows.some(row => row.mixed)) warnings.push('혼합 물품의 영양정보는 합계에 포함하지 않았습니다.');
  if (metrics.some(key => nutrition[key].knownItems < rows.length)) warnings.push('영양 합계는 확인된 등록값만 더한 값입니다. 미확인 항목은 0을 뜻하지 않습니다.');
  if (rows.some(row => row.nutrients.estimated)) warnings.push('공공 DB 참고값으로 등록된 물품은 추정 영양정보입니다.');
  if (rows.length < data.options.maxItems) warnings.push('현재 조건에서 공통 배분 가능한 물품이 부족하거나 조정되어 목표 품목 수보다 적게 구성했습니다.');
  if (rows.length > data.options.maxItems) warnings.push('직원이 선정한 물품을 모두 포함해 목표 품목 수보다 늘어났습니다.');
  if (urgentUnallocated.length) warnings.push('공통 꾸러미에 모두 넣지 못한 기한 임박 재고가 있습니다. 별도 출고 계획을 확인해 주세요.');
  if (!rows.length) issues.push('현재 조건으로 모두에게 같은 수량을 제공할 식품이 없습니다. 인원과 재고를 확인해 주세요.');
  return { rows, feasible: issues.length === 0, issues: distinct(issues), warnings: distinct(warnings), urgentUnallocated, nutrition };
}

export function recommendDistribution(stock: DistributionStock, options: DistributionOptions): DistributionResult {
  const data = prepare(stock, options), rows: DistributionRow[] = [], issues = [...data.issues];
  const candidates = [...data.products.values()].filter(product => {
    const amount = initialQuantity(data, product.id);
    return amount > 0 && scaled(amount) * BigInt(options.recipients) <= (data.available.get(product.id) ?? 0n);
  });
  const chosen = new Set<string>(), quality = nutritionScores(data, candidates);
  const add = (product: DistributionProduct, reason?: string) => {
    if (chosen.has(product.id)) return;
    chosen.add(product.id);
    const result = allocate(data, product.id, initialQuantity(data, product.id));
    if (result.issue) issues.push(result.issue);
    else if (result.row) { if (reason && !result.row.reasons.includes(reason)) result.row.reasons.push(reason); rows.push(result.row); }
  };
  const mandatory = [...data.forced].map(id => data.products.get(id)!).sort(productOrder);
  if (mandatory.length > 20) issues.push('우선 선정한 물품이 20품목을 넘었습니다. 선정 물품을 줄여 주세요.');
  for (const product of mandatory.slice(0, 20)) add(product);
  const targetCount = Math.max(options.maxItems, Math.min(20, mandatory.length));
  const urgent = candidates.filter(product => !chosen.has(product.id) && isUrgent(data, product.id))
    .sort((a, b) => earliest(data, a.id) - earliest(data, b.id) || productOrder(a, b));
  for (const product of urgent) { if (rows.length >= targetCount) break; add(product); }
  while (rows.length < targetCount) {
    const remaining = candidates.filter(product => !chosen.has(product.id));
    if (!remaining.length) break;
    const groups = new Set(rows.map(row => group(data.products.get(row.productId)!)));
    const goals = new Map(remaining.map(product => [product.id, targetScore(data, product, rows)]));
    remaining.sort((a, b) => {
      const diversityA = groups.has(group(a)) ? 0 : 1, diversityB = groups.has(group(b)) ? 0 : 1;
      return diversityB - diversityA || goals.get(b.id)! - goals.get(a.id)! || quality.get(b.id)! - quality.get(a.id)! || productOrder(a, b);
    });
    const product = remaining[0];
    add(product, groups.has(group(product)) ? '등록 영양정보 참고' : '식품 분류 다양성');
  }
  return complete(data, rows, issues);
}

// Recalculate staff-edited common quantities from the same stock snapshot. This
// remains a recommendation: no provision ledger or stock is written here.
export function reviewDistribution(stock: DistributionStock, options: DistributionOptions, quantities: { productId: string; perPersonQuantity: number }[]): DistributionResult {
  const data = prepare(stock, options), rows: DistributionRow[] = [], issues = [...data.issues], seen = new Set<string>();
  if (!Array.isArray(quantities) || quantities.length > 1000) throw Error('꾸러미 품목 목록을 확인해 주세요.');
  for (const quantity of quantities) {
    if (!quantity || typeof quantity.productId !== 'string' || seen.has(quantity.productId)) throw Error('같은 물품은 꾸러미에 한 번만 입력해 주세요.');
    seen.add(quantity.productId); scaled(quantity.perPersonQuantity);
    if (quantity.perPersonQuantity === 0) continue;
    if (rows.length >= 20) { issues.push('꾸러미는 20품목 이내로 확인해 주세요.'); break; }
    const result = allocate(data, quantity.productId, quantity.perPersonQuantity, true);
    if (result.issue) issues.push(result.issue); else if (result.row) { result.row.reasons.push('직원 조정'); rows.push(result.row); }
  }
  for (const id of data.forced) if (!rows.some(row => row.productId === id)) issues.push(`${data.products.get(id)!.name}: 우선 선정한 재고가 꾸러미에 포함되지 않았습니다. 제외하려면 우선 선정을 해제해 주세요.`);
  return complete(data, rows, issues);
}
