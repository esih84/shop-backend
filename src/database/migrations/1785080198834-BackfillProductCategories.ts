import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * One-time backfill: copies each product's single primary category
 * (products.category_id) into the multi-valued product_categories join table so
 * M2M category filters also match rows created before that relation existed.
 *
 * This ran on every application boot from ProductsService.onModuleInit, wrapped
 * in a try/catch because the table might not exist yet under `synchronize`. As a
 * migration it runs exactly once, after the schema is known to be in place.
 */
export class BackfillProductCategories1785080198834
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO product_categories (product_id, category_id)
      SELECT id, category_id FROM products WHERE category_id IS NOT NULL
      ON CONFLICT DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Not reversible: once backfilled, a copied pair is indistinguishable from one
    // a user added by hand, so deleting rows here could destroy real edits.
  }
}
