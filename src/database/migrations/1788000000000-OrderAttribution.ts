import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Where orders come from: the attribution module's four tables, plus the credited channel on
 * `orders` and the acquisition channel on `users`.
 *
 * The attribution tables carry no foreign key to any other module's table (user and order ids
 * are plain uuids): the module is meant to be movable into its own service, and a cross-module
 * key would tie the two schemas together.
 *
 * Channels are varchar rather than a Postgres enum so a new channel is a code change only.
 * Past admin-placed orders are backfilled as `manual`; past storefront orders stay null and are
 * reported as "unknown" — there is no visit on record to credit them to.
 */
export class OrderAttribution1788000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "visits" (
        "id" uuid NOT NULL,
        "visitor_id" uuid NOT NULL,
        "user_id" uuid,
        "channel" character varying(32) NOT NULL,
        "source" character varying(100),
        "medium" character varying(100),
        "campaign" character varying(100),
        "content" character varying(100),
        "has_gclid" boolean NOT NULL DEFAULT false,
        "referrer_host" character varying(255),
        "landing_path" character varying(500),
        "device" character varying(16),
        "started_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_visits_id" PRIMARY KEY ("id")
      )
    `);
    // Checkout reads one visitor's recent visits; the report purge would scan by date.
    await queryRunner.query(
      `CREATE INDEX "IDX_visits_visitor_started" ON "visits" ("visitor_id", "started_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_visits_user_id" ON "visits" ("user_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_visits_started_at" ON "visits" ("started_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE "visit_daily_stats" (
        "day" date NOT NULL,
        "channel" character varying(32) NOT NULL,
        "campaign" character varying(100) NOT NULL DEFAULT '',
        "visits" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_visit_daily_stats" PRIMARY KEY ("day", "channel", "campaign")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "order_attributions" (
        "order_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "channel" character varying(32),
        "first_channel" character varying(32),
        "campaign" character varying(100),
        "credited_visit_id" uuid,
        "first_visit_id" uuid,
        "amount" numeric(12,2) NOT NULL DEFAULT 0,
        "is_first_purchase" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        "paid_at" TIMESTAMP WITH TIME ZONE,
        "voided_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_order_attributions_order_id" PRIMARY KEY ("order_id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_order_attributions_channel" ON "order_attributions" ("channel")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_order_attributions_created_at" ON "order_attributions" ("created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_order_attributions_paid_at" ON "order_attributions" ("paid_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE "short_links" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "code" character varying(16) NOT NULL,
        "target_path" character varying(500) NOT NULL,
        "source" character varying(100),
        "medium" character varying(100),
        "campaign" character varying(100),
        "content" character varying(100),
        "clicks" integer NOT NULL DEFAULT 0,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_by_id" uuid,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_short_links_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_short_links_code" ON "short_links" ("code")`,
    );

    await queryRunner.query(`
      ALTER TABLE "orders"
        ADD "channel" character varying(32),
        ADD "first_channel" character varying(32),
        ADD "campaign" character varying(100)
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_orders_channel" ON "orders" ("channel")`,
    );
    await queryRunner.query(
      `UPDATE "orders" SET "channel" = 'manual', "first_channel" = 'manual' WHERE "source" = 'admin'`,
    );

    await queryRunner.query(
      `ALTER TABLE "users" ADD "acquisition_channel" character varying(32)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_users_acquisition_channel" ON "users" ("acquisition_channel")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_users_acquisition_channel"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "acquisition_channel"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_orders_channel"`);
    await queryRunner.query(`
      ALTER TABLE "orders"
        DROP COLUMN "campaign",
        DROP COLUMN "first_channel",
        DROP COLUMN "channel"
    `);
    await queryRunner.query(`DROP INDEX "public"."IDX_short_links_code"`);
    await queryRunner.query(`DROP TABLE "short_links"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_order_attributions_paid_at"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_order_attributions_created_at"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_order_attributions_channel"`);
    await queryRunner.query(`DROP TABLE "order_attributions"`);
    await queryRunner.query(`DROP TABLE "visit_daily_stats"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_visits_started_at"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_visits_user_id"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_visits_visitor_started"`);
    await queryRunner.query(`DROP TABLE "visits"`);
  }
}
