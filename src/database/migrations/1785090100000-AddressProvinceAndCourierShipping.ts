import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the province to saved addresses and a `courier` shipping method.
 *
 * `province` is nullable because addresses saved before the province picker
 * existed only carry a city; they are backfilled the next time they are edited.
 *
 * The enum value is added by swapping the type rather than `ALTER TYPE ... ADD
 * VALUE`, because TypeORM runs each migration inside a transaction.
 */
export class AddressProvinceAndCourierShipping1785090100000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "addresses" ADD "province" character varying`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."orders_shipping_method_enum" RENAME TO "orders_shipping_method_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."orders_shipping_method_enum" AS ENUM('tipax', 'post', 'courier')`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ALTER COLUMN "shipping_method" TYPE "public"."orders_shipping_method_enum" USING "shipping_method"::text::"public"."orders_shipping_method_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."orders_shipping_method_enum_old"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // The old enum has no 'courier', so those orders lose their shipping method.
    await queryRunner.query(
      `UPDATE "orders" SET "shipping_method" = NULL WHERE "shipping_method" = 'courier'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."orders_shipping_method_enum" RENAME TO "orders_shipping_method_enum_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."orders_shipping_method_enum" AS ENUM('tipax', 'post')`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ALTER COLUMN "shipping_method" TYPE "public"."orders_shipping_method_enum" USING "shipping_method"::text::"public"."orders_shipping_method_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."orders_shipping_method_enum_old"`,
    );
    await queryRunner.query(`ALTER TABLE "addresses" DROP COLUMN "province"`);
  }
}
