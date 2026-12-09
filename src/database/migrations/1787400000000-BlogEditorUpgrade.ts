import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Blog editor upgrade: blog-only categories, free-form tags, and per-post SEO
 * overrides.
 *
 * Every new blog column is nullable or defaulted, so existing posts keep rendering
 * exactly as before (the storefront falls back to title/excerpt/featuredImage when
 * an SEO field is empty). `reading_time` is backfilled from the current bodies;
 * from then on the service recomputes it on every save.
 *
 * Scheduling needs no column: a published post whose `published_at` is in the
 * future is simply not public yet.
 */
export class BlogEditorUpgrade1787400000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "blog_categories" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "slug" character varying NOT NULL, "description" text, "order" integer NOT NULL DEFAULT 0, "is_active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_blog_categories_slug" UNIQUE ("slug"), CONSTRAINT "PK_blog_categories" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_blog_categories_slug" ON "blog_categories" ("slug")`,
    );

    await queryRunner.query(
      `CREATE TABLE "blog_tags" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying NOT NULL, "slug" character varying NOT NULL, CONSTRAINT "UQ_blog_tags_slug" UNIQUE ("slug"), CONSTRAINT "PK_blog_tags" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_blog_tags_slug" ON "blog_tags" ("slug")`,
    );

    await queryRunner.query(`ALTER TABLE "blogs" ADD "featured_image_alt" character varying`);
    await queryRunner.query(`ALTER TABLE "blogs" ADD "category_id" uuid`);
    await queryRunner.query(`ALTER TABLE "blogs" ADD "meta_title" character varying`);
    await queryRunner.query(`ALTER TABLE "blogs" ADD "meta_description" text`);
    await queryRunner.query(`ALTER TABLE "blogs" ADD "focus_keyword" character varying`);
    await queryRunner.query(`ALTER TABLE "blogs" ADD "canonical_url" character varying`);
    await queryRunner.query(`ALTER TABLE "blogs" ADD "og_image" character varying`);
    await queryRunner.query(`ALTER TABLE "blogs" ADD "noindex" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`ALTER TABLE "blogs" ADD "reading_time" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(
      `ALTER TABLE "blogs" ADD CONSTRAINT "FK_blogs_category" FOREIGN KEY ("category_id") REFERENCES "blog_categories"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `CREATE TABLE "blog_tag_links" ("blog_id" uuid NOT NULL, "tag_id" uuid NOT NULL, CONSTRAINT "PK_blog_tag_links" PRIMARY KEY ("blog_id", "tag_id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_blog_tag_links_blog" ON "blog_tag_links" ("blog_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_blog_tag_links_tag" ON "blog_tag_links" ("tag_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "blog_tag_links" ADD CONSTRAINT "FK_blog_tag_links_blog" FOREIGN KEY ("blog_id") REFERENCES "blogs"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE "blog_tag_links" ADD CONSTRAINT "FK_blog_tag_links_tag" FOREIGN KEY ("tag_id") REFERENCES "blog_tags"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    );

    // Same formula as BlogsService.readingTime: words of the tag-stripped body / 200.
    await queryRunner.query(
      `UPDATE "blogs" SET "reading_time" = GREATEST(1, CEIL(COALESCE(array_length(regexp_split_to_array(btrim(regexp_replace("content", '<[^>]*>', ' ', 'g')), '\\s+'), 1), 0) / 200.0)) WHERE btrim(regexp_replace("content", '<[^>]*>', '', 'g')) <> ''`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "blog_tag_links" DROP CONSTRAINT "FK_blog_tag_links_tag"`);
    await queryRunner.query(`ALTER TABLE "blog_tag_links" DROP CONSTRAINT "FK_blog_tag_links_blog"`);
    await queryRunner.query(`DROP TABLE "blog_tag_links"`);

    await queryRunner.query(`ALTER TABLE "blogs" DROP CONSTRAINT "FK_blogs_category"`);
    await queryRunner.query(`ALTER TABLE "blogs" DROP COLUMN "reading_time"`);
    await queryRunner.query(`ALTER TABLE "blogs" DROP COLUMN "noindex"`);
    await queryRunner.query(`ALTER TABLE "blogs" DROP COLUMN "og_image"`);
    await queryRunner.query(`ALTER TABLE "blogs" DROP COLUMN "canonical_url"`);
    await queryRunner.query(`ALTER TABLE "blogs" DROP COLUMN "focus_keyword"`);
    await queryRunner.query(`ALTER TABLE "blogs" DROP COLUMN "meta_description"`);
    await queryRunner.query(`ALTER TABLE "blogs" DROP COLUMN "meta_title"`);
    await queryRunner.query(`ALTER TABLE "blogs" DROP COLUMN "category_id"`);
    await queryRunner.query(`ALTER TABLE "blogs" DROP COLUMN "featured_image_alt"`);

    await queryRunner.query(`DROP TABLE "blog_tags"`);
    await queryRunner.query(`DROP TABLE "blog_categories"`);
  }
}
