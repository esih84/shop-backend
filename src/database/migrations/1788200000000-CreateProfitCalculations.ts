import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Saved profit calculations. An admin picks a range of paid orders, prices the
 * lines that have no purchase-price snapshot, and may write those costs onto
 * the empty lines. `applied_items` records exactly which lines were filled and
 * with what, so applying can be undone without touching anything else.
 */
export class CreateProfitCalculations1788200000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "profit_calculations" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "title" character varying(200),
        "range_type" character varying(16) NOT NULL,
        "from_order_id" uuid,
        "to_order_id" uuid,
        "from_order_number" character varying,
        "to_order_number" character varying,
        "from_date" TIMESTAMP WITH TIME ZONE,
        "to_date" TIMESTAMP WITH TIME ZONE,
        "rules" jsonb NOT NULL DEFAULT '[]',
        "summary" jsonb,
        "status" character varying(16) NOT NULL DEFAULT 'draft',
        "applied_items" jsonb NOT NULL DEFAULT '[]',
        "applied_at" TIMESTAMP WITH TIME ZONE,
        "created_by_id" uuid,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_profit_calculations_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_profit_calculations_status" ON "profit_calculations" ("status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_profit_calculations_status"`);
    await queryRunner.query(`DROP TABLE "profit_calculations"`);
  }
}
