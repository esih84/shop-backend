import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Lets a shipping method skip the street address and postal code — for methods where the
 * customer collects the parcel themselves, such as a freight terminal. Existing methods keep
 * requiring a full address.
 */
export class ShippingMethodRequiresAddress1787900000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "shipping_methods" ADD "requires_address" boolean NOT NULL DEFAULT true`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "shipping_methods" DROP COLUMN "requires_address"`,
    );
  }
}
