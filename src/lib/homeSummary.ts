import type { DistributionStock } from './distribution.types';

// Stock whose date is within this many days from today is listed on the home screen.
export const HOME_NEAR_EXPIRY_DAYS = 7;
export type HomeExpiryRow = { id: string; name: string; unit: string; quantity: number; expiryDate: string; daysLeft: number };
export type HomeSummary = { unregistered: number; nearExpiry: number; rows: HomeExpiryRow[] };

function localDay(now: Date) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

// Uses the same per-date stock as the distribution recommendation, so both screens agree.
export function summarizeHome(stock: DistributionStock, now = new Date()): HomeSummary {
  const today = localDay(now);
  const products = new Map(stock.products.map(product => [product.id, product]));
  const unregistered = stock.products.filter(product => !product.mixed && product.nutrition == null).length;
  const rows: HomeExpiryRow[] = [];
  for (const lot of stock.lots) {
    if (!lot.expiryDate || !(lot.quantity > 0)) continue;
    const [year, month, day] = lot.expiryDate.split('-').map(Number);
    const daysLeft = Math.round((Date.UTC(year, month - 1, day) - today) / 86400000);
    if (!Number.isFinite(daysLeft) || daysLeft > HOME_NEAR_EXPIRY_DAYS) continue;
    const product = products.get(lot.productId);
    rows.push({ id: lot.id, name: product?.name || '이름 없는 물품', unit: product?.unit || '', quantity: lot.quantity, expiryDate: lot.expiryDate, daysLeft });
  }
  rows.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.name.localeCompare(b.name, 'ko') || a.id.localeCompare(b.id));
  return { unregistered, nearExpiry: rows.filter(row => row.daysLeft >= 0).length, rows };
}
