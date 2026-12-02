import { buildInventory, inventoryCollections } from './fmsInventory';
import type { DeadlineType, DistributionLot, DistributionStock } from './distribution.types';

export const distributionCollections = [...inventoryCollections, 'stockMovements'] as const;
type Row = Record<string, any>;
type Lot = DistributionLot;
type Event = { record: Row; productId: string; quantity: number; location: string; expiryDate: string;
  deadlineType: DeadlineType; date: string; createdAt: string; transform?: 'splits' | 'sets'; move?: boolean };
type UsedLot = { expiryDate: string; quantity: number; deadlineType: DeadlineType };
const round = (value: number) => Math.round((value + Number.EPSILON) * 1000000) / 1000000;
const object = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const invalid = () => Error('FMS 배분용 재고 자료 형식을 확인해 주세요.');

// Rebuild the same product/location/expiry buckets as web store.locationStock().
// Book prices are deliberately omitted: this is a read-only quantity projection.
export function buildDistributionStock(source: unknown): DistributionStock {
  if (!object(source)) throw invalid();
  const db = source as Record<typeof distributionCollections[number], Row[]> & { revision: number };
  for (const key of distributionCollections) if (!Array.isArray(db[key]) || db[key].some(row => !object(row))) throw invalid();
  if (!Number.isSafeInteger(db.revision) || db.revision < 0) throw invalid();
  const totals = buildInventory(db), productsById = new Map<string, Row>();
  for (const product of db.products) {
    const id = String(product.id);
    if (!id || productsById.has(id)) throw invalid();
    productsById.set(id, product);
  }
  function productId(value: unknown): string {
    if (typeof value !== 'string' && typeof value !== 'number') throw invalid();
    const id = String(value);
    if (!productsById.has(id)) throw Error('입출고 내역의 물품 정보를 찾을 수 없습니다.');
    return id;
  }
  function numeric(value: unknown, positive = false): number {
    if (value === '' || value == null || typeof value === 'boolean') throw Error('FMS 입출고 수량을 확인해 주세요.');
    const result = Number(value);
    if (!Number.isFinite(result) || !Number.isSafeInteger(Math.round(result * 1000000)) || (positive && result <= 0)) throw Error('FMS 입출고 수량을 확인해 주세요.');
    return result;
  }
  function expiry(value: unknown): string {
    if (value == null || value === '') return '';
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error('FMS 물품의 유통·소비기한 날짜를 확인해 주세요.');
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw Error('FMS 물품의 유통·소비기한 날짜를 확인해 주세요.');
    return value;
  }
  function type(id: string, line: Row, record: Row): DeadlineType {
    const value = line.deadlineType || record.deadlineType || productsById.get(id)?.deadlineType || '유통기한';
    return value === '유통기한' || value === '소비기한' ? value : '기한구분 미확인';
  }
  function lines(record: Row): Row[] {
    if (record.items == null) return [];
    if (!Array.isArray(record.items) || record.items.some((line: unknown) => !object(line))) throw invalid();
    return record.items;
  }
  const events: Event[] = [], lots = new Map<string, Lot>(), warnings: string[] = [];
  function event(record: Row, id: unknown, quantity: number, line: Row = {}): Event {
    const key = productId(id);
    return { record, productId: key, quantity, location: String(line.location || record.location || ''),
      expiryDate: expiry(line.expiryDate || record.expiryDate || ''), deadlineType: type(key, line, record),
      date: String(record.date || ''), createdAt: String(record.createdAt || '') };
  }
  for (const [key, sign] of [['donations', 1], ['provisions', -1], ['disposals', -1], ['transfers', -1]] as const) {
    for (const record of db[key]) {
      if (record.status === '취소' || (key === 'transfers' && record.direction === 'in' && record.status !== '확정')) continue;
      for (const line of lines(record)) events.push(event(record, line.productId,
        (key === 'transfers' && record.direction === 'in' ? 1 : sign) * numeric(line.quantity, true), line));
    }
  }
  for (const record of db.adjustments) if (record.status !== '취소') events.push(event(record, record.productId, numeric(record.quantity)));
  for (const key of ['splits', 'sets'] as const) for (const record of db[key]) {
    if (record.status === '취소') continue;
    events.push({ ...event(record, record.productId, 0), transform: key });
  }
  // Web moveStock() does not expose a cancellation operation. Keep every recorded
  // movement, matching the web projection rather than treating a move as an issue.
  for (const record of db.stockMovements) events.push({ ...event(record, record.productId, 0), move: true });

  function addLot(id: string, location: string, date: string, quantity: number, deadlineType: DeadlineType) {
    const key = JSON.stringify([id, location, date]), previous = lots.get(key);
    const oldQuantity = previous?.quantity ?? 0;
    const nextQuantity = round(oldQuantity + quantity);
    let nextType = previous?.deadlineType ?? deadlineType;
    if (quantity > 0) {
      nextType = oldQuantity <= 0 ? deadlineType : nextType === deadlineType ? nextType : '기한구분 미확인';
    }
    lots.set(key, { id: key, productId: id, location, expiryDate: date, quantity: nextQuantity, deadlineType: nextType });
  }
  function consume(id: string, location: string, date: string, quantity: number, strict = false, makeDebt = true): UsedLot[] {
    let left = quantity;
    const consumed: UsedLot[] = [];
    if (left <= 0) return consumed;
    const available = [...lots.values()].filter(lot => lot.productId === id && lot.quantity > 0 &&
      (strict ? lot.location === location : !location || lot.location === location) && (!date || lot.expiryDate === date))
      .sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));
    for (const lot of available) {
      const used = Math.min(left, lot.quantity);
      lot.quantity = round(lot.quantity - used); left = round(left - used);
      consumed.push({ expiryDate: lot.expiryDate, quantity: used, deadlineType: lot.deadlineType });
      if (left <= 0) break;
    }
    if (left > 0.000001) {
      if (strict) throw Error('선택한 보관장소의 재고가 부족합니다. FMS 장소 이동 내역을 확인해 주세요.');
      if (makeDebt) addLot(id, location, date, -left, type(id, {}, {}));
    }
    return consumed;
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || b.quantity - a.quantity);
  for (const current of events) {
    const record = current.record;
    if (current.move) {
      const from = record.fromLocation === '미지정' ? '' : String(record.fromLocation || '');
      const used = consume(current.productId, from, expiry(record.expiryDate || ''), numeric(record.quantity, true), true);
      for (const lot of used) addLot(current.productId, String(record.toLocation || ''), lot.expiryDate, lot.quantity, lot.deadlineType);
    } else if (current.transform === 'splits') {
      consume(current.productId, String(record.location || ''), expiry(record.expiryDate || ''), numeric(record.quantity, true));
      const targetId = productId(record.targetProductId);
      addLot(targetId, String(record.location || ''), expiry(record.expiryDate || ''), numeric(record.targetQuantity, true), type(targetId, {}, record));
    } else if (current.transform === 'sets') {
      const count = numeric(record.quantity, true);
      for (const line of lines(record)) {
        const used = numeric(line.quantity, true) * count;
        if (!Number.isSafeInteger(Math.round(used * 1000000))) throw Error('FMS 입출고 수량을 확인해 주세요.');
        consume(productId(line.productId), String(line.location || record.location || ''), expiry(line.expiryDate || record.expiryDate || ''), used);
      }
      addLot(current.productId, String(record.location || ''), expiry(record.expiryDate || ''), count, current.deadlineType);
    } else if (current.quantity > 0) addLot(current.productId, current.location, current.expiryDate, current.quantity, current.deadlineType);
    else consume(current.productId, current.location, current.expiryDate, -current.quantity);
  }
  // Web's final pass settles backdated issues against later receipts. Keep debt
  // buckets by reference because consume() mutates the same collection.
  for (const debt of [...lots.values()].filter(lot => lot.quantity < 0)) {
    const used = consume(debt.productId, debt.location, debt.expiryDate, -debt.quantity, false, false);
    debt.quantity = round(debt.quantity + used.reduce((sum, lot) => sum + lot.quantity, 0));
  }
  const unusable = new Set<string>();
  for (const total of totals) {
    const productLots = [...lots.values()].filter(lot => lot.productId === total.id);
    const debt = productLots.some(lot => lot.quantity < 0);
    const available = round(productLots.filter(lot => lot.quantity > 0).reduce((sum, lot) => sum + lot.quantity, 0));
    if (debt || Math.abs(available - total.quantity) > 0.0000005) {
      unusable.add(total.id);
      warnings.push(`${total.name}: 입출고 총수량과 장소·기한별 잔량이 맞지 않아 추천에서 제외했습니다. FMS 입출고·장소 이동 내역을 확인해 주세요.`);
    }
  }
  const positiveLots = [...lots.values()].filter(lot => lot.quantity > 0 && !unusable.has(lot.productId));
  for (const lot of positiveLots) if (lot.deadlineType === '기한구분 미확인') {
    warnings.push(`${productsById.get(lot.productId)?.name || ''}: 같은 장소·날짜에 기한 구분이 다른 재고가 섞여 있습니다. FMS에서 확인해 주세요.`);
  }
  return { revision: db.revision,
    products: totals.map(total => {
      const product = productsById.get(total.id)!;
      return { ...total, mixed: product.nutritionRegistrationMode === 'mixed', unsafe: product.unsafe === true,
        enabled: product.enabled !== false, ...(product.nutrition === undefined ? {} : { nutrition: product.nutrition }) };
    }),
    lots: positiveLots, warnings,
  };
}
