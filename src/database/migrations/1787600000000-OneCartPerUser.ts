import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * One cart per user, and one line per product in a cart — enforced by the database.
 *
 * Both were only assumed by the code, which created carts and lines with find-then-save. Right
 * after sign-in the storefront fires GET /cart (the cart badge) and POST /cart/merge at the same
 * instant, so both requests could find no cart and each create one. The items then sat in either
 * cart; order placement read every cart of the user but emptied only one, so the order came out
 * with a doubled line and the surviving cart produced a second order moments later (PL-1069 /
 * PL-1070). Three users had such twin carts, created within 14 ms of each other.
 *
 * Existing duplicates are folded, never dropped: extra carts give their items to the user's
 * oldest cart, and repeated lines of a product become one line with the summed quantity.
 */
export class OneCartPerUser1787600000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1) Move items of each user's extra carts into their oldest cart, then remove the extras.
    await queryRunner.query(`
      WITH ranked AS (
        SELECT id, user_id,
               row_number() OVER (PARTITION BY user_id ORDER BY created_at, id) AS rn
        FROM carts
      )
      UPDATE cart_items ci
      SET cart_id = keeper.id
      FROM ranked extra
      JOIN ranked keeper ON keeper.user_id = extra.user_id AND keeper.rn = 1
      WHERE ci.cart_id = extra.id AND extra.rn > 1
    `);
    await queryRunner.query(`
      DELETE FROM carts c
      USING (
        SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY created_at, id) AS rn
        FROM carts
      ) ranked
      WHERE c.id = ranked.id AND ranked.rn > 1
    `);

    // 2) Collapse repeated lines of the same product into one line with the summed quantity.
    await queryRunner.query(`
      WITH ranked AS (
        SELECT id,
               row_number() OVER (PARTITION BY cart_id, product_id ORDER BY added_at, id) AS rn,
               sum(quantity) OVER (PARTITION BY cart_id, product_id) AS total
        FROM cart_items
      )
      UPDATE cart_items ci
      SET quantity = ranked.total
      FROM ranked
      WHERE ci.id = ranked.id AND ranked.rn = 1 AND ci.quantity <> ranked.total
    `);
    await queryRunner.query(`
      DELETE FROM cart_items ci
      USING (
        SELECT id,
               row_number() OVER (PARTITION BY cart_id, product_id ORDER BY added_at, id) AS rn
        FROM cart_items
      ) ranked
      WHERE ci.id = ranked.id AND ranked.rn > 1
    `);

    // 3) The constraints. The plain user_id index is replaced by the unique one, which serves
    //    the same lookups.
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_2ec1c94a977b940d85a4f498ae"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_carts_user_id" ON "carts" ("user_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_cart_items_cart_product" ON "cart_items" ("cart_id", "product_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Folded duplicates are not restored — they were never meaningful data.
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_cart_items_cart_product"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_carts_user_id"`);
    await queryRunner.query(
      `CREATE INDEX "IDX_2ec1c94a977b940d85a4f498ae" ON "carts" ("user_id")`,
    );
  }
}
