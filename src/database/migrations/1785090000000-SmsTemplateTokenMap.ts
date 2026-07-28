import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Adds a configurable token mapping to SMS templates and relaxes the legacy
 * free-text columns. Transactional templates now send via Kavenegar Lookup and
 * carry a `token_map` (which order/user field feeds each token slot) instead of a
 * required name/body, so those two columns become nullable.
 */
export class SmsTemplateTokenMap1785090000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sms_templates" ADD "token_map" jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "sms_templates" ALTER COLUMN "body" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "sms_templates" ALTER COLUMN "name" DROP NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Restore NOT NULL only if no rows violate it; backfill empties first so the
    // constraint can be re-applied without failing.
    await queryRunner.query(
      `UPDATE "sms_templates" SET "name" = '' WHERE "name" IS NULL`,
    );
    await queryRunner.query(
      `UPDATE "sms_templates" SET "body" = '' WHERE "body" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "sms_templates" ALTER COLUMN "name" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "sms_templates" ALTER COLUMN "body" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "sms_templates" DROP COLUMN "token_map"`,
    );
  }
}
