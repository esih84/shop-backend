import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Moves shipping methods out of the code and into the database so the admin can
 * define them, hide them, and scope them to specific cities.
 *
 * Three things happen here:
 *  1. The `shipping_methods` table is created and seeded with the three methods
 *     that used to be hardcoded (tipax, post, and the Mashhad-only courier).
 *  2. `orders.shipping_method` stops being a Postgres enum and becomes a plain
 *     varchar holding the slug — an admin-defined method cannot be an enum value.
 *     Existing values are preserved verbatim by the cast.
 *  3. `orders.shipping_method_label` is added and backfilled, so past orders keep
 *     showing a readable label even after a method is renamed or deleted.
 */
export class ShippingMethodsTable1787000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "shipping_methods" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "label" character varying NOT NULL,
        "slug" character varying NOT NULL,
        "description" character varying,
        "is_active" boolean NOT NULL DEFAULT true,
        "cities" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "replaces_global" boolean NOT NULL DEFAULT false,
        "order" integer NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_shipping_methods_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_shipping_methods_slug" ON "shipping_methods" ("slug")`,
    );

    // The methods that were hardcoded in the checkout page until now. The courier
    // keeps its Mashhad-only behaviour through cities + replaces_global.
    await queryRunner.query(`
      INSERT INTO "shipping_methods" ("label", "slug", "description", "cities", "replaces_global", "order")
      VALUES
        ('تیپاکس', 'tipax', 'پس‌کرایه (هزینه هنگام تحویل)', '[]'::jsonb, false, 0),
        ('پست', 'post', 'پس‌کرایه (هزینه هنگام تحویل)', '[]'::jsonb, false, 1),
        ('پیک (ویژه مشهد)', 'courier', 'ارسال با پیک ویژه‌ی شهر مشهد', '["مشهد"]'::jsonb, true, 2)
      ON CONFLICT ("slug") DO NOTHING
    `);

    await queryRunner.query(
      `ALTER TABLE "orders" ALTER COLUMN "shipping_method" TYPE character varying USING "shipping_method"::text`,
    );
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."orders_shipping_method_enum"`,
    );

    await queryRunner.query(
      `ALTER TABLE "orders" ADD "shipping_method_label" character varying`,
    );
    await queryRunner.query(`
      UPDATE "orders" o
      SET "shipping_method_label" = m."label"
      FROM "shipping_methods" m
      WHERE o."shipping_method" = m."slug"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN "shipping_method_label"`,
    );

    // The enum only ever held these three values; anything the admin added since
    // has no enum member to go back to and loses its shipping method.
    await queryRunner.query(
      `UPDATE "orders" SET "shipping_method" = NULL WHERE "shipping_method" IS NOT NULL AND "shipping_method" NOT IN ('tipax', 'post', 'courier')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."orders_shipping_method_enum" AS ENUM('tipax', 'post', 'courier')`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ALTER COLUMN "shipping_method" TYPE "public"."orders_shipping_method_enum" USING "shipping_method"::text::"public"."orders_shipping_method_enum"`,
    );

    await queryRunner.query(`DROP INDEX "public"."IDX_shipping_methods_slug"`);
    await queryRunner.query(`DROP TABLE "shipping_methods"`);
  }
}
