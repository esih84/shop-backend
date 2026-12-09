import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The customer wallet.
 *
 * - `wallets`: one row per customer with a balance and the part of it held for unpaid orders.
 * - `wallet_transactions`: the ledger, one row per movement, with a unique idempotency key.
 * - `wallet_holds`: money set aside for one unpaid order (unique per order).
 * - `orders.wallet_amount`: the share of an order paid from the wallet.
 * - `payments_gateway_enum`: `wallet`, for the payment row of that share.
 *
 * The wallet stays switched off (`wallet.enabled` defaults to false) until it is turned on in
 * the panel, so running this changes nothing customers see.
 */
export class Wallet1788900000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "wallets" (
         "user_id" uuid NOT NULL,
         "balance" numeric(14,2) NOT NULL DEFAULT '0',
         "held" numeric(14,2) NOT NULL DEFAULT '0',
         "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
         CONSTRAINT "PK_wallets_user" PRIMARY KEY ("user_id"),
         CONSTRAINT "CHK_wallets_amounts" CHECK ("held" >= 0 AND "balance" >= "held"),
         CONSTRAINT "FK_wallets_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
       )`,
    );

    await queryRunner.query(
      `CREATE TYPE "public"."wallet_transactions_type_enum"
         AS ENUM('order_payment', 'order_refund', 'admin_credit', 'admin_debit', 'migration')`,
    );
    await queryRunner.query(
      `CREATE TABLE "wallet_transactions" (
         "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
         "user_id" uuid NOT NULL,
         "type" "public"."wallet_transactions_type_enum" NOT NULL,
         "amount" numeric(14,2) NOT NULL,
         "balance_after" numeric(14,2) NOT NULL,
         "description" character varying NOT NULL,
         "order_id" uuid,
         "created_by_id" uuid,
         "note" text,
         "idempotency_key" character varying NOT NULL,
         "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         CONSTRAINT "PK_wallet_transactions" PRIMARY KEY ("id")
       )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_wallet_transactions_key" ON "wallet_transactions" ("idempotency_key")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_wallet_transactions_user_created" ON "wallet_transactions" ("user_id", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_wallet_transactions_order" ON "wallet_transactions" ("order_id")`,
    );

    await queryRunner.query(
      `CREATE TYPE "public"."wallet_holds_status_enum" AS ENUM('active', 'captured', 'released')`,
    );
    await queryRunner.query(
      `CREATE TABLE "wallet_holds" (
         "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
         "user_id" uuid NOT NULL,
         "order_id" uuid NOT NULL,
         "amount" numeric(14,2) NOT NULL,
         "status" "public"."wallet_holds_status_enum" NOT NULL DEFAULT 'active',
         "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
         CONSTRAINT "PK_wallet_holds" PRIMARY KEY ("id")
       )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_wallet_holds_order" ON "wallet_holds" ("order_id")`,
    );

    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN "wallet_amount" numeric(12,2) NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."payments_gateway_enum" ADD VALUE IF NOT EXISTS 'wallet'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // A Postgres enum value cannot be dropped; `wallet` stays in payments_gateway_enum unused.
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "wallet_amount"`);
    await queryRunner.query(`DROP TABLE "wallet_holds"`);
    await queryRunner.query(`DROP TYPE "public"."wallet_holds_status_enum"`);
    await queryRunner.query(`DROP TABLE "wallet_transactions"`);
    await queryRunner.query(`DROP TYPE "public"."wallet_transactions_type_enum"`);
    await queryRunner.query(`DROP TABLE "wallets"`);
  }
}
