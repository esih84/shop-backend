import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';

export enum WalletWithdrawalStatus {
  /** Waiting for an admin; the amount is held in the wallet. */
  PENDING = 'pending',
  /** The admin transferred the money; it left the balance. */
  PAID = 'paid',
  /** Refused by an admin; the hold was given back. */
  REJECTED = 'rejected',
  /** Withdrawn by the customer before it was handled; the hold was given back. */
  CANCELLED = 'cancelled',
}

/**
 * A customer's request to have wallet money sent to their bank account (IBAN). The money is held
 * while it waits, so it cannot also be spent at checkout; an admin transfers it by hand and records
 * the bank's tracking code, or rejects it. A customer has at most one pending request.
 */
@Entity('wallet_withdrawals')
@Index('IDX_wallet_withdrawals_status_created', ['status', 'createdAt'])
@Index('UQ_wallet_withdrawals_pending_user', ['userId'], {
  unique: true,
  where: `"status" = 'pending'`,
})
export class WalletWithdrawal {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_wallet_withdrawals' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'FK_wallet_withdrawals_user' })
  user: User;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  amount: number;

  /** Normalised: `IR` and 24 digits. */
  @Column({ type: 'varchar', length: 26 })
  iban: string;

  @Column({ name: 'holder_name' })
  holderName: string;

  @Column({ type: 'enum', enum: WalletWithdrawalStatus, default: WalletWithdrawalStatus.PENDING })
  status: WalletWithdrawalStatus;

  /** The bank transfer's reference, entered when the admin marks it paid. */
  @Column({ name: 'tracking_code', type: 'varchar', nullable: true })
  trackingCode?: string | null;

  /** Shown to the customer when the request is rejected. */
  @Column({ name: 'reject_reason', type: 'text', nullable: true })
  rejectReason?: string | null;

  @Column({ name: 'processed_by_id', type: 'uuid', nullable: true })
  processedById?: string | null;

  @Column({ name: 'processed_at', type: 'timestamptz', nullable: true })
  processedAt?: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
