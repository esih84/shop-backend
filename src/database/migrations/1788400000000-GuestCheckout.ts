import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Guest checkout: an order placed on the storefront without signing in is marked
 * `orders.source = 'guest'`, so the gateway sends its payer back to the public payment page
 * (`/p/<token>`) instead of the signed-in order page, and the panel can tell these orders apart.
 */
export class GuestCheckout1788400000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."orders_source_enum" ADD VALUE IF NOT EXISTS 'guest'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Postgres cannot drop a single enum value, so the type is rebuilt without it. Guest orders
    // fall back to plain storefront orders — they were placed on the storefront after all.
    await queryRunner.query(
      `UPDATE "orders" SET "source" = 'storefront' WHERE "source" = 'guest'`,
    );
    await queryRunner.query(`ALTER TABLE "orders" ALTER COLUMN "source" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TYPE "public"."orders_source_enum" RENAME TO "orders_source_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."orders_source_enum" AS ENUM('storefront', 'admin')`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ALTER COLUMN "source" TYPE "public"."orders_source_enum" USING "source"::text::"public"."orders_source_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ALTER COLUMN "source" SET DEFAULT 'storefront'`,
    );
    await queryRunner.query(`DROP TYPE "public"."orders_source_enum_old"`);
  }
}
