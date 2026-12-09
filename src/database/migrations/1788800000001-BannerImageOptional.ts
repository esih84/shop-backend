import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * `banners.image_url` becomes optional: a banner without a picture is drawn from its texts by
 * the Jesima campaign board and skipped by the PetMeal storefront. Existing rows keep their
 * pictures.
 */
export class BannerImageOptional1788800000001 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "banners" ALTER COLUMN "image_url" DROP NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Rows without a picture cannot satisfy NOT NULL again; they get an empty address instead.
    await queryRunner.query(`UPDATE "banners" SET "image_url" = '' WHERE "image_url" IS NULL`);
    await queryRunner.query(`ALTER TABLE "banners" ALTER COLUMN "image_url" SET NOT NULL`);
  }
}
