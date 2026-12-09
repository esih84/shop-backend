import { MigrationInterface, QueryRunner } from 'typeorm';

export class DefaultRelatedCollection1789300000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "collections" ADD COLUMN "is_related_default" boolean NOT NULL DEFAULT false');
    await queryRunner.query('CREATE UNIQUE INDEX "uq_collections_related_default" ON "collections" ("is_related_default") WHERE is_related_default = true');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "uq_collections_related_default"');
    await queryRunner.query('ALTER TABLE "collections" DROP COLUMN "is_related_default"');
  }
}
