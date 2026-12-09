import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Withdrawals from the wallet to the customer's bank account.
 *
 * - `wallet_withdrawals`: amount, IBAN, account holder, status, the bank's tracking code or the
 *   reject reason, and who handled it. A partial unique index allows one pending request per
 *   customer.
 * - `wallet_transactions_type_enum`: `withdrawal`, the ledger row written when one is paid.
 *
 * Withdrawals stay off (`wallet.withdrawEnabled` defaults to false) until switched on in the panel.
 */
export class WalletWithdrawals1789100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."wallet_transactions_type_enum" ADD VALUE IF NOT EXISTS 'withdrawal'`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."wallet_withdrawals_status_enum"
         AS ENUM('pending', 'paid', 'rejected', 'cancelled')`,
    );
    await queryRunner.query(
      `CREATE TABLE "wallet_withdrawals" (
         "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
         "user_id" uuid NOT NULL,
         "amount" numeric(14,2) NOT NULL,
         "iban" character varying(26) NOT NULL,
         "holder_name" character varying NOT NULL,
         "status" "public"."wallet_withdrawals_status_enum" NOT NULL DEFAULT 'pending',
         "tracking_code" character varying,
         "reject_reason" text,
         "processed_by_id" uuid,
         "processed_at" TIMESTAMP WITH TIME ZONE,
         "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         CONSTRAINT "PK_wallet_withdrawals" PRIMARY KEY ("id"),
         CONSTRAINT "FK_wallet_withdrawals_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
       )`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_wallet_withdrawals_status_created" ON "wallet_withdrawals" ("status", "created_at")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_wallet_withdrawals_pending_user" ON "wallet_withdrawals" ("user_id")
         WHERE "status" = 'pending'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // A Postgres enum value cannot be dropped; `withdrawal` stays in the type unused.
    await queryRunner.query(`DROP TABLE "wallet_withdrawals"`);
    await queryRunner.query(`DROP TYPE "public"."wallet_withdrawals_status_enum"`);
  }
}
