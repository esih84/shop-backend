import { ConflictException } from '@nestjs/common';
export const inventoryEnabled = () => process.env.WAREHOUSE_INVENTORY_ENABLED === 'true';
export function rejectAggregateStock(stock: unknown) {
  if (stock !== undefined && inventoryEnabled()) throw new ConflictException('WAREHOUSE_REQUIRED_FOR_STOCK');
}

/** At or below this many available units a warehouse shows "only N left" instead of "in stock". */
export const LOW_STOCK_THRESHOLD = 3;
export type StockLevel = 'in_stock' | 'low' | 'out';

/**
 * What the storefront may know about one warehouse's stock: a level, and the count only while it
 * is low. Exact counts stay private so competitors cannot read the inventory off the product page.
 */
export function publicStock(available: number): { level: StockLevel; count?: number } {
  if (available <= 0) return { level: 'out' };
  if (available <= LOW_STOCK_THRESHOLD) return { level: 'low', count: available };
  return { level: 'in_stock' };
}

/**
 * Same city first, then same province, then the rest in their own order. Names are compared as
 * stored: warehouse cities are validated against the shared location list, and so are addresses.
 */
export function byNearness<T extends { city: string; province: string }>(list: T[], city?: string | null, province?: string | null): T[] {
  const rank = (w: T) => (city && w.city === city ? 0 : province && w.province === province ? 1 : 2);
  return list.map((w, i) => ({ w, i })).sort((a, b) => rank(a.w) - rank(b.w) || a.i - b.i).map(({ w }) => w);
}
