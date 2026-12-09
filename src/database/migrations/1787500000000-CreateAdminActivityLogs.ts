import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Activity log of dashboard actions: which admin changed an order status, placed a manual
 * order, edited a price, and so on.
 *
 * Insert-only and written in background batches, so `actor_id` deliberately has no foreign key
 * (the actor's name and phone are snapshotted instead) — an FK check per row would be pure
 * cost, and the log must outlive a deleted account.
 */
export class CreateAdminActivityLogs1787500000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "admin_activity_logs" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "actor_id" uuid,
        "actor_name" character varying,
        "actor_phone" character varying,
        "action" character varying(64) NOT NULL,
        "entity_type" character varying(40) NOT NULL,
        "entity_id" character varying,
        "entity_label" character varying,
        "changes" jsonb,
        "meta" jsonb,
        "method" character varying(8),
        "path" character varying(255),
        "ip" character varying(64),
        "user_agent" character varying(255),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_admin_activity_logs_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_activity_logs_created_at" ON "admin_activity_logs" ("created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_activity_logs_entity" ON "admin_activity_logs" ("entity_type", "entity_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_activity_logs_actor" ON "admin_activity_logs" ("actor_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_activity_logs_action" ON "admin_activity_logs" ("action")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_admin_activity_logs_action"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_admin_activity_logs_actor"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_admin_activity_logs_entity"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_admin_activity_logs_created_at"`,
    );
    await queryRunner.query(`DROP TABLE "admin_activity_logs"`);
  }
}
