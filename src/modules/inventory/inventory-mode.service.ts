import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AuditLogService } from '../audit-log/audit-log.service';
import { OrderStatus } from '../orders/entities/order.entity';
import { ProductsService } from '../products/products.service';
import { DisableInventoryDto, EnableInventoryDto } from './inventory.dto';
import { Warehouse } from './inventory.entities';
import { INVENTORY_MODE_LOCK, setInventoryEnabled, warehousesAvailable } from './inventory-mode';
import { assertLocation } from './warehouse-location';

/** Orders that hold stock and have not left the building yet. (`order_items.product_id` is varchar, hence the casts.) */
const UNSHIPPED = [OrderStatus.AWAITING_PAYMENT, OrderStatus.PAID, OrderStatus.PROCESSING, OrderStatus.PACKED];
/** Orders of `o` in UNSHIPPED, with the status list passed as parameter `$n`. */
const unshipped = (n: number) => `o.shipped_at IS NULL AND o.status::text = ANY($${n}::text[])`;

/**
 * The panel's warehouse switch. Each direction moves the stock in one transaction, so the shop
 * is never half in one model and half in the other:
 *
 * - **On:** every warehouse starts empty, then the site's current stock and every unshipped order
 *   go to one warehouse (picked, or created on the spot when there is none). Site stock stays
 *   exactly as it was, or the whole switch is rolled back.
 * - **Off:** the site's stock becomes what one picked warehouse can still sell; what the other
 *   warehouses hold is no longer counted. Every warehouse is emptied (`closing` movements, so the
 *   ledger keeps the history) and unshipped orders leave their warehouse to be shipped or
 *   cancelled the single-stock way. Turning on again therefore starts from one warehouse too.
 *
 * Both take the mode lock exclusively; every transaction that moves stock takes it shared first
 * (`holdInventoryMode`), so none of them straddles a switch.
 */
@Injectable()
export class InventoryModeService implements OnApplicationBootstrap {
  private readonly logger = new Logger(InventoryModeService.name);
  constructor(private readonly db: DataSource, private readonly products: ProductsService, private readonly audit: AuditLogService) {}

  async onApplicationBootstrap() {
    try {
      const [row]: { enabled: boolean }[] = await this.db.query(`SELECT enabled FROM inventory_mode WHERE id = 1`);
      setInventoryEnabled(!!row?.enabled);
      if (row?.enabled && !warehousesAvailable()) {
        this.logger.warn('warehouse inventory is on but WAREHOUSES_FEATURE_ENABLED is not; the panel keeps the warehouses until they are switched off there');
      }
    } catch (e) {
      // Only before the migration has run; the shop then works on single stock.
      this.logger.error(`could not read the warehouse switch: ${e}`);
    }
  }

