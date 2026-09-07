import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Purchase (cost) price on products, plus its per-line snapshot on order items —
 * the two columns every profit report is built on.
 *
 * Both are nullable with no default: the shop already has a large catalogue whose
 * cost is unknown, and "unknown" has to stay distinguishable from "zero cost".
 * Order items placed before this migration keep a NULL snapshot forever; they are
 * simply excluded from profit rather than being back-filled with today's cost.
 */
export class AddPurchasePriceAndProfit1787200000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "products" ADD "purchase_price" numeric(12,2)`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_items" ADD "unit_purchase_price" numeric(12,2)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_items" DROP COLUMN "unit_purchase_price"`,
    );
    await queryRunner.query(
      `ALTER TABLE "products" DROP COLUMN "purchase_price"`,
    );
  }
}
