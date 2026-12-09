import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { Role } from '../../../common/decorators/roles.decorator';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ unique: true })
  phone: string;

  @Column({ nullable: true })
  email?: string;

  @Column({ name: 'first_name', nullable: true })
  firstName?: string;

  @Column({ name: 'last_name', nullable: true })
  lastName?: string;

  @Column({ name: 'birth_date', type: 'date', nullable: true })
  birthDate?: Date;

  @Column({ type: 'enum', enum: Role, default: Role.USER })
  role: Role;

  /**
   * bcrypt hash, only set for accounts that sign in to the dashboard. Null for
   * customers, who authenticate with an SMS one-time code.
   *
   * `select: false` is what keeps the hash out of every ordinary find. No
   * ClassSerializerInterceptor is registered (see main.ts), so `@Exclude()`
   * would be a no-op and the hash would ride along in /users/me and
   * /crm/customers. The login path re-selects it explicitly with addSelect().
   */
  @Column({ nullable: true, select: false })
  password?: string;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ name: 'referral_code', nullable: true, unique: true })
  referralCode?: string;

  @Column({ name: 'referred_by', nullable: true })
  referredBy?: string;

  // ---- CRM/RFM fields (updated based on paid orders) ----

  /** Time of the last successful (paid) purchase — basis for Recency. */
  @Column({ name: 'last_purchase_at', type: 'timestamptz', nullable: true })
  lastPurchaseAt?: Date;

  /** Time of the first successful purchase. */
  @Column({ name: 'first_purchase_at', type: 'timestamptz', nullable: true })
  firstPurchaseAt?: Date;

  /** Total amount of paid purchases — basis for Monetary. */
  @Column({
    name: 'total_spent',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  totalSpent: number;

  /** Number of paid orders — basis for Frequency. */
  @Column({ name: 'order_count', type: 'int', default: 0 })
  orderCount: number;

  /** Amount of the last purchase. */
  @Column({
    name: 'last_order_amount',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  lastOrderAmount?: number;

  /** RFM scores (1..5) — filled by the batch recomputation. */
  @Column({ name: 'rfm_r', type: 'smallint', nullable: true })
  rfmR?: number;

  @Column({ name: 'rfm_f', type: 'smallint', nullable: true })
  rfmF?: number;

  @Column({ name: 'rfm_m', type: 'smallint', nullable: true })
  rfmM?: number;

  /** Customer segment label (champion/loyal/at_risk/lost/new). */
  @Index()
  @Column({ name: 'rfm_segment', nullable: true })
  rfmSegment?: string;

  /**
   * Channel that brought the customer in: the first channel of their first paid order. Set once,
   * from the `order.paid` event, and never overwritten.
   */
  @Index('IDX_users_acquisition_channel')
  @Column({ name: 'acquisition_channel', type: 'varchar', length: 32, nullable: true })
  acquisitionChannel?: string | null;

  /** Opt-out from promotional SMS (campaigns exclude these users). */
  @Column({ name: 'sms_opt_out', default: false })
  smsOptOut: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
