import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The four loyalty tiers. These are reference data the loyalty flow reads on
 * every purchase (tier lookup by points/spend), not sample data, so they have to
 * exist in production — previously they were only created by the optional
 * dev seed script and the production database has none.
 *
 * loyalty_tiers.slug is unique, so ON CONFLICT makes re-runs and partially
 * populated databases safe. Existing rows are left untouched: an operator may
 * have tuned the thresholds and a migration must not overwrite that.
 */
export class SeedLoyaltyTiers1785080197763 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO loyalty_tiers
        (name, slug, min_points, min_spent, discount_percentage, free_shipping_threshold, benefits_json, "order")
      VALUES
        ('Bronze',   'bronze',       0,        0,  0, NULL,   '{}'::jsonb, 0),
        ('Silver',   'silver',     500,   500000,  3, 300000, '{}'::jsonb, 1),
        ('Gold',     'gold',      2000,  2000000,  5, 200000, '{}'::jsonb, 2),
        ('Platinum', 'platinum', 10000, 10000000, 10, 0,      '{}'::jsonb, 3)
      ON CONFLICT (slug) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // user_loyalty.tier_id references these rows; clear the pointers first so the
    // revert cannot fail on the foreign key.
    await queryRunner.query(
      `UPDATE user_loyalty SET tier_id = NULL
        WHERE tier_id IN (SELECT id FROM loyalty_tiers WHERE slug IN ('bronze','silver','gold','platinum'))`,
    );
    await queryRunner.query(
      `DELETE FROM loyalty_tiers WHERE slug IN ('bronze','silver','gold','platinum')`,
    );
  }
}
