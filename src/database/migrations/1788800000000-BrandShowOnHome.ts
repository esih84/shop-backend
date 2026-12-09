import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * `brands.show_on_home`: which brands the home page's makers row lists. Off for every existing
 * brand, so the row stays empty (and hidden) until the admin picks brands in the panel.
 */
export class BrandShowOnHome1788800000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "brands" ADD COLUMN IF NOT EXISTS "show_on_home" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "brands" DROP COLUMN IF EXISTS "show_on_home"`);
  }
}
