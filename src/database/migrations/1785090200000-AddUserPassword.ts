import { MigrationInterface, QueryRunner } from 'typeorm';
import { hashPassword } from '../../common/utils/password';

/**
 * Adds the password column used by the dashboard sign-in.
 *
 * The column is nullable because customers never get one — the storefront still
 * signs in with an SMS one-time code, and only dashboard accounts have a
 * password at all.
 *
 * Existing admins are given a starting password so the dashboard stays
 * reachable the moment OTP login is removed from it; without this the only
 * admin account would be locked out. The value comes from ADMIN_DEFAULT_PASSWORD
 * when set, otherwise the fallback below. Either way it is a shared, known
 * secret: change it from the dashboard's user list right after deploying.
 */
const FALLBACK_PASSWORD = 'Admin@1234';

export class AddUserPassword1785090200000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "password" character varying`,
    );

    const hash = await hashPassword(
      process.env.ADMIN_DEFAULT_PASSWORD || FALLBACK_PASSWORD,
    );
    await queryRunner.query(
      `UPDATE "users" SET "password" = $1 WHERE "role" = 'admin' AND "password" IS NULL`,
      [hash],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "password"`);
  }
}
