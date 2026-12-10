import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Editing the lines of a placed order.
 *
 * - `order_revisions`: one row per edit (who, what changed, how the money was settled).
 * - `orders.edited_at` / `orders.balance_due`: the "edited" chip without a join, and what a
 *   paid order still owes after an edit raised its total.
 * - `payments.purpose`: a payment of that balance, told apart from the order's own payment.
 * - `inventory_movements`: an edit moves the reservation of a product more than once per order,
 *   so the one-per-order guard no longer covers `order_adjust` movements; those are kept unique
 *   per edit (operation) instead.
 * - `sms_templates_event_enum`: the "your order was edited" SMS.
 *
 * Every new column has a constant default, so none of it rewrites the existing tables.
 */
export class OrderEdits1789500000000 implements MigrationInterface {
  name = 'OrderEdits1789500000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE TYPE "public"."order_revisions_settlement_enum" AS ENUM ('none', 'wallet_refund', 'manual_refund', 'payment_link', 'offline_payment', 'absorbed')`,
    );
    await q.query(`CREATE TABLE "order_revisions" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "order_id" uuid NOT NULL,
      "actor_id" uuid,
      "lines" jsonb NOT NULL,
      "total_before" numeric(12,2) NOT NULL,
      "total_after" numeric(12,2) NOT NULL,
      "discount_before" numeric(12,2) NOT NULL,
      "discount_after" numeric(12,2) NOT NULL,
      "settlement" "public"."order_revisions_settlement_enum" NOT NULL,
      "settlement_amount" numeric(12,2) NOT NULL DEFAULT 0,
      "customer_reason" text NOT NULL,
      "internal_note" text,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_order_revisions" PRIMARY KEY ("id")
    )`);
    // Named as TypeORM names them, so `migration:check` sees no drift here.
    await q.query(
      `ALTER TABLE "order_revisions" ADD CONSTRAINT "FK_e044f9614dfa97c0524cfaf612c" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await q.query(
      `ALTER TABLE "order_revisions" ADD CONSTRAINT "FK_cecd7c7fec8dd9ac239d016e6bd" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await q.query(
      `CREATE INDEX "IDX_order_revisions_order" ON "order_revisions" ("order_id", "created_at")`,
    );

    await q.query(
      `ALTER TABLE "orders" ADD "edited_at" TIMESTAMP WITH TIME ZONE, ADD "balance_due" numeric(12,2) NOT NULL DEFAULT 0`,
    );
    await q.query(
      `ALTER TABLE "payments" ADD "purpose" character varying(16) NOT NULL DEFAULT 'order'`,
    );

    await q.query(`DROP INDEX IF EXISTS "movements_order_once"`);
    await q.query(
      `CREATE UNIQUE INDEX "movements_order_once" ON "inventory_movements" ("order_id", "product_id", "type") WHERE "order_id" IS NOT NULL AND "type" <> 'order_adjust'`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "movements_order_adjust_once" ON "inventory_movements" ("order_id", "product_id", "operation_id") WHERE "type" = 'order_adjust'`,
    );

    await q.query(
      `ALTER TYPE "public"."sms_templates_event_enum" ADD VALUE IF NOT EXISTS 'order_edited'`,
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM "sms_templates" WHERE "event" = 'order_edited'`);
    await q.query(`DROP INDEX IF EXISTS "movements_order_adjust_once"`);
    // The ledger is never deleted from, so `order_adjust` rows stay outside the restored guard.
    await q.query(`DROP INDEX IF EXISTS "movements_order_once"`);
    await q.query(
      `CREATE UNIQUE INDEX "movements_order_once" ON "inventory_movements" ("order_id", "product_id", "type") WHERE "order_id" IS NOT NULL AND "type" <> 'order_adjust'`,
    );
    await q.query(`ALTER TABLE "payments" DROP COLUMN "purpose"`);
    await q.query(`ALTER TABLE "orders" DROP COLUMN "balance_due", DROP COLUMN "edited_at"`);
    await q.query(`DROP TABLE "order_revisions"`);
    await q.query(`DROP TYPE "public"."order_revisions_settlement_enum"`);
    // PostgreSQL enum labels ('order_edited') are intentionally retained on rollback.
  }
}
