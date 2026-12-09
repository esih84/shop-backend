import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Hand-applied labels for customers — «عمده‌فروش», «بدقول», «پرورش‌دهنده» — the complement of
 * the computed RFM segment.
 *
 * The link table exists because the relation is many-to-many. An array column on `users` would
 * have saved a table but cost referential integrity (a deleted tag would leave dead ids behind
 * in every customer row), and it would rewrite the busiest row in the shop on every tag click.
 *
 * The link table carries nothing but its two foreign keys, the way a TypeORM join table is
 * described — an extra bookkeeping column there would be schema the entity cannot express.
 *
 * `normalized_name` rather than `name` carries the unique index: «بد قول» and «بدقول» must be
 * one tag, and normalizePersian() folds the Arabic/Persian letter variants and the spaces.
 */
export class CreateCustomerTags1787800000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "customer_tags" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying NOT NULL,
        "normalized_name" character varying NOT NULL,
        "color" character varying NOT NULL DEFAULT 'gray',
        "description" character varying,
        "sort_order" integer NOT NULL DEFAULT 0,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_customer_tags_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_customer_tags_normalized_name" ON "customer_tags" ("normalized_name")`,
    );

    await queryRunner.query(`
      CREATE TABLE "customer_tag_links" (
        "user_id" uuid NOT NULL,
        "tag_id" uuid NOT NULL,
        CONSTRAINT "PK_customer_tag_links" PRIMARY KEY ("user_id", "tag_id")
      )
    `);
    // The primary key already covers lookups by user; this one carries the per-tag counts and
    // the "customers with tag X" filter.
    await queryRunner.query(
      `CREATE INDEX "IDX_customer_tag_links_tag" ON "customer_tag_links" ("tag_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "customer_tag_links" ADD CONSTRAINT "FK_customer_tag_links_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "customer_tag_links" ADD CONSTRAINT "FK_customer_tag_links_tag" FOREIGN KEY ("tag_id") REFERENCES "customer_tags"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "customer_tag_links" DROP CONSTRAINT "FK_customer_tag_links_tag"`,
    );
    await queryRunner.query(
      `ALTER TABLE "customer_tag_links" DROP CONSTRAINT "FK_customer_tag_links_user"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_customer_tag_links_tag"`,
    );
    await queryRunner.query(`DROP TABLE "customer_tag_links"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_customer_tags_normalized_name"`,
    );
    await queryRunner.query(`DROP TABLE "customer_tags"`);
  }
}
