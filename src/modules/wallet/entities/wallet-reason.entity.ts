import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

/** Which manual movements a reason can be picked for. */
export enum WalletReasonDirection {
  CREDIT = 'credit',
  DEBIT = 'debit',
  BOTH = 'both',
}

/**
 * Why an admin moved money by hand («جبران تأخیر ارسال», «اصلاح خطای ثبت»…). Managed in the
 * panel; every manual credit or debit names one, so the shop can see what its credits went to.
 * Automatic movements (order payment, refund, import) keep their system type instead.
 *
 * A reason used by a movement is never deleted, only switched off, so the history keeps it.
 */
@Entity('wallet_reasons')
export class WalletReason {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_wallet_reasons' })
  id: string;

  /** Shown to the customer as the movement's description unless the admin writes another. */
  @Column()
  label: string;

  @Column({ type: 'enum', enum: WalletReasonDirection, default: WalletReasonDirection.BOTH })
  direction: WalletReasonDirection;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ type: 'int', default: 0 })
  order: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
