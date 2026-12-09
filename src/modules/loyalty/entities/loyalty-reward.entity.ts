import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * What a reward turns into. Stored as varchar rather than a Postgres enum so a new kind is a
 * code change only.
 */
export const REWARD_KINDS = [
  /** A personal code for a fixed amount off the order. */
  'fixed_coupon',
  /** A personal code for a percentage off (capped by `maxDiscount`). */
  'percent_coupon',
  /** A personal code for a fixed amount towards delivery. */
  'shipping_coupon',
  /** Points given to the kindness packs; nothing is issued to the customer. */
  'donation',
] as const;

export type RewardKind = (typeof REWARD_KINDS)[number];

/** The reward catalogue, managed from the panel. */
@Entity('loyalty_rewards')
export class LoyaltyReward {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  title: string;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  /** An icon key from the settings icon list (`SETTING_ICONS`). */
  @Column({ type: 'varchar', nullable: true })
  icon?: string | null;

  @Column({ type: 'varchar' })
  kind: RewardKind;

  /** Toman for fixed and shipping codes, percent for percentage codes; unused for donations. */
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  value: number;

  /** Cap of a percentage code. */
  @Column({ name: 'max_discount', type: 'decimal', precision: 12, scale: 2, nullable: true })
  maxDiscount?: number | null;

  /** Smallest cart the issued code works on. */
  @Column({ name: 'min_purchase', type: 'decimal', precision: 12, scale: 2, default: 0 })
  minPurchase: number;

  @Column({ name: 'cost_points', type: 'int' })
  costPoints: number;

  /** Paid, not cancelled orders the customer must already have. */
  @Column({ name: 'min_prior_orders', type: 'int', default: 0 })
  minPriorOrders: number;

  /** Lowest tier allowed to take it; null = every tier. */
  @Column({ name: 'min_tier_id', type: 'uuid', nullable: true })
  minTierId?: string | null;

  /** How many times one customer may take it; null = no limit. */
  @Column({ name: 'per_user_limit', type: 'int', nullable: true })
  perUserLimit?: number | null;

  /** Days a customer waits between two of it; null or 0 = no wait. */
  @Column({ name: 'cooldown_days', type: 'int', nullable: true })
  cooldownDays?: number | null;

  /** Days the issued code stays valid; 0 = no expiry. */
  @Column({ name: 'valid_days', type: 'int', default: 60 })
  validDays: number;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
