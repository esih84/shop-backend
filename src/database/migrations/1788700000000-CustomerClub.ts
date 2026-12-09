import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The customer club (Jesima design) on top of the existing loyalty tables.
 *
 * - `user_loyalty`: membership number, activation time, locked gift points, unlock time.
 *   `total_points` now means points earned in total (the tier basis); nothing ever earned points
 *   before this release, so existing rows need no conversion.
 * - `point_transactions`: lots (remaining / expired / locked / expiry), reversal, idempotency
 *   key and running balance; `reversal` added to the type enum.
 * - New tables: program periods (when the club was on), reward catalogue, reward claims.
 * - `orders.points_discount_amount`: the toman value of points spent, fixed at order time.
 * - `coupons_type_enum`: `shipping` (the shipping reward's code).
 * - Tiers: the unused Bronze…Platinum seed gives way to «همراه» and «همراه ویژه».
 * - Three starter rewards, editable in the panel.
 *
 * The club stays switched off (`club.enabled` defaults to false) until it is turned on in the
 * panel, so running this changes nothing customers see.
 */
export class CustomerClub1788700000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // ---- user_loyalty ----
    await queryRunner.query(
      `CREATE SEQUENCE IF NOT EXISTS "loyalty_member_code_seq" START WITH 100001`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_loyalty"
         ADD COLUMN "member_code" character varying DEFAULT nextval('loyalty_member_code_seq')::text,
         ADD COLUMN "activated_at" TIMESTAMP WITH TIME ZONE,
         ADD COLUMN "locked_points" integer NOT NULL DEFAULT 0,
         ADD COLUMN "gifts_unlocked_at" TIMESTAMP WITH TIME ZONE`,
    );
    // Adding the column with a volatile default already numbered every existing row.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_user_loyalty_member_code" ON "user_loyalty" ("member_code")`,
    );

    // ---- point_transactions ----
    await queryRunner.query(
      `ALTER TYPE "public"."point_transactions_type_enum" ADD VALUE IF NOT EXISTS 'reversal'`,
    );
    await queryRunner.query(
      `ALTER TABLE "point_transactions"
         ADD COLUMN "idempotency_key" character varying,
         ADD COLUMN "remaining" integer NOT NULL DEFAULT 0,
         ADD COLUMN "expired_points" integer NOT NULL DEFAULT 0,
         ADD COLUMN "locked" boolean NOT NULL DEFAULT false,
         ADD COLUMN "expires_at" TIMESTAMP WITH TIME ZONE,
         ADD COLUMN "reversed_at" TIMESTAMP WITH TIME ZONE,
         ADD COLUMN "balance_after" integer`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_point_transactions_active_key"
         ON "point_transactions" ("user_id", "idempotency_key")
         WHERE "idempotency_key" IS NOT NULL AND "reversed_at" IS NULL`,
    );
    // The lots still holding points: what spending and the nightly expiry read.
    await queryRunner.query(
      `CREATE INDEX "IDX_point_transactions_open_lots"
         ON "point_transactions" ("user_id", "expires_at")
         WHERE "remaining" > 0`,
    );

    // ---- program periods ----
    await queryRunner.query(
      `CREATE TABLE "loyalty_program_periods" (
         "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
         "started_at" TIMESTAMP WITH TIME ZONE NOT NULL,
         "ended_at" TIMESTAMP WITH TIME ZONE,
         CONSTRAINT "PK_loyalty_program_periods" PRIMARY KEY ("id"))`,
    );
    // At most one open period.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_loyalty_program_periods_open"
         ON "loyalty_program_periods" ((true)) WHERE "ended_at" IS NULL`,
    );

    // ---- rewards ----
    await queryRunner.query(
      `CREATE TABLE "loyalty_rewards" (
         "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
         "title" character varying NOT NULL,
         "description" text,
         "icon" character varying,
         "kind" character varying NOT NULL,
         "value" numeric(12,2) NOT NULL DEFAULT 0,
         "max_discount" numeric(12,2),
         "min_purchase" numeric(12,2) NOT NULL DEFAULT 0,
         "cost_points" integer NOT NULL,
         "min_prior_orders" integer NOT NULL DEFAULT 0,
         "min_tier_id" uuid,
         "per_user_limit" integer,
         "cooldown_days" integer,
         "valid_days" integer NOT NULL DEFAULT 60,
         "is_active" boolean NOT NULL DEFAULT true,
         "sort_order" integer NOT NULL DEFAULT 0,
         "created_at" TIMESTAMP NOT NULL DEFAULT now(),
         "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
         CONSTRAINT "PK_loyalty_rewards" PRIMARY KEY ("id"),
         CONSTRAINT "FK_loyalty_rewards_min_tier" FOREIGN KEY ("min_tier_id")
           REFERENCES "loyalty_tiers"("id") ON DELETE SET NULL)`,
    );
    await queryRunner.query(
      `CREATE TABLE "loyalty_reward_claims" (
         "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
         "user_id" uuid NOT NULL,
         "reward_id" uuid,
         "title" character varying NOT NULL,
         "kind" character varying NOT NULL,
         "value" numeric(12,2) NOT NULL DEFAULT 0,
         "points" integer NOT NULL,
         "coupon_id" uuid,
         "coupon_code" character varying,
         "expires_at" TIMESTAMP WITH TIME ZONE,
         "request_key" character varying NOT NULL,
         "created_at" TIMESTAMP NOT NULL DEFAULT now(),
         CONSTRAINT "PK_loyalty_reward_claims" PRIMARY KEY ("id"),
         CONSTRAINT "FK_loyalty_reward_claims_user" FOREIGN KEY ("user_id")
           REFERENCES "users"("id") ON DELETE CASCADE,
         CONSTRAINT "FK_loyalty_reward_claims_reward" FOREIGN KEY ("reward_id")
           REFERENCES "loyalty_rewards"("id") ON DELETE SET NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_loyalty_reward_claims_request" ON "loyalty_reward_claims" ("user_id", "request_key")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_loyalty_reward_claims_user" ON "loyalty_reward_claims" ("user_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_loyalty_reward_claims_reward" ON "loyalty_reward_claims" ("reward_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_loyalty_reward_claims_created" ON "loyalty_reward_claims" ("created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_loyalty_reward_claims_coupon" ON "loyalty_reward_claims" ("coupon_id")`,
    );

    // ---- orders / coupons ----
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN "points_discount_amount" numeric(12,2) NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."coupons_type_enum" ADD VALUE IF NOT EXISTS 'shipping'`,
    );

    // ---- tiers ----
    // The old seed was never used (no code awarded points), so its rows go.
    await queryRunner.query(
      `UPDATE user_loyalty SET tier_id = NULL
        WHERE tier_id IN (SELECT id FROM loyalty_tiers WHERE slug IN ('bronze','silver','gold','platinum'))`,
    );
    await queryRunner.query(
      `DELETE FROM loyalty_tiers WHERE slug IN ('bronze','silver','gold','platinum')`,
    );
    await queryRunner.query(
      `INSERT INTO loyalty_tiers
         (name, slug, min_points, min_spent, discount_percentage, free_shipping_threshold, benefits_json, "order")
       VALUES
         ('همراه',      'hamrah',      0,    0, 0, NULL, '{}'::jsonb, 0),
         ('همراه ویژه', 'hamrah-vije', 3000, 0, 0, NULL, '{}'::jsonb, 1)
       ON CONFLICT (slug) DO NOTHING`,
    );

    // ---- starter rewards ----
    await queryRunner.query(
      `INSERT INTO loyalty_rewards
         (title, description, icon, kind, value, min_purchase, cost_points, min_prior_orders, valid_days, sort_order)
       VALUES
         ('تخفیف ارسال', 'کد ۳۰ هزار تومانی برای هزینه‌ی ارسال سفارش بعدی؛ روی همه‌ی کالاها، حتی تخفیف‌دارها.', 'truck',
          'shipping_coupon', 30000, 0, 300, 3, 60, 0),
         ('تخفیف خرید بعدی', 'کد ۵۰ هزار تومانی برای خرید بالای یک میلیون تومان.', 'percent',
          'fixed_coupon', 50000, 1000000, 500, 0, 60, 1),
         ('هدیه به بسته‌های مهربانی', 'امتیازت صرف غذای پناهگاه‌های حیوانات می‌شود.', 'heart',
          'donation', 0, 0, 200, 0, 0, 2)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "loyalty_reward_claims"`);
    await queryRunner.query(`DROP TABLE "loyalty_rewards"`);
    await queryRunner.query(`DROP TABLE "loyalty_program_periods"`);

    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "points_discount_amount"`);

    await queryRunner.query(`DROP INDEX "IDX_point_transactions_open_lots"`);
    await queryRunner.query(`DROP INDEX "IDX_point_transactions_active_key"`);
    await queryRunner.query(
      `ALTER TABLE "point_transactions"
         DROP COLUMN "balance_after",
         DROP COLUMN "reversed_at",
         DROP COLUMN "expires_at",
         DROP COLUMN "locked",
         DROP COLUMN "expired_points",
         DROP COLUMN "remaining",
         DROP COLUMN "idempotency_key"`,
    );

    await queryRunner.query(`DROP INDEX "UQ_user_loyalty_member_code"`);
    await queryRunner.query(
      `ALTER TABLE "user_loyalty"
         DROP COLUMN "gifts_unlocked_at",
         DROP COLUMN "locked_points",
         DROP COLUMN "activated_at",
         DROP COLUMN "member_code"`,
    );
    await queryRunner.query(`DROP SEQUENCE IF EXISTS "loyalty_member_code_seq"`);

    await queryRunner.query(
      `UPDATE user_loyalty SET tier_id = NULL
        WHERE tier_id IN (SELECT id FROM loyalty_tiers WHERE slug IN ('hamrah','hamrah-vije'))`,
    );
    await queryRunner.query(`DELETE FROM loyalty_tiers WHERE slug IN ('hamrah','hamrah-vije')`);

    // Enum values ('reversal', 'shipping') cannot be dropped from a Postgres enum without
    // rebuilding the type; they are left in place and are harmless unused.
  }
}
