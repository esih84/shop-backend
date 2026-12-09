import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * SnappPay instalment gateway.
 *
 * - `payments_gateway_enum`: `snapppay`.
 * - `payments.gateway_settled_at`: when the instalment gateway confirmed settle. SnappPay reverts
 *   a verified payment that is never settled, so the reconcile job looks for PAID SnappPay rows
 *   without it. Existing rows stay null; Torob Pay settles by itself and is never retried.
 *
 * The gateway stays off (no row in `integrations`) until switched on in the panel.
 */
export class SnappPayGateway1789200000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."payments_gateway_enum" ADD VALUE IF NOT EXISTS 'snapppay'`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD COLUMN "gateway_settled_at" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // A Postgres enum value cannot be dropped; `snapppay` stays in payments_gateway_enum unused.
    await queryRunner.query(`ALTER TABLE "payments" DROP COLUMN "gateway_settled_at"`);
  }
}
