import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The rfm_settings table plus its one and only row.
 *
 * The thresholds used to be the hardcoded DEFAULT_THRESHOLDS constant; they now live in the
 * database so an operator can tune them from the panel. The row is seeded with exactly the
 * old constant values, so running this migration changes no customer's segment.
 *
 * The id is fixed (see RFM_SETTINGS_ID) instead of generated: the table is a singleton, and
 * a constant primary key makes that true by construction rather than by convention. ON
 * CONFLICT keeps re-runs and partially populated databases safe, and leaves an operator's
 * already-tuned values untouched.
 *
 * The index on last_purchase_at backs the customer list's `ORDER BY last_purchase_at DESC
 * NULLS LAST` — previously a full sort of the users table on every page of the panel.
 */
export class CreateRfmSettings1785080199912 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "rfm_settings" (
        "id" uuid NOT NULL,
        "champion_min_spent" numeric(12,2) NOT NULL DEFAULT '5000000',
        "at_risk_days" integer NOT NULL DEFAULT 60,
        "lost_days" integer NOT NULL DEFAULT 120,
        "loyal_min_orders" integer NOT NULL DEFAULT 3,
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_rfm_settings" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      INSERT INTO "rfm_settings"
        ("id", "champion_min_spent", "at_risk_days", "lost_days", "loyal_min_orders")
      VALUES
        ('00000000-0000-0000-0000-000000000001', 5000000, 60, 120, 3)
      ON CONFLICT ("id") DO NOTHING
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_users_last_purchase_at" ON "users" ("last_purchase_at" DESC NULLS LAST)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_users_last_purchase_at"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "rfm_settings"`);
  }
}
