export type DeadlineType = '유통기한' | '소비기한' | '기한구분 미확인';
export type DistributionProduct = {
  id: string; name: string; barcode: string; category: string; unit: string; quantity: number;
  mixed: boolean; unsafe: boolean; enabled: boolean; nutrition?: unknown;
};
export type DistributionLot = {
  id: string; productId: string; location: string; expiryDate: string; deadlineType: DeadlineType; quantity: number;
};
export type DistributionStock = { revision: number; products: DistributionProduct[]; lots: DistributionLot[]; warnings: string[] };
export type UnitNutrients = { energyKcal: number | null; proteinG: number | null; sodiumMg: number | null; saturatedFatG: number | null; reason?: string; estimated?: boolean };
export type DistributionOptions = {
  recipients: number; distributionDate: string; nearExpiryDays: number; maxItems: number;
  priorityLotIds: string[]; includeUndated: boolean;
  targets?: { energyKcal?: number; proteinG?: number };
};
export type DistributionPick = { lotId: string; location: string; expiryDate: string; deadlineType: DeadlineType; quantity: number };
export type DistributionRow = {
  productId: string; name: string; unit: string; mixed: boolean; perPersonQuantity: number; totalQuantity: number;
  remainingQuantity: number; lots: DistributionPick[]; reasons: string[]; nutrients: UnitNutrients;
};
export type DistributionMetric = { value: number; knownItems: number; totalItems: number };
export type DistributionResult = {
  rows: DistributionRow[]; feasible: boolean; issues: string[]; warnings: string[];
  urgentUnallocated: { lotId: string; productId: string; name: string; quantity: number; expiryDate: string; location: string }[];
  nutrition: { energyKcal: DistributionMetric; proteinG: DistributionMetric; sodiumMg: DistributionMetric; saturatedFatG: DistributionMetric };
};
