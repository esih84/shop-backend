import { Entity, PrimaryColumn, Column, UpdateDateColumn } from "typeorm";
import type { IntegrationValue } from "../integrations.definitions";

/**
 * The admin's saved state of one integration. An integration that was never
 * touched has no row and is treated as disabled with its registry defaults.
 */
@Entity("integrations")
export class Integration {
  /** Key from the registry, e.g. `clarity`. */
  @PrimaryColumn({ type: "varchar", length: 64 })
  key: string;

  @Column({ type: "boolean", default: false })
  enabled: boolean;

  /** Field values by field key; keys missing here fall back to the registry default. */
  @Column({ type: "jsonb", default: () => "'{}'" })
  config: Record<string, IntegrationValue>;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
