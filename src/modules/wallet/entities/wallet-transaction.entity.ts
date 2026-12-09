import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { WalletReason } from './wallet-reason.entity';

export enum WalletTransactionType {
  /** Part or all of an order paid from the wallet. */
  ORDER_PAYMENT = 'order_payment',
  /** Money of a cancelled or refunded paid order given back. */
  ORDER_REFUND = 'order_refund',
  /** Added by an admin (compensation, correction). */
  ADMIN_CREDIT = 'admin_credit',
  /** Taken off by an admin (correction). */
  ADMIN_DEBIT = 'admin_debit',
  /** A balance carried over from the previous site. */
  MIGRATION = 'migration',
  /** Sent to the customer's bank account (a paid withdrawal request). */
  WITHDRAWAL = 'withdrawal',
}

/**
 * The wallet ledger: one row per movement of money, never updated or deleted. `amount` is
 * signed; `balanceAfter` is the wallet's balance right after it, so the history can be read
 * without summing it.
 */
@Entity('wallet_transactions')
@Index('IDX_wallet_transactions_user_created', ['userId', 'createdAt'])
export class WalletTransaction {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_wallet_transactions' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'enum', enum: WalletTransactionType })
  type: WalletTransactionType;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  amount: number;

  @Column({ name: 'balance_after', type: 'decimal', precision: 14, scale: 2 })
  balanceAfter: number;

  /** What the customer reads in the wallet history. */
  @Column()
  description: string;

  @Index('IDX_wallet_transactions_order')
  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId?: string | null;

  /** Why an admin moved the money; empty for automatic movements. */
  @Index('IDX_wallet_transactions_reason')
  @Column({ name: 'reason_id', type: 'uuid', nullable: true })
  reasonId?: string | null;

  @ManyToOne(() => WalletReason, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'reason_id', foreignKeyConstraintName: 'FK_wallet_transactions_reason' })
  reason?: WalletReason | null;

  /** The admin who made a manual movement. */
  @Column({ name: 'created_by_id', type: 'uuid', nullable: true })
  createdById?: string | null;

  /** The admin's internal note on a manual movement; never shown to the customer. */
  @Column({ type: 'text', nullable: true })
  note?: string | null;

  /**
   * What makes a movement happen once: `order:<id>:pay`, `order:<id>:refund`, `admin:<uuid>`,
   * `wp:<id>`… A replayed callback or a double click hits the unique index instead of paying twice.
   */
  @Index('UQ_wallet_transactions_key', { unique: true })
  @Column({ name: 'idempotency_key' })
  idempotencyKey: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
