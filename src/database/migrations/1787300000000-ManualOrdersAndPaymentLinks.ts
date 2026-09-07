import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Admin-placed orders and shareable payment links.
 *
 * `orders.source` separates an order the customer placed from one an admin typed in for them;
 * `payment_link_token` is the unguessable key of the public payment page, so a customer (even a
 * brand-new one who has never logged in) can pay without an account. On the payment side,
 * `payments.source` records how the transaction was started — the storefront checkout, a shared
 * link, or an offline payment (cash / card transfer) the admin recorded by hand.
 *
 * Everything is nullable or defaulted: existing orders and payments keep behaving exactly as
 * they did, as storefront-sourced rows with no link.
 */
export class ManualOrdersAndPaymentLinks1787300000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."orders_source_enum" AS ENUM('storefront', 'admin')`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "source" "public"."orders_source_enum" NOT NULL DEFAULT 'storefront'`,
    );
    await queryRunner.query(`ALTER TABLE "orders" ADD "created_by_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_orders_created_by" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(`ALTER TABLE "orders" ADD "admin_note" text`);
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "payment_link_token" character varying`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_orders_payment_link_token" ON "orders" ("payment_link_token")`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "payment_link_expires_at" TIMESTAMP WITH TIME ZONE`,
    );

    await queryRunner.query(
      `CREATE TYPE "public"."payments_source_enum" AS ENUM('storefront', 'link', 'offline')`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD "source" "public"."payments_source_enum" NOT NULL DEFAULT 'storefront'`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."payments_method_enum" AS ENUM('cash', 'card_transfer', 'pos')`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD "method" "public"."payments_method_enum"`,
    );
    await queryRunner.query(`ALTER TABLE "payments" ADD "note" text`);
    await queryRunner.query(`ALTER TABLE "payments" ADD "created_by_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "payments" ADD CONSTRAINT "FK_payments_created_by" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL`,
    );

    // The SMS template that carries a payment link is a new kind of transactional message.
    // Postgres allows adding an enum value inside a transaction as long as nothing uses it in
    // that same transaction — which is why no template row is seeded here.
    await queryRunner.query(
      `ALTER TYPE "public"."sms_templates_event_enum" ADD VALUE IF NOT EXISTS 'payment_link'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // An enum value cannot be dropped; the type has to be rebuilt without it, which means any
    // template using it goes too.
    await queryRunner.query(
      `DELETE FROM "sms_templates" WHERE "event" = 'payment_link'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."sms_templates_event_enum" RENAME TO "sms_templates_event_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."sms_templates_event_enum" AS ENUM('purchase_paid', 'order_status', 'promotional')`,
    );
    await queryRunner.query(
      `ALTER TABLE "sms_templates" ALTER COLUMN "event" TYPE "public"."sms_templates_event_enum" USING "event"::text::"public"."sms_templates_event_enum"`,
    );
    await queryRunner.query(`DROP TYPE "public"."sms_templates_event_enum_old"`);

    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "FK_payments_created_by"`,
    );
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "created_by_id"`);
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "note"`);
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "method"`);
    await queryRunner.query(`DROP TYPE "public"."payments_method_enum"`);
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "source"`);
    await queryRunner.query(`DROP TYPE "public"."payments_source_enum"`);

    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN "payment_link_expires_at"`,
    );
    await queryRunner.query(`DROP INDEX "public"."UQ_orders_payment_link_token"`);
    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN "payment_link_token"`,
    );
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "admin_note"`);
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_orders_created_by"`,
    );
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "created_by_id"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_orders_source"`);
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "source"`);
    await queryRunner.query(`DROP TYPE "public"."orders_source_enum"`);
  }
}
