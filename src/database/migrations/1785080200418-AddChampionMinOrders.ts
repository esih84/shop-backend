import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Makes the champion segment's order-count requirement tunable.
 *
 * It used to be a literal `>= 2` inside computeSegment and its SQL twin, which meant an
 * operator could raise the spend bar from the panel but not the "must be a repeat customer"
 * bar next to it.
 *
 * A separate migration rather than an edit to CreateRfmSettings: that migration creates the
 * table with IF NOT EXISTS, so on any database where it already ran, adding the column to
 * its CREATE statement would silently do nothing.
 *
 * The default 2 is the value the code had hardcoded, so no customer's segment changes.
 */
export class AddChampionMinOrders1785080200418 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "rfm_settings" ADD COLUMN IF NOT EXISTS "champion_min_orders" integer NOT NULL DEFAULT 2`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "rfm_settings" DROP COLUMN IF EXISTS "champion_min_orders"`,
    );
  }
}
