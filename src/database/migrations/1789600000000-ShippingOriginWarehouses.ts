import { MigrationInterface, QueryRunner } from 'typeorm';

/** Shipping methods can be limited to the warehouses they ship from (empty = any). */
export class ShippingOriginWarehouses1789600000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      `ALTER TABLE shipping_methods ADD COLUMN IF NOT EXISTS origin_warehouse_ids jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE shipping_methods DROP COLUMN IF EXISTS origin_warehouse_ids`);
  }
}
