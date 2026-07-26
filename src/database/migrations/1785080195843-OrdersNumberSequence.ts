import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Owns the sequence behind Order.orderNumber. This used to be created by
 * OrdersService.onModuleInit on every boot; schema objects belong here so the
 * database is fully described by the migration history.
 *
 * Existing databases already have the sequence at its current value, so
 * IF NOT EXISTS keeps its counter intact.
 */
export class OrdersNumberSequence1785080195843 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE SEQUENCE IF NOT EXISTS orders_number_seq START 1001`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP SEQUENCE IF EXISTS orders_number_seq`);
  }
}
