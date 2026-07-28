import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Turns customer segments from code into data.
 *
 * The seven segments used to live in a fixed condition tree duplicated across a TypeScript
 * function and its SQL twin, with their names hardcoded again in the dashboard. Adding a
 * level meant a code change and a deploy. They are now rows: each one is a rule over the
 * R/F/M quintile scores, optionally narrowed by absolute thresholds, evaluated in priority
 * order with the first match winning.
 *
 * The seeded rows keep the previous seven keys so nothing that already stored
 * users.rfm_segment breaks. They do NOT reproduce the previous behaviour exactly: the old
 * rules were written in raw units (60 days, 5,000,000 Toman) and these are written in
 * relative quintiles, so memberships shift on the first recomputation. That is the intended
 * consequence of the redesign. The absolute guards on `champion` are carried over from the
 * old championMinSpent/championMinOrders settings so that capability is not lost.
 */
export class CreateRfmSegments1785080201524 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "rfm_segments" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "key" character varying NOT NULL,
        "label" character varying NOT NULL,
        "description" character varying,
        "color" character varying NOT NULL DEFAULT 'gray',
        "priority" integer NOT NULL DEFAULT 0,
        "min_r" smallint, "max_r" smallint,
        "min_f" smallint, "max_f" smallint,
        "min_m" smallint, "max_m" smallint,
        "min_spent" numeric(12,2),
        "min_orders" integer,
        "max_days_since_purchase" integer,
        "is_active" boolean NOT NULL DEFAULT true,
        "system_role" character varying,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_rfm_segments" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_rfm_segments_key" ON "rfm_segments" ("key")`,
    );

    // Partial unique index: at most one row may claim a given system role, but any number of
    // ordinary rule-driven segments may exist alongside them.
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_rfm_segments_system_role" ON "rfm_segments" ("system_role") WHERE "system_role" IS NOT NULL`,
    );

    await queryRunner.query(`
      INSERT INTO "rfm_segments"
        ("key", "label", "description", "color", "priority",
         "min_r", "max_r", "min_f", "max_f", "min_m", "max_m",
         "min_spent", "min_orders", "system_role")
      VALUES
        ('prospect', 'بدون خرید',      'ثبت‌نام کرده اما هنوز خریدی نداشته',        'gray',    100, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'no_purchase'),
        ('lost',     'از دست‌رفته',     'مدت زیادی است خریدی نداشته‌اند',            'red',      10, NULL,    1, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
        ('at_risk',  'در معرض ریزش',   'قبلاً فعال بودند، مدتی است خرید نکرده‌اند',  'amber',    20,    2,    2, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
        ('champion', 'قهرمان (VIP)',   'خرید زیاد و اخیر — ارزشمندترین مشتریان',    'primary',  30,    3, NULL,    4, NULL,    4, NULL, 5000000, 2, NULL),
        ('loyal',    'وفادار',          'خریدهای مکرر و پایدار',                     'blue',     40,    3, NULL,    3, NULL, NULL, NULL, NULL, NULL, NULL),
        ('new',      'تازه‌وارد',        'اولین خرید تازه انجام شده',                  'cyan',     50,    4, NULL, NULL,    1, NULL, NULL, NULL, NULL, NULL),
        ('active',   'فعال',            'خرید در بازه‌ی اخیر',                        'green',    60,    3, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)
      ON CONFLICT ("key") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "rfm_segments"`);
  }
}
