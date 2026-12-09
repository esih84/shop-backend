import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import type { CostRule } from '../profit-rules.util';

export enum ProfitCalculationStatus {
  /** Saved, nothing written to the orders yet. */
  DRAFT = 'draft',
  /** Its costs were written onto the uncosted order lines. */
  APPLIED = 'applied',
  /** Applied, then undone; editable and appliable again. */
  REVERTED = 'reverted',
}

export type ProfitRangeType = 'orders' | 'dates';

/** Snapshot of the figures the calculation produced the last time it was saved or applied. */
export interface ProfitCalculationSummary {
  orders: number;
  revenue: number;
  costedRevenue: number;
  grossProfit: number;
  netProfit: number;
  /** Lines with no cost at all, neither stored nor from a rule. */
  uncostedItems: number;
  /** Lines without a stored cost that the rules price. */
  ruleCostedItems: number;
  conflicts: number;
}

/** A line the calculation filled when applied, with the cost it wrote (for a safe revert). */
export interface AppliedItem {
  id: string;
  cost: number;
}

/**
 * A saved profit calculation: a range of paid orders plus the admin's cost rules for the
 * lines that had no purchase-price snapshot. Applying it writes those costs onto the empty
 * lines only. Admin-only, like every cost figure — the controller is `@Roles(ADMIN)` as a whole.
 */
@Entity('profit_calculations')
export class ProfitCalculation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  title?: string | null;

  @Column({ name: 'range_type', type: 'varchar', length: 16 })
  rangeType: ProfitRangeType;

  @Column({ name: 'from_order_id', type: 'uuid', nullable: true })
  fromOrderId?: string | null;

  @Column({ name: 'to_order_id', type: 'uuid', nullable: true })
  toOrderId?: string | null;

  @Column({ name: 'from_order_number', type: 'varchar', nullable: true })
  fromOrderNumber?: string | null;

  @Column({ name: 'to_order_number', type: 'varchar', nullable: true })
  toOrderNumber?: string | null;

  @Column({ name: 'from_date', type: 'timestamptz', nullable: true })
  fromDate?: Date | null;

  @Column({ name: 'to_date', type: 'timestamptz', nullable: true })
  toDate?: Date | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  rules: CostRule[];

  @Column({ type: 'jsonb', nullable: true })
  summary?: ProfitCalculationSummary | null;

  @Index('IDX_profit_calculations_status')
  @Column({ type: 'varchar', length: 16, default: ProfitCalculationStatus.DRAFT })
  status: ProfitCalculationStatus;

  /** Kept out of list responses; loaded only where apply/revert needs it. */
  @Column({ name: 'applied_items', type: 'jsonb', default: () => "'[]'", select: false })
  appliedItems?: AppliedItem[];

  @Column({ name: 'applied_at', type: 'timestamptz', nullable: true })
  appliedAt?: Date | null;

  @Column({ name: 'created_by_id', type: 'uuid', nullable: true })
  createdById?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
