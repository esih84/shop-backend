import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The admin's saved state of each third-party integration (Clarity, ...).
 * Which integrations exist is decided by integrations.definitions.ts; a row
 * only appears once the admin saves one, so the table starts empty.
 */
export class CreateIntegrations1788100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "integrations" (
        "key" character varying(64) NOT NULL,
        "enabled" boolean NOT NULL DEFAULT false,
        "config" jsonb NOT NULL DEFAULT '{}',
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_integrations_key" PRIMARY KEY ("key")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "integrations"`);
  }
}
