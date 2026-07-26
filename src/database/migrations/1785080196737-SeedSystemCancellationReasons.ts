import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Built-in cancellation reasons the cancel flow depends on (the auto-cancel job
 * resolves 'non-payment' by slug). Previously seeded from
 * CancellationReasonsService.onModuleInit on every boot.
 *
 * cancellation_reasons.slug carries a unique index, so ON CONFLICT makes this
 * safe on databases where the rows already exist.
 */
export class SeedSystemCancellationReasons1785080196737
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO cancellation_reasons (label, slug, "order", is_active, is_system)
      VALUES ('عدم پرداخت', 'non-payment', 0, true, true),
             ('نبود محصول', 'product-unavailable', 1, true, true)
      ON CONFLICT (slug) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Only the system rows this migration owns; operator-created reasons stay.
    await queryRunner.query(
      `DELETE FROM cancellation_reasons WHERE slug IN ('non-payment', 'product-unavailable') AND is_system = true`,
    );
  }
}
