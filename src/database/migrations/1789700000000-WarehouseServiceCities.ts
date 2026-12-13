import { MigrationInterface, QueryRunner } from 'typeorm';

/** The cities a warehouse ships to (empty = every city). */
export class WarehouseServiceCities1789700000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      `ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS service_cities jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE warehouses DROP COLUMN IF EXISTS service_cities`);
  }
}
