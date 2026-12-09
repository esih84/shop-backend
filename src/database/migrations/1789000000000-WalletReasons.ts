import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Reasons for manual wallet movements, managed in the panel.
 *
 * - `wallet_reasons`: label (shown to the customer), direction (credit / debit / both), switch
 *   and order, seeded with the usual cases.
 * - `wallet_transactions.reason_id`: the reason of a manual movement. Automatic movements leave
 *   it empty. `RESTRICT` keeps a used reason from being deleted; the panel offers switching it
 *   off instead.
 */
export class WalletReasons1789000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."wallet_reasons_direction_enum" AS ENUM('credit', 'debit', 'both')`,
    );
    await queryRunner.query(
      `CREATE TABLE "wallet_reasons" (
         "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
         "label" character varying NOT NULL,
         "direction" "public"."wallet_reasons_direction_enum" NOT NULL DEFAULT 'both',
         "is_active" boolean NOT NULL DEFAULT true,
         "order" integer NOT NULL DEFAULT 0,
         "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         CONSTRAINT "PK_wallet_reasons" PRIMARY KEY ("id")
       )`,
    );
    await queryRunner.query(
      `INSERT INTO "wallet_reasons" ("label", "direction", "order") VALUES
         ('جبران تأخیر ارسال', 'credit', 10),
         ('جبران کالای آسیب‌دیده یا اشتباه', 'credit', 20),
         ('هدیه و مناسبت', 'credit', 30),
         ('برگشت وجه خارج از سایت', 'credit', 40),
         ('اصلاح خطای ثبت', 'debit', 50),
         ('تسویه‌ی دستی', 'debit', 60),
         ('اصلاح موجودی', 'both', 70)`,
    );

    await queryRunner.query(`ALTER TABLE "wallet_transactions" ADD COLUMN "reason_id" uuid`);
    await queryRunner.query(
      `CREATE INDEX "IDX_wallet_transactions_reason" ON "wallet_transactions" ("reason_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "wallet_transactions" ADD CONSTRAINT "FK_wallet_transactions_reason"
         FOREIGN KEY ("reason_id") REFERENCES "wallet_reasons"("id") ON DELETE RESTRICT`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "wallet_transactions" DROP CONSTRAINT "FK_wallet_transactions_reason"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_wallet_transactions_reason"`);
    await queryRunner.query(`ALTER TABLE "wallet_transactions" DROP COLUMN "reason_id"`);
    await queryRunner.query(`DROP TABLE "wallet_reasons"`);
    await queryRunner.query(`DROP TYPE "public"."wallet_reasons_direction_enum"`);
  }
}
