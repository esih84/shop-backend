import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/**
 * Whether this site offers warehouses at all (`.env`). Off hides the whole warehouse section in
 * the panel; whether stock actually lives in the warehouses is the panel's switch below.
 */
export const warehousesAvailable = () => process.env.WAREHOUSES_FEATURE_ENABLED === 'true';

/**
 * The panel's switch (`inventory_mode.enabled`), cached in memory so the many synchronous checks
 * cost nothing. InventoryModeService loads it at boot and after each switch; a transaction that
 * moves stock re-reads it under `holdInventoryMode`, which also keeps the cache honest.
 */
let enabled = false;
export const inventoryEnabled = () => enabled;
export const setInventoryEnabled = (value: boolean) => { enabled = value; };

export const INVENTORY_MODE_LOCK = 'inventory-mode';
/**
 * Call first in any transaction whose stock handling depends on the switch. It waits for a switch
 * in progress and keeps the next one out until this transaction ends, so an order can never take
 * stock the old way after the stock was moved the new way. Returns the switch as now stored.
 */
export async function holdInventoryMode(m: EntityManager) {
  await m.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))`, [INVENTORY_MODE_LOCK]);
  const [row]: { enabled: boolean }[] = await m.query(`SELECT enabled FROM inventory_mode WHERE id = 1`);
  enabled = !!row?.enabled;
  return enabled;
}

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
