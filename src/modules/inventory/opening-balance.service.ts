import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { OrderStatus } from '../orders/entities/order.entity';
import { inventoryEnabled } from './inventory-mode';
import { ProductsService } from '../products/products.service';

/** Orders that took stock under the single-stock model and have not left the building yet. */
const UNSHIPPED = [OrderStatus.AWAITING_PAYMENT, OrderStatus.PAID, OrderStatus.PROCESSING, OrderStatus.PACKED];

/**
 * Moves the shop from the single `products.stock` number to warehouses, once, on the first boot
 * with WAREHOUSE_INVENTORY_ENABLED=true. Running it at boot (before the server takes requests)
 * leaves no window in which orders still change the old number after it was copied.
 *
 * Everything goes to the default warehouse: the active one with the lowest sort order, which the
 * admin creates before switching on. For each product:
 * - `on_hand` = its stock + what unshipped orders took from it (still physically on the shelf);
 * - `reserved` = what those orders took, and each order is attached to the warehouse with a
 *   `reserve` movement, so shipping or cancelling it later balances exactly.
 * So `products.stock` (= on_hand − reserved) comes out unchanged.
 *
 * Runs only while the ledger is completely empty, so a restart never repeats it. If no warehouse
 * exists yet it logs and does nothing; the next boot tries again.
 */
@Injectable()
export class OpeningBalanceService implements OnApplicationBootstrap {
  private readonly logger = new Logger(OpeningBalanceService.name);
  constructor(private readonly db: DataSource, private readonly products: ProductsService) {}

  async onApplicationBootstrap() {
    if (!inventoryEnabled()) return;
    try {
      if ((await this.run()) === 'done') {
        // Cached product pages predate the warehouses; drop them so they show where stock is.
        const rows: { id: string }[] = await this.db.query(`SELECT id FROM products`);
        await this.products.invalidateProductsById(rows.map((r) => r.id));
      }
    } catch (e) {
      // Never block the boot: the shop still works, with stock read from the warehouses.
      this.logger.error(`opening balance failed: ${e}`);
    }
  }

  async run(): Promise<'skipped' | 'no-warehouse' | 'done'> {
    return this.db.transaction(async (m) => {
      await m.query(`SELECT pg_advisory_xact_lock(hashtextextended('inventory-opening-balance',0))`);
      const [{ used }] = await m.query(
        `SELECT EXISTS(SELECT 1 FROM inventory_movements) OR EXISTS(SELECT 1 FROM warehouse_inventory) AS used`,
      );
      if (used) return 'skipped';
      const [warehouse] = await m.query(
        `SELECT id, name, city FROM warehouses WHERE active ORDER BY sort_order, id LIMIT 1`,
      );
      if (!warehouse) {
        this.logger.warn('warehouse inventory is on but no active warehouse exists; opening balance postponed');
        return 'no-warehouse';
      }
      // No order may take or return stock while it is being copied.
      await m.query(`LOCK TABLE products, orders IN SHARE ROW EXCLUSIVE MODE`);
      const before: { total: string }[] = await m.query(`SELECT COALESCE(SUM(GREATEST(stock,0)),0) AS total FROM products`);

      const opId = randomUUID();
      const committed = `
        SELECT o.id AS order_id, oi.product_id, SUM(oi.quantity)::int AS qty
          FROM orders o JOIN order_items oi ON oi.order_id = o.id
         WHERE o.warehouse_id IS NULL AND o.shipped_at IS NULL AND o.status::text = ANY($2::text[])
           AND oi.product_id IS NOT NULL
         GROUP BY o.id, oi.product_id`;
      await m.query(
        `WITH c AS (${committed}), per_product AS (SELECT product_id, SUM(qty)::int AS qty FROM c GROUP BY product_id)
         INSERT INTO warehouse_inventory (warehouse_id, product_id, on_hand, reserved, version)
         SELECT $1, p.id, GREATEST(p.stock,0) + COALESCE(pp.qty,0), COALESCE(pp.qty,0), 1
           FROM products p LEFT JOIN per_product pp ON pp.product_id = p.id
          WHERE GREATEST(p.stock,0) + COALESCE(pp.qty,0) > 0`,
        [warehouse.id, UNSHIPPED],
      );
      await m.query(
        `INSERT INTO inventory_movements (warehouse_id, product_id, operation_id, type, on_hand_delta, reserved_delta, reason)
         SELECT warehouse_id, product_id, $2, 'opening', on_hand, 0, 'opening balance from products.stock'
           FROM warehouse_inventory WHERE warehouse_id = $1`,
        [warehouse.id, opId],
      );
      await m.query(
        `WITH c AS (${committed})
         INSERT INTO inventory_movements (warehouse_id, product_id, operation_id, order_id, type, on_hand_delta, reserved_delta, reason)
         SELECT $1, product_id, $3, order_id, 'reserve', 0, qty, 'opening balance: unshipped order' FROM c`,
        [warehouse.id, UNSHIPPED, opId],
      );
      await m.query(
        `UPDATE orders SET warehouse_id = $1, warehouse_label = $3, warehouse_city = $4
          WHERE warehouse_id IS NULL AND shipped_at IS NULL AND status::text = ANY($2::text[])`,
        [warehouse.id, UNSHIPPED, warehouse.name, warehouse.city],
      );
      const [{ attached }] = await m.query(
        `SELECT COUNT(*)::int AS attached FROM orders WHERE warehouse_id = $1`,
        [warehouse.id],
      );
      // Clamps the odd negative stock to 0; otherwise the same numbers as before.
      await m.query(
        `UPDATE products p SET stock = COALESCE((SELECT i.on_hand - i.reserved FROM warehouse_inventory i
            WHERE i.product_id = p.id AND i.warehouse_id = $1), 0)`,
        [warehouse.id],
      );
      const after: { total: string }[] = await m.query(`SELECT COALESCE(SUM(stock),0) AS total FROM products`);
      if (before[0].total !== after[0].total) throw new Error(`stock total changed ${before[0].total} -> ${after[0].total}`);
      this.logger.log(
        `opening balance into "${warehouse.name}": total stock ${after[0].total}, ${attached} unshipped orders attached`,
      );
      return 'done';
    });
  }
}
