import { MigrationInterface, QueryRunner } from "typeorm";

/** The registry default the old `contact.phone` fell back to when it had no row. */
const OLD_PHONE_DEFAULT = "09330581953";

/**
 * `contact.phone`, `contact.phone2` and `contact.address` were replaced by the
 * `contact.phones` and `contact.addresses` lists (any number of rows). This
 * carries the admin's stored values over so the footer keeps showing the same
 * numbers and address. Keys that were never overridden have no row, and the
 * new lists' registry defaults take over for them.
 */
export class ContactSettingsToLists1788300000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    const rows: { key: string; value: unknown }[] = await queryRunner.query(
      `SELECT "key", "value" FROM "site_settings" WHERE "key" IN ('contact.phone', 'contact.phone2', 'contact.address')`,
    );
    const stored = new Map(rows.map((row) => [row.key, String(row.value ?? "").trim()]));

    if (stored.has("contact.phone") || stored.has("contact.phone2")) {
      const phone = stored.get("contact.phone") ?? OLD_PHONE_DEFAULT;
      const phones = [phone, stored.get("contact.phone2") ?? ""]
        .filter(Boolean)
        .map((number) => ({ label: "تلفن تماس", number, icon: "phone" }));
      await upsert(queryRunner, "contact.phones", phones);
    }

    const address = stored.get("contact.address");
    if (address) {
      await upsert(queryRunner, "contact.addresses", [
        { title: "", tag: "", address, hours: "" },
      ]);
    }

    await queryRunner.query(
      `DELETE FROM "site_settings" WHERE "key" IN ('contact.phone', 'contact.phone2', 'contact.address')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows: { key: string; value: unknown }[] = await queryRunner.query(
      `SELECT "key", "value" FROM "site_settings" WHERE "key" IN ('contact.phones', 'contact.addresses')`,
    );
    const stored = new Map(rows.map((row) => [row.key, row.value]));

    const phones = asList(stored.get("contact.phones")).map((row) => row.number ?? "");
    if (stored.has("contact.phones")) {
      await upsert(queryRunner, "contact.phone", phones[0] ?? "");
      await upsert(queryRunner, "contact.phone2", phones[1] ?? "");
    }
    const address = asList(stored.get("contact.addresses"))[0]?.address;
    if (address) await upsert(queryRunner, "contact.address", address);

    await queryRunner.query(
      `DELETE FROM "site_settings" WHERE "key" IN ('contact.phones', 'contact.addresses')`,
    );
  }
}

async function upsert(queryRunner: QueryRunner, key: string, value: unknown) {
  await queryRunner.query(
    `INSERT INTO "site_settings" ("key", "value", "updated_at") VALUES ($1, $2::jsonb, now())
     ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updated_at" = now()`,
    [key, JSON.stringify(value)],
  );
}

function asList(value: unknown): Record<string, string>[] {
  return Array.isArray(value) ? value : [];
}
