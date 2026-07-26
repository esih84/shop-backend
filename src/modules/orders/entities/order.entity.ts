import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { OrderItem } from './order-item.entity';
import { CancellationReason } from '../../cancellation-reasons/entities/cancellation-reason.entity';

export enum OrderStatus {
  AWAITING_PAYMENT = 'awaiting_payment',
  PAID = 'paid',
  PROCESSING = 'processing',
  SHIPPED = 'shipped',
  DELIVERED = 'delivered',
  CANCELLED = 'cancelled',
  REFUNDED = 'refunded',
}

/** Shipping methods. Adding a new method = one line here + one item in the frontend's SHIPPING_METHODS. */
export enum ShippingMethod {
  TIPAX = 'tipax',
  POST = 'post',
}

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ name: 'order_number', nullable: true })
  orderNumber?: string;

  @Index()
  @Column({ name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @OneToMany(() => OrderItem, (item) => item.order, { cascade: true })
  items: OrderItem[];

  @Column({
    name: 'total_amount',
    type: 'decimal',
    precision: 12,
    scale: 2,
  })
  totalAmount: number;

  @Column({
    name: 'discount_amount',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  discountAmount: number;

  @Column({
    name: 'final_amount',
    type: 'decimal',
    precision: 12,
    scale: 2,
  })
  finalAmount: number;

  @Column({ name: 'coupon_code', nullable: true })
  couponCode?: string;

  @Column({ name: 'points_redeemed', type: 'int', default: 0 })
  pointsRedeemed: number;

  @Column({
    type: 'enum',
    enum: OrderStatus,
    default: OrderStatus.AWAITING_PAYMENT,
  })
  status: OrderStatus;

  @Column({ type: 'jsonb', name: 'shipping_address', nullable: true })
  shippingAddress?: Record<string, unknown>;

  @Column({
    type: 'enum',
    enum: ShippingMethod,
    name: 'shipping_method',
    nullable: true,
  })
  shippingMethod?: ShippingMethod;

  /** Successful payment time (for recency/monetary reporting and the repurchase window). */
  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt?: Date;

  /** Why the order was cancelled (set on both auto and manual cancellation). */
  @Column({ name: 'cancellation_reason_id', nullable: true })
  cancellationReasonId?: string;

  @ManyToOne(() => CancellationReason, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'cancellation_reason_id' })
  cancellationReason?: CancellationReason;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt?: Date;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
