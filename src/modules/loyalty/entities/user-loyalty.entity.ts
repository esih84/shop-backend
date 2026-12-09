import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { LoyaltyTier } from './loyalty-tier.entity';

/**
 * A customer's club account: the balances below are running totals of `point_transactions`,
 * kept on this row so every write can lock it (`SELECT … FOR UPDATE`) and so serialise all
 * point movements of one customer.
 */
@Entity('user_loyalty')
export class UserLoyalty {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  /** Membership number shown on the club card; filled by the database from a sequence. */
  @Index('UQ_user_loyalty_member_code', { unique: true })
  @Column({ name: 'member_code', type: 'varchar', nullable: true, insert: false, update: false })
  memberCode?: string | null;

  @Column({ name: 'tier_id', nullable: true })
  tierId?: string | null;

  @ManyToOne(() => LoyaltyTier, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'tier_id' })
  tier?: LoyaltyTier;

  /**
   * Points earned in total (lifetime), the basis of the tier. Spending never lowers it; a
   * reversed grant (its order was cancelled) does.
   */
  @Column({ name: 'total_points', type: 'int', default: 0 })
  totalPoints: number;

  /** Spendable points. May go negative when points already spent are taken back. */
  @Column({ name: 'available_points', type: 'int', default: 0 })
  availablePoints: number;

  /** Gift points waiting for the customer's first paid order. */
  @Column({ name: 'locked_points', type: 'int', default: 0 })
  lockedPoints: number;

  /** Paid amount of the orders that earned points and were not cancelled. */
  @Column({ name: 'total_spent', type: 'decimal', precision: 12, scale: 2, default: 0 })
  totalSpent: number;

  /** Number of those orders. */
  @Column({ name: 'lifetime_orders', type: 'int', default: 0 })
  lifetimeOrders: number;

  /** When the customer first used the club while it was switched on; null until then. */
  @Column({ name: 'activated_at', type: 'timestamptz', nullable: true })
  activatedAt?: Date | null;

  /** Once set, gift points are never locked again (even if that first order is cancelled). */
  @Column({ name: 'gifts_unlocked_at', type: 'timestamptz', nullable: true })
  giftsUnlockedAt?: Date | null;

  @CreateDateColumn({ name: 'joined_at' })
  joinedAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
