import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";

/**
 * The single row that holds the admin-tunable RFM thresholds.
 *
 * The id is a fixed constant rather than generated: the table is a singleton by
 * construction, so no unique guard column is needed and a concurrent write can
 * never produce a second row. The row itself is created by the CreateRfmSettings
 * migration, seeded with DEFAULT_THRESHOLDS.
 */
export const RFM_SETTINGS_ID = "00000000-0000-0000-0000-000000000001";

@Entity("rfm_settings")
export class RfmSettings {
  @PrimaryColumn("uuid")
  id: string;

  /** Minimum total amount (Toman) for the "champion/VIP" segment. */
  @Column({
    name: "champion_min_spent",
    type: "decimal",
    precision: 12,
    scale: 2,
    default: 5000000,
  })
  championMinSpent: number;

  /** Days since the last purchase after which a customer counts as "at risk". */
  @Column({ name: "at_risk_days", type: "int", default: 60 })
  atRiskDays: number;

  /** Days since the last purchase after which a customer counts as "lost". */
  @Column({ name: "lost_days", type: "int", default: 120 })
  lostDays: number;

  /** Minimum number of orders for the "loyal" segment. */
  @Column({ name: "loyal_min_orders", type: "int", default: 3 })
  loyalMinOrders: number;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
