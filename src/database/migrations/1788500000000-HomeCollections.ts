import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Home collections: an admin-curated product list can be shown as a strip on the storefront
 * home page («نمایش در صفحه‌ی اصلی»), ordered among the other strips, with an optional line above
 * its title and its own "see all" text. The products inside a collection become ordered too.
 */
export class HomeCollections1788500000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "subtitle" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "show_on_home" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "home_order" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "collections" ADD COLUMN IF NOT EXISTS "view_all_label" character varying`,
    );
    await queryRunner.query(
      `ALTER TABLE "collection_products" ADD COLUMN IF NOT EXISTS "order" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_collections_home" ON "collections" ("is_active", "show_on_home", "home_order")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_collections_home"`);
    await queryRunner.query(`ALTER TABLE "collection_products" DROP COLUMN IF EXISTS "order"`);
    await queryRunner.query(`ALTER TABLE "collections" DROP COLUMN IF EXISTS "view_all_label"`);
    await queryRunner.query(`ALTER TABLE "collections" DROP COLUMN IF EXISTS "home_order"`);
    await queryRunner.query(`ALTER TABLE "collections" DROP COLUMN IF EXISTS "show_on_home"`);
    await queryRunner.query(`ALTER TABLE "collections" DROP COLUMN IF EXISTS "subtitle"`);
  }
}
