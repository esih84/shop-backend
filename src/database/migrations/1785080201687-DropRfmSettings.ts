import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Drops the rfm_settings singleton. Its five numbers only ever tuned the fixed condition
 * tree that CreateRfmSegments replaces — every one of them is now expressible as a bound on
 * an individual segment row.
 *
 * The CreateRfmSettings/AddChampionMinOrders migrations are deliberately left in place: on a
 * database where they already ran, this drop cleans up after them, and on one where they
 * have not, they create the table and this immediately removes it. Both paths end correctly.
 */
export class DropRfmSettings1785080201687 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "rfm_settings"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Recreated empty-but-seeded, matching what CreateRfmSettings + AddChampionMinOrders
    // produced, so a revert lands on the schema those migrations describe.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "rfm_settings" (
        "id" uuid NOT NULL,
        "champion_min_spent" numeric(12,2) NOT NULL DEFAULT '5000000',
        "champion_min_orders" integer NOT NULL DEFAULT 2,
        "at_risk_days" integer NOT NULL DEFAULT 60,
        "lost_days" integer NOT NULL DEFAULT 120,
        "loyal_min_orders" integer NOT NULL DEFAULT 3,
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_rfm_settings" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      INSERT INTO "rfm_settings" ("id") VALUES ('00000000-0000-0000-0000-000000000001')
      ON CONFLICT ("id") DO NOTHING
    `);
  }
}
