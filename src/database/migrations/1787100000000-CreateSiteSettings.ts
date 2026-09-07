import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Table behind the admin's site-settings page.
 *
 * Only the values an admin actually edited are stored — every other key falls
 * back to its default in `settings.definitions.ts`. That keeps the table tiny
 * and lets new settings ship without a data migration, so there is nothing to
 * seed here.
 */
export class CreateSiteSettings1787100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "site_settings" (
        "key" character varying(128) NOT NULL,
        "value" jsonb NOT NULL,
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_site_settings_key" PRIMARY KEY ("key")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "site_settings"`);
  }
}
