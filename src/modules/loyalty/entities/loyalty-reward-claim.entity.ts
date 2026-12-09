import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import type { RewardKind } from './loyalty-reward.entity';

/**
 * A reward a customer took. The reward's terms are copied in, so editing or removing it in the
 * panel never changes what a customer already holds.
 */
@Entity('loyalty_reward_claims')
@Index('UQ_loyalty_reward_claims_request', ['userId', 'requestKey'], { unique: true })
export class LoyaltyRewardClaim {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('IDX_loyalty_reward_claims_user')
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Index('IDX_loyalty_reward_claims_reward')
  @Column({ name: 'reward_id', type: 'uuid', nullable: true })
  rewardId?: string | null;

  @Column()
  title: string;

  @Column({ type: 'varchar' })
  kind: RewardKind;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  value: number;

  @Column({ type: 'int' })
  points: number;

  @Index('IDX_loyalty_reward_claims_coupon')
  @Column({ name: 'coupon_id', type: 'uuid', nullable: true })
  couponId?: string | null;

  @Column({ name: 'coupon_code', type: 'varchar', nullable: true })
  couponCode?: string | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt?: Date | null;

  /**
   * The client's Idempotency-Key: a retried or double-clicked request returns this claim
   * instead of spending the points twice.
   */
  @Column({ name: 'request_key', type: 'varchar' })
  requestKey: string;

  @Index('IDX_loyalty_reward_claims_created')
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
