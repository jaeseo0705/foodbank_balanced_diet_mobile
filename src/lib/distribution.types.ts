export type DeadlineType = '유통기한' | '소비기한' | '기한구분 미확인';
export type DistributionProduct = {
  id: string; name: string; barcode: string; category: string; unit: string; quantity: number;
  mixed: boolean; unsafe: boolean; enabled: boolean; nutrition?: unknown;
};
export type DistributionLot = {
  id: string; productId: string; location: string; expiryDate: string; deadlineType: DeadlineType; quantity: number;
};
export type DistributionStock = { revision: number; products: DistributionProduct[]; lots: DistributionLot[]; warnings: string[] };
