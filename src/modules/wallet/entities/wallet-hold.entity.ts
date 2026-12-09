import { Entity, PrimaryGeneratedColumn, Column, Index, CreateDateColumn, UpdateDateColumn } from 'typeorm';

export enum WalletHoldStatus {
  /** Set aside while the order waits for the gateway. */
  ACTIVE = 'active',
  /** The order was paid; the amount left the balance. */
  CAPTURED = 'captured',
  /** The order was cancelled unpaid; the amount is spendable again. */
  RELEASED = 'released',
}

/**
 * Wallet money set aside for one unpaid order. It keeps the amount from being spent twice while
 * the rest of the order is paid at the gateway, and makes capture and release idempotent.
 */
@Entity('wallet_holds')
export class WalletHold {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_wallet_holds' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Index('UQ_wallet_holds_order', { unique: true })
  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  amount: number;

  @Column({ type: 'enum', enum: WalletHoldStatus, default: WalletHoldStatus.ACTIVE })
  status: WalletHoldStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
