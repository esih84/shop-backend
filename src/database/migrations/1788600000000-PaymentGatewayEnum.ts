import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * `payments.gateway` becomes a Postgres enum (zarinpal / torobpay / offline) instead of free
 * text, like `status` and `source` already are.
 *
 * The column is converted in place (`USING`), not dropped and re-added as a generated migration
 * would, so every existing row keeps its value. Rows written so far only ever hold `zarinpal` or
 * `offline`; any other value makes the cast fail and the whole migration roll back untouched.
 */
export class PaymentGatewayEnum1788600000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."payments_gateway_enum" AS ENUM('zarinpal', 'torobpay', 'offline')`,
    );
    // The varchar default cannot be cast along with the column, so it is set again afterwards.
    await queryRunner.query(`ALTER TABLE "payments" ALTER COLUMN "gateway" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "payments" ALTER COLUMN "gateway" TYPE "public"."payments_gateway_enum" USING "gateway"::"public"."payments_gateway_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ALTER COLUMN "gateway" SET DEFAULT 'zarinpal'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "payments" ALTER COLUMN "gateway" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "payments" ALTER COLUMN "gateway" TYPE character varying USING "gateway"::text`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ALTER COLUMN "gateway" SET DEFAULT 'zarinpal'`,
    );
    await queryRunner.query(`DROP TYPE "public"."payments_gateway_enum"`);
  }
}
