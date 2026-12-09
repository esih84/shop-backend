import { Entity, PrimaryColumn, Column, OneToOne, JoinColumn, UpdateDateColumn, Check } from 'typeorm';
import { User } from '../../users/entities/user.entity';

/**
 * A customer's wallet: one row per customer, created on the first movement.
 *
 * `balance` is the sum of the ledger (`wallet_transactions`); it is kept here so a payment can
 * lock one row instead of summing the history. `held` is the part of it set aside for unpaid
 * orders (`wallet_holds`), so what the customer can spend is `balance - held`. Both are Toman.
 */
@Entity('wallets')
@Check('CHK_wallets_amounts', '"held" >= 0 AND "balance" >= "held"')
export class Wallet {
  @PrimaryColumn({ name: 'user_id', type: 'uuid', primaryKeyConstraintName: 'PK_wallets_user' })
  userId: string;

  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'FK_wallets_user' })
  user: User;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  balance: number;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  held: number;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
