import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Curated "buy together" links between products (`ProductRelatedProduct`).
 *
 * Directional — one row means "show B on A's page", not the reverse. Both foreign keys cascade so
 * deleting a product also removes the links pointing at it from either side.
 *
 * Note: `typeorm migration:generate` also emitted DROP INDEX statements for
 * IDX_users_last_purchase_at / IDX_rfm_segments_key / IDX_rfm_segments_system_role. Those are
 * pre-existing drift between the entity metadata and the database (unrelated to this feature) and
 * were removed by hand — dropping them here would silently deoptimise the CRM queries.
 */
export class AddProductRelatedProducts1786713264641
  implements MigrationInterface
{
  name = "AddProductRelatedProducts1786713264641";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "product_related_products" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "product_id" uuid NOT NULL, "related_product_id" uuid NOT NULL, "order" integer NOT NULL DEFAULT '0', CONSTRAINT "UQ_b306c9dd9332426330a413a34a2" UNIQUE ("product_id", "related_product_id"), CONSTRAINT "PK_d0feef35c425cc0af5c6613e9d4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_860ac78b931be2eb73d747a430" ON "product_related_products" ("product_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_14f9f1dd210652e4c01a1043d2" ON "product_related_products" ("related_product_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_related_products" ADD CONSTRAINT "FK_860ac78b931be2eb73d747a4301" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_related_products" ADD CONSTRAINT "FK_14f9f1dd210652e4c01a1043d27" FOREIGN KEY ("related_product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "product_related_products" DROP CONSTRAINT "FK_14f9f1dd210652e4c01a1043d27"`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_related_products" DROP CONSTRAINT "FK_860ac78b931be2eb73d747a4301"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_14f9f1dd210652e4c01a1043d2"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_860ac78b931be2eb73d747a430"`,
    );
    await queryRunner.query(`DROP TABLE "product_related_products"`);
  }
}
