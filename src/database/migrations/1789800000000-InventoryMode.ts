import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Warehouse inventory is switched on and off from the panel instead of `.env`:
 * - `inventory_mode`: a single row holding the switch. Seeded on only where the old env switch
 *   was on and its opening balance had already run; anywhere else the admin turns it on from
 *   the panel, which moves the stock in the same step.
 * - `inventory_movements`: switching moves an order's reservation in and out of the warehouses
 *   (`attach` / `detach`) once per switch, so those are kept unique per switch, not per order.
 */
export class InventoryMode1789800000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE IF NOT EXISTS inventory_mode (
        id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        enabled boolean NOT NULL DEFAULT false,
        updated_at timestamptz NOT NULL DEFAULT now(),
        updated_by uuid REFERENCES users ON DELETE SET NULL
      )`);
    const legacyOn = process.env.WAREHOUSE_INVENTORY_ENABLED === 'true';
    await q.query(
      `INSERT INTO inventory_mode (id, enabled)
       VALUES (1, $1::boolean AND EXISTS (SELECT 1 FROM warehouse_inventory))
       ON CONFLICT (id) DO NOTHING`,
      [legacyOn],
    );
    await q.query(`DROP INDEX IF EXISTS "movements_order_once"`);
    await q.query(
      `CREATE UNIQUE INDEX "movements_order_once" ON "inventory_movements" ("order_id", "product_id", "type")
        WHERE "order_id" IS NOT NULL AND "type" NOT IN ('order_adjust', 'attach', 'detach')`,
    );
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "movements_order_switch_once" ON "inventory_movements" ("order_id", "product_id", "operation_id")
        WHERE "type" IN ('attach', 'detach')`,
    );
  }
  async down(q: QueryRunner) {
    await q.query(`DROP INDEX IF EXISTS "movements_order_switch_once"`);
    await q.query(`DROP INDEX IF EXISTS "movements_order_once"`);
    await q.query(
      `CREATE UNIQUE INDEX "movements_order_once" ON "inventory_movements" ("order_id", "product_id", "type") WHERE "order_id" IS NOT NULL AND "type" <> 'order_adjust'`,
    );
    await q.query(`DROP TABLE IF EXISTS inventory_mode`);
  }
}
