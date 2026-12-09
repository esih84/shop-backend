import { MigrationInterface, QueryRunner } from "typeorm";

const ENUM_TYPES = ["orders_status_enum", "sms_templates_order_status_enum"];

/**
 * Order status changes:
 * - `awaiting_payment` is renamed to `awaitingpayment`. RENAME VALUE rewrites existing rows and
 *   column defaults in place, so only the jsonb activity log needs a manual rewrite.
 * - New `packed` status (packed but not yet handed to the courier), placed after `processing`.
 */
export class OrderStatusPackedAndRename1787700000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const type of ENUM_TYPES) {
      await queryRunner.query(
        `ALTER TYPE "public"."${type}" RENAME VALUE 'awaiting_payment' TO 'awaitingpayment'`,
      );
      await queryRunner.query(
        `ALTER TYPE "public"."${type}" ADD VALUE IF NOT EXISTS 'packed' AFTER 'processing'`,
      );
    }
    await queryRunner.query(`
      UPDATE "admin_activity_logs"
      SET "changes" = replace("changes"::text, '"awaiting_payment"', '"awaitingpayment"')::jsonb
      WHERE "changes"::text LIKE '%"awaiting_payment"%'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Postgres cannot drop an enum value: `packed` stays in the types, unused.
    await queryRunner.query(
      `UPDATE "orders" SET "status" = 'processing' WHERE "status" = 'packed'`,
    );
    await queryRunner.query(
      `UPDATE "sms_templates" SET "order_status" = 'processing' WHERE "order_status" = 'packed'`,
    );
    for (const type of ENUM_TYPES) {
      await queryRunner.query(
        `ALTER TYPE "public"."${type}" RENAME VALUE 'awaitingpayment' TO 'awaiting_payment'`,
      );
    }
    await queryRunner.query(`
      UPDATE "admin_activity_logs"
      SET "changes" = replace("changes"::text, '"awaitingpayment"', '"awaiting_payment"')::jsonb
      WHERE "changes"::text LIKE '%"awaitingpayment"%'
    `);
  }
}
