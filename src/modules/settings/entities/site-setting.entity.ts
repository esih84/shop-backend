import { Entity, PrimaryColumn, Column, UpdateDateColumn } from "typeorm";
import type { SettingValue } from "../settings.definitions";

/**
 * One admin-overridden setting.
 *
 * Only overrides live here — a key that was never edited simply has no row and
 * falls back to its default in `settings.definitions.ts`. That keeps the table
 * tiny and lets new settings ship without a data migration.
 */
@Entity("site_settings")
export class SiteSetting {
  /** Dotted key from the registry, e.g. `home.productsTitle`. */
  @PrimaryColumn({ type: "varchar", length: 128 })
  key: string;

  /** jsonb so a setting can be a string, a number, or a boolean. */
  @Column({ type: "jsonb" })
  value: SettingValue;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
