import { MigrationInterface, QueryRunner } from 'typeorm';

export class WarehouseInventory1789400000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TYPE users_role_enum ADD VALUE IF NOT EXISTS 'staff';
      CREATE TABLE warehouses (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), name varchar NOT NULL, city varchar NOT NULL, province varchar NOT NULL, active boolean NOT NULL DEFAULT true, sort_order integer NOT NULL DEFAULT 0);
      CREATE TABLE warehouse_inventory (warehouse_id uuid REFERENCES warehouses NOT NULL, product_id uuid REFERENCES products NOT NULL, on_hand integer NOT NULL DEFAULT 0, reserved integer NOT NULL DEFAULT 0, version integer NOT NULL DEFAULT 0, PRIMARY KEY (warehouse_id, product_id), CHECK(on_hand >= reserved AND reserved >= 0));
      CREATE INDEX warehouse_inventory_product ON warehouse_inventory(product_id);
      CREATE TABLE user_permission_grants (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), user_id uuid REFERENCES users ON DELETE CASCADE NOT NULL, permission varchar NOT NULL, warehouse_id uuid REFERENCES warehouses);
      CREATE UNIQUE INDEX permission_shop ON user_permission_grants(user_id, permission) WHERE warehouse_id IS NULL;
      CREATE UNIQUE INDEX permission_warehouse ON user_permission_grants(user_id, permission, warehouse_id) WHERE warehouse_id IS NOT NULL;
      ALTER TABLE carts ADD COLUMN warehouse_id uuid REFERENCES warehouses;
      ALTER TABLE orders ADD COLUMN warehouse_id uuid REFERENCES warehouses, ADD COLUMN warehouse_label varchar, ADD COLUMN warehouse_city varchar, ADD COLUMN shipped_at timestamptz, ADD COLUMN shipped_by uuid REFERENCES users, ADD COLUMN tracking_code varchar;
      CREATE INDEX orders_origin ON orders(warehouse_id,id);
      CREATE TABLE inventory_movements (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), warehouse_id uuid REFERENCES warehouses NOT NULL, product_id uuid REFERENCES products NOT NULL, operation_id uuid NOT NULL, order_id uuid REFERENCES orders, actor_id uuid REFERENCES users, type varchar NOT NULL, on_hand_delta integer NOT NULL, reserved_delta integer NOT NULL, reason varchar, fingerprint varchar, result jsonb, created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX movements_by_warehouse ON inventory_movements(warehouse_id, id);
      CREATE UNIQUE INDEX movements_once ON inventory_movements(actor_id,operation_id) WHERE fingerprint IS NOT NULL;
      CREATE UNIQUE INDEX movements_order_once ON inventory_movements(order_id, product_id, type) WHERE order_id IS NOT NULL;`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP TABLE inventory_movements; ALTER TABLE orders DROP COLUMN tracking_code, DROP COLUMN shipped_by, DROP COLUMN shipped_at, DROP COLUMN warehouse_city, DROP COLUMN warehouse_label, DROP COLUMN warehouse_id;
      ALTER TABLE carts DROP COLUMN warehouse_id; DROP TABLE user_permission_grants, warehouse_inventory, warehouses;`);
    // PostgreSQL enum labels are intentionally retained on rollback.
  }
}
