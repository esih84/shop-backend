import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from "typeorm";
import { CRM_COLORS, CrmColor } from "./crm-colors";

/**
 * Colour tokens a segment may carry. Re-exported from the shared CRM list so segments and
 * customer tags always offer the same palette.
 */
export const SEGMENT_COLORS = CRM_COLORS;
export type SegmentColor = CrmColor;

/**
 * Roles the segmentation engine hands out itself rather than by matching rules.
 * `no_purchase` covers customers who have never bought: they have no R/F/M scores at all,
 * so no range rule could ever match them.
 */
export const SEGMENT_SYSTEM_ROLES = ["no_purchase"] as const;
export type SegmentSystemRole = (typeof SEGMENT_SYSTEM_ROLES)[number];

/**
 * One customer segment, defined as data instead of code.
 *
 * A segment is a rule over the R/F/M quintile scores (1..5), optionally narrowed by absolute
 * thresholds. During recomputation each buyer is matched against the active segments in
 * `priority` order and takes the first one that fits; a buyer matching none is left with a
 * NULL segment, which surfaces in the dashboard as "unclassified" so a gap in the rules is
 * visible rather than silent.
 *
 * A NULL bound means "unbounded on that side", so a segment with every bound NULL is a
 * catch-all.
 */
@Entity("rfm_segments")
export class RfmSegment {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  /** Stable machine key — this is what gets stored in users.rfm_segment. */
  @Index({ unique: true })
  @Column()
  key: string;

  /** Persian display label shown in the dashboard. */
  @Column()
  label: string;

  /** Short explanation shown on the segment card. */
  @Column({ nullable: true })
  description?: string;

  @Column({ default: "gray" })
  color: SegmentColor;

  /** Evaluation order; lower runs first and the first match wins. */
  @Column({ type: "int", default: 0 })
  priority: number;

  // ---- R/F/M score bounds (1..5, NULL = unbounded) ----
  // Typed `number | null` rather than optional: null is a value the operator can set, since
  // removing a bound is how a segment is widened.

  @Column({ name: "min_r", type: "smallint", nullable: true })
  minR: number | null;

  @Column({ name: "max_r", type: "smallint", nullable: true })
  maxR: number | null;

  @Column({ name: "min_f", type: "smallint", nullable: true })
  minF: number | null;

  @Column({ name: "max_f", type: "smallint", nullable: true })
  maxF: number | null;

  @Column({ name: "min_m", type: "smallint", nullable: true })
  minM: number | null;

  @Column({ name: "max_m", type: "smallint", nullable: true })
  maxM: number | null;

  // ---- Optional absolute guards ----
  // The quintile scores are relative to the customer base, so in a young shop the top 20%
  // may still be small spenders. These let a segment demand real numbers on top of the rank.

  @Column({
    name: "min_spent",
    type: "decimal",
    precision: 12,
    scale: 2,
    nullable: true,
  })
  minSpent: number | null;

  @Column({ name: "min_orders", type: "int", nullable: true })
  minOrders: number | null;

  @Column({ name: "max_days_since_purchase", type: "int", nullable: true })
  maxDaysSincePurchase: number | null;

  @Column({ name: "is_active", default: true })
  isActive: boolean;

  /** Set on segments the engine assigns directly. Those rows cannot be deleted or re-keyed. */
  @Column({ name: "system_role", type: "varchar", nullable: true })
  systemRole?: SegmentSystemRole;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