  async enable(actorId: string, dto: EnableInventoryDto) {
    if (!warehousesAvailable()) throw new ForbiddenException('WAREHOUSES_FEATURE_OFF');
    const result = await this.db.transaction(async (m) => {
      if (await this.lockSwitch(m)) throw new ConflictException('INVENTORY_ALREADY_ON');
      const warehouse = await this.target(m, dto);
      await m.query(`LOCK TABLE products, orders, warehouse_inventory IN SHARE ROW EXCLUSIVE MODE`);
      const [{ total: before }]: { total: string }[] = await m.query(
        `SELECT COALESCE(SUM(GREATEST(stock,0)),0)::bigint AS total FROM products`,
      );
      const op = randomUUID();
      // Normally already empty (switching off empties them); anything left is not counted.
      await this.empty(m, op, actorId);

      const committed = `
        SELECT o.id AS order_id, oi.product_id::uuid AS product_id, SUM(oi.quantity)::int AS qty
          FROM orders o JOIN order_items oi ON oi.order_id = o.id
         WHERE o.warehouse_id IS NULL AND ${unshipped(2)} AND oi.product_id IS NOT NULL
         GROUP BY o.id, oi.product_id`;
      // What unshipped orders took is still on the shelf, so it goes in as on hand and reserved.
      await m.query(
        `WITH c AS (${committed}), per_product AS (SELECT product_id, SUM(qty)::int AS qty FROM c GROUP BY product_id)
         INSERT INTO warehouse_inventory (warehouse_id, product_id, on_hand, reserved, version)
         SELECT $1, p.id, GREATEST(p.stock,0) + COALESCE(pp.qty,0), COALESCE(pp.qty,0), 1
           FROM products p LEFT JOIN per_product pp ON pp.product_id = p.id
          WHERE GREATEST(p.stock,0) + COALESCE(pp.qty,0) > 0
         ON CONFLICT (warehouse_id, product_id) DO UPDATE
            SET on_hand = EXCLUDED.on_hand, reserved = EXCLUDED.reserved, version = warehouse_inventory.version + 1`,
        [warehouse.id, UNSHIPPED],
      );
      await m.query(
        `INSERT INTO inventory_movements (warehouse_id, product_id, operation_id, actor_id, type, on_hand_delta, reserved_delta)
         SELECT warehouse_id, product_id, $2, $3, 'opening', on_hand, 0
           FROM warehouse_inventory WHERE warehouse_id = $1 AND on_hand > 0`,
        [warehouse.id, op, actorId],
      );
      await m.query(
        `WITH c AS (${committed})
         INSERT INTO inventory_movements (warehouse_id, product_id, operation_id, order_id, actor_id, type, on_hand_delta, reserved_delta)
         SELECT $1, product_id, $3, order_id, $4, 'attach', 0, qty FROM c`,
        [warehouse.id, UNSHIPPED, op, actorId],
      );
      const attached: unknown[] = await m.query(
        `UPDATE orders o SET warehouse_id = $1, warehouse_label = $3, warehouse_city = $4
          WHERE o.warehouse_id IS NULL AND ${unshipped(2)} RETURNING o.id`,
        [warehouse.id, UNSHIPPED, warehouse.name, warehouse.city],
      );
      // Clamps the odd negative stock to 0; otherwise the same numbers as before.
      await m.query(
        `UPDATE products p SET stock = COALESCE((SELECT i.on_hand - i.reserved FROM warehouse_inventory i
            WHERE i.product_id = p.id AND i.warehouse_id = $1), 0)`,
        [warehouse.id],
      );
      const [{ total: after }]: { total: string }[] = await m.query(`SELECT COALESCE(SUM(stock),0)::bigint AS total FROM products`);
      if (before !== after) throw new ConflictException(`STOCK_TOTAL_CHANGED`);
      await this.store(m, true, actorId);
      return { warehouse, stock: Number(after), orders: rowCount(attached) };
    });
    setInventoryEnabled(true);
    this.logger.log(`warehouse inventory on: ${result.stock} units and ${result.orders} unshipped orders into "${result.warehouse.name}"`);
    this.audit.record({
      action: 'inventory.enable', entityType: 'warehouse', entityId: result.warehouse.id, entityLabel: result.warehouse.name,
      meta: { stock: result.stock, orders: result.orders, created: !dto.warehouseId },
    });
    await this.refreshProducts();
    return { enabled: true, warehouseId: result.warehouse.id, warehouseName: result.warehouse.name, stock: result.stock, orders: result.orders };
  }

  async disable(actorId: string, dto: DisableInventoryDto) {
    const result = await this.db.transaction(async (m) => {
      if (!(await this.lockSwitch(m))) throw new ConflictException('INVENTORY_ALREADY_OFF');
      const warehouse = await this.target(m, dto);
      await m.query(`LOCK TABLE products, orders, warehouse_inventory IN SHARE ROW EXCLUSIVE MODE`);
      const [{ kept, dropped }]: { kept: string; dropped: string }[] = await m.query(
        `SELECT COALESCE(SUM(on_hand - reserved) FILTER (WHERE warehouse_id = $1),0)::bigint AS kept,
                COALESCE(SUM(on_hand - reserved) FILTER (WHERE warehouse_id <> $1),0)::bigint AS dropped
           FROM warehouse_inventory`,
        [warehouse.id],
      );
      await m.query(
        `UPDATE products p SET stock = COALESCE((SELECT i.on_hand - i.reserved FROM warehouse_inventory i
            WHERE i.product_id = p.id AND i.warehouse_id = $1), 0)`,
        [warehouse.id],
      );
      const op = randomUUID();
      // Unshipped orders give their reservation back first, so emptying leaves nothing reserved.
      await m.query(
        `INSERT INTO inventory_movements (warehouse_id, product_id, operation_id, order_id, actor_id, type, on_hand_delta, reserved_delta)
         SELECT o.warehouse_id, oi.product_id::uuid, $1, o.id, $3, 'detach', 0, -SUM(oi.quantity)::int
           FROM orders o JOIN order_items oi ON oi.order_id = o.id
          WHERE o.warehouse_id IS NOT NULL AND ${unshipped(2)} AND oi.product_id IS NOT NULL
          GROUP BY o.warehouse_id, o.id, oi.product_id`,
        [op, UNSHIPPED, actorId],
      );
      await this.empty(m, op, actorId);
      const detached: unknown[] = await m.query(
        `UPDATE orders o SET warehouse_id = NULL WHERE o.warehouse_id IS NOT NULL AND ${unshipped(1)} RETURNING o.id`,
        [UNSHIPPED],
      );
      // A warehouse picked in a cart would otherwise be sent with the next checkout.
      await m.query(`UPDATE carts SET warehouse_id = NULL WHERE warehouse_id IS NOT NULL`);
      await this.store(m, false, actorId);
      return { warehouse, stock: Number(kept), dropped: Number(dropped), orders: rowCount(detached) };
    });
    setInventoryEnabled(false);
    this.logger.log(`warehouse inventory off: site stock from "${result.warehouse.name}" (${result.stock}), ${result.dropped} units elsewhere no longer counted`);
    this.audit.record({
      action: 'inventory.disable', entityType: 'warehouse', entityId: result.warehouse.id, entityLabel: result.warehouse.name,
      meta: { stock: result.stock, dropped: result.dropped, orders: result.orders },
    });
    await this.refreshProducts();
    return { enabled: false, warehouseId: result.warehouse.id, warehouseName: result.warehouse.name, stock: result.stock, dropped: result.dropped, orders: result.orders };
  }

