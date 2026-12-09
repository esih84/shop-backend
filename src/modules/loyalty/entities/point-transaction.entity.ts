import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
  CreateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';

export enum PointTransactionType {
  /** Points from a paid order. */
  EARN = 'earn',
  /** Points spent: a reward, or a discount at checkout. */
  REDEEM = 'redeem',
  EXPIRE = 'expire',
  /** A manual correction by an admin. */
  ADJUST = 'adjust',
  /** Gift and journey points. */
  BONUS = 'bonus',
  /** Points spent at checkout, given back because that order was cancelled. */
  REFUND = 'refund',
  /** A grant taken back because its order was cancelled or refunded. */
  REVERSAL = 'reversal',
}

/**
 * The club ledger: one row per movement, never deleted. A positive row is also a "lot": its
 * `remaining` is what is left of it to spend or expire, so points are spent oldest-first and
 * expire per grant.
 */
@Entity('point_transactions')
@Index('IDX_point_transactions_active_key', ['userId', 'idempotencyKey'], {
  unique: true,
  where: '"idempotency_key" IS NOT NULL AND "reversed_at" IS NULL',
})
@Index('IDX_point_transactions_open_lots', ['userId', 'expiresAt'], { where: '"remaining" > 0' })
export class PointTransaction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  /** Signed amount of the movement. */
  @Column({ type: 'int' })
  points: number;

  @Index()
  @Column({ type: 'enum', enum: PointTransactionType })
  type: PointTransactionType;

  /** What the customer reads in the points history. */
  @Column()
  reason: string;

  @Column({ name: 'reference_type', nullable: true })
  referenceType?: string;

  @Column({ name: 'reference_id', nullable: true })
  referenceId?: string;

  @Column({ name: 'order_id', nullable: true })
  orderId?: string;

  /**
   * What makes a grant happen once: `order:<id>`, `gift:pet`, `journey:v1:mid`… Unique per
   * customer among rows not reversed, so a replayed event or a concurrent request cannot pay
   * twice, while a reversed grant can be earned again.
   */
  @Column({ name: 'idempotency_key', type: 'varchar', nullable: true })
  idempotencyKey?: string | null;

  /** Positive rows: points of this grant still unspent and unexpired. */
  @Column({ type: 'int', default: 0 })
  remaining: number;

  /** Positive rows: points of this grant that expired. */
  @Column({ name: 'expired_points', type: 'int', default: 0 })
  expiredPoints: number;

  /** Gift points not spendable until the first paid order. */
  @Column({ default: false })
  locked: boolean;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt?: Date | null;

  /** Set on a grant that was taken back; the taking back is its own REVERSAL row. */
  @Column({ name: 'reversed_at', type: 'timestamptz', nullable: true })
  reversedAt?: Date | null;

  /** Spendable balance right after this movement. */
  @Column({ name: 'balance_after', type: 'int', nullable: true })
  balanceAfter?: number | null;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
