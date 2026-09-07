import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Turns reviews from a moderation queue into an immediately published, interactive section.
 *
 * `is_approved` changes meaning: it used to gate a new review (default false, admin approves),
 * it now only hides one (default true, admin can turn it off). Existing pending reviews are
 * backfilled to visible to match the new policy — an admin who deliberately left a review
 * unapproved has to hide it again.
 *
 * `helpful_count`/`not_helpful_count` are denormalised counters over `review_votes`; the service
 * writes both inside one transaction.
 *
 * The unique (product_id, user_id) pair is what makes a second submission an edit rather than a
 * duplicate. It is added before any duplicates can exist in practice, but the DELETE below keeps
 * the migration safe on a database that already has some: only the newest review per pair
 * survives, which is the one the edit flow would have ended up with anyway.
 *
 * Constraint names are spelled out here and mirrored in the entity decorators
 * (`@Unique('UQ_...')`, `primaryKeyConstraintName`, `foreignKeyConstraintName`) so
 * `migration:check` does not see drift.
 */
export class AddReviewInteractions1786800000000 implements MigrationInterface {
  name = "AddReviewInteractions1786800000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // --- reviews: visibility semantics + new columns ---
    await queryRunner.query(
      `ALTER TABLE "reviews" ALTER COLUMN "is_approved" SET DEFAULT true`,
    );
    await queryRunner.query(
      `UPDATE "reviews" SET "is_approved" = true WHERE "is_approved" = false`,
    );
    await queryRunner.query(
      `ALTER TABLE "reviews" ADD "is_recommended" boolean`,
    );
    await queryRunner.query(
      `ALTER TABLE "reviews" ADD "helpful_count" integer NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "reviews" ADD "not_helpful_count" integer NOT NULL DEFAULT '0'`,
    );

    // Keep only the newest review per (product, user) so the unique constraint can be added.
    await queryRunner.query(
      `DELETE FROM "reviews" a USING "reviews" b
       WHERE a."product_id" = b."product_id"
         AND a."user_id" = b."user_id"
         AND (a."created_at" < b."created_at"
              OR (a."created_at" = b."created_at" AND a."id" < b."id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "reviews" ADD CONSTRAINT "UQ_reviews_product_user" UNIQUE ("product_id", "user_id")`,
    );

    // --- review_votes ---
    await queryRunner.query(
      `CREATE TABLE "review_votes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "review_id" uuid NOT NULL, "user_id" uuid NOT NULL, "is_helpful" boolean NOT NULL, "created_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_review_votes_review_user" UNIQUE ("review_id", "user_id"), CONSTRAINT "PK_review_votes" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_review_votes_review_id" ON "review_votes" ("review_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_review_votes_user_id" ON "review_votes" ("user_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "review_votes" ADD CONSTRAINT "FK_review_votes_review" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "review_votes" ADD CONSTRAINT "FK_review_votes_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "review_votes" DROP CONSTRAINT "FK_review_votes_user"`,
    );
    await queryRunner.query(
      `ALTER TABLE "review_votes" DROP CONSTRAINT "FK_review_votes_review"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_review_votes_user_id"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_review_votes_review_id"`);
    await queryRunner.query(`DROP TABLE "review_votes"`);

    await queryRunner.query(
      `ALTER TABLE "reviews" DROP CONSTRAINT "UQ_reviews_product_user"`,
    );
    await queryRunner.query(
      `ALTER TABLE "reviews" DROP COLUMN "not_helpful_count"`,
    );
    await queryRunner.query(`ALTER TABLE "reviews" DROP COLUMN "helpful_count"`);
    await queryRunner.query(
      `ALTER TABLE "reviews" DROP COLUMN "is_recommended"`,
    );
    // Reviews de-duplicated in up() are not restored — the rows are gone.
    await queryRunner.query(
      `ALTER TABLE "reviews" ALTER COLUMN "is_approved" SET DEFAULT false`,
    );
  }
}