  /** Takes the mode lock exclusively and returns the switch as stored. */
  private async lockSwitch(m: EntityManager) {
    await m.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [INVENTORY_MODE_LOCK]);
    const [row]: { enabled: boolean }[] = await m.query(`SELECT enabled FROM inventory_mode WHERE id = 1 FOR UPDATE`);
    if (!row) throw new ConflictException('INVENTORY_MODE_MISSING');
    return row.enabled;
  }

  /** The active warehouse the switch keeps, or a new one when switching on with none to pick. */
  private async target(m: EntityManager, dto: EnableInventoryDto | DisableInventoryDto) {
    if (dto.warehouseId) {
      const w = await m.findOne(Warehouse, { where: { id: dto.warehouseId }, lock: { mode: 'pessimistic_write' } });
      if (!w || !w.active) throw new BadRequestException('WAREHOUSE_UNAVAILABLE');
      return w;
    }
    const fresh = 'warehouse' in dto ? dto.warehouse : undefined;
    if (!fresh) throw new BadRequestException('WAREHOUSE_REQUIRED');
    assertLocation(fresh.province, fresh.city);
    return m.save(Warehouse, m.create(Warehouse, { name: fresh.name.trim(), province: fresh.province, city: fresh.city, active: true, sortOrder: 0, serviceCities: [] }));
  }

  /**
   * Sets every warehouse row to zero, writing what it held to the ledger as `closing`. The
   * switch's movements carry no reason: their type already says what happened.
   */
  private async empty(m: EntityManager, op: string, actorId: string) {
    await m.query(
      `WITH back AS (SELECT warehouse_id, product_id, -SUM(reserved_delta)::int AS qty FROM inventory_movements
                      WHERE operation_id = $1 AND type = 'detach' GROUP BY warehouse_id, product_id)
       INSERT INTO inventory_movements (warehouse_id, product_id, operation_id, actor_id, type, on_hand_delta, reserved_delta)
       SELECT i.warehouse_id, i.product_id, $1, $2, 'closing', -i.on_hand, -(i.reserved - COALESCE(b.qty,0))
         FROM warehouse_inventory i LEFT JOIN back b ON b.warehouse_id = i.warehouse_id AND b.product_id = i.product_id
        WHERE i.on_hand <> 0 OR i.reserved <> COALESCE(b.qty,0)`,
      [op, actorId],
    );
    await m.query(
      `UPDATE warehouse_inventory SET on_hand = 0, reserved = 0, version = version + 1 WHERE on_hand <> 0 OR reserved <> 0`,
    );
  }

  private async store(m: EntityManager, enabled: boolean, actorId: string) {
    await m.query(`UPDATE inventory_mode SET enabled = $1, updated_at = now(), updated_by = $2 WHERE id = 1`, [enabled, actorId]);
  }

  /** Product pages show stock levels per warehouse while it is on, and none while it is off. */
  private async refreshProducts() {
    try {
      const rows: { id: string }[] = await this.db.query(`SELECT id FROM products`);
      await this.products.invalidateProductsById(rows.map((r) => r.id));
    } catch (e) {
      this.logger.warn(`product cache refresh after the switch failed: ${e}`);
    }
  }
}

/** `UPDATE … RETURNING` comes back as [rows, count] from the pg driver through TypeORM. */
function rowCount(result: unknown[]) {
  return Array.isArray(result[0]) ? (result[0] as unknown[]).length : result.length;
}
