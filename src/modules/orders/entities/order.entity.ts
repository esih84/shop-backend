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

/** Where the order came from: the customer's own checkout, or an admin typing it in for them. */
export enum OrderSource {
  STOREFRONT = 'storefront',
  ADMIN = 'admin',
}

export enum OrderStatus {
  AWAITING_PAYMENT = 'awaiting_payment',
  PAID = 'paid',
  PROCESSING = 'processing',
  SHIPPED = 'shipped',
  DELIVERED = 'delivered',
  CANCELLED = 'cancelled',
  REFUNDED = 'refunded',
}

/**
 * Recipient/delivery details as they were when the order was placed. Stored as a snapshot so a
 * later edit to the customer's address book never rewrites the shipment of a past order.
 */
export interface ShippingAddressSnapshot {
  firstName: string;
  lastName: string;
  city: string;
  address: string;
  plaque: string;
  /**
   * 10 digits; required for post/courier shipping labels, and so required at storefront
   * checkout. Optional here because orders placed before it was collected have none, and an
   * admin taking an order over the phone does not always have it at hand.
   */
  postalCode?: string;
  province?: string;
  petName?: string;
  note?: string;
}

/**
 * Profit of an order. Not stored — computed from the per-line cost snapshots and attached
 * only on the admin order paths (`OrdersService.attachProfit`).
 */
export interface OrderProfit {
  /** Sum of the line profits, over the lines that carry a cost snapshot. */
  gross: number;
  /**
   * `gross` minus the order-level discount (coupon + redeemed points), which is never spread
   * over the lines. Null unless every line is costed: taking the whole discount out of a
   * partial gross would understate the profit by an unknown amount.
   */
  net: number | null;
  /** True when every line of the order carries a cost snapshot. */
  fullyCosted: boolean;
  /** How many lines have no cost snapshot — what the admin has to fill in to get a net figure. */
  itemsWithoutCost: number;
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

  /**
   * Storefront checkout, or an order an admin placed on the customer's behalf. Admin orders skip
   * the cart entirely and may carry hand-typed unit prices, so reports that assume catalogue
   * pricing can tell the two apart.
   */
  @Index()
  @Column({ type: 'enum', enum: OrderSource, default: OrderSource.STOREFRONT })
  source: OrderSource;

  /** The admin who placed the order (only for `source = admin`). */
  @Column({ name: 'created_by_id', nullable: true })
  createdById?: string;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by_id' })
  createdBy?: User;

  /** Internal note the admin typed when placing the order. Never shown to the customer. */
  @Column({ name: 'admin_note', type: 'text', nullable: true })
  adminNote?: string;

  /**
   * Key of the public payment page (`/p/<token>`), so a customer can pay without signing in.
   * Unguessable and rotatable: issuing a new link replaces the old one, which stops working.
   */
  @Index({ unique: true })
  @Column({ name: 'payment_link_token', type: 'varchar', nullable: true })
  paymentLinkToken?: string | null;

  /**
   * When the link stops accepting payment. Kept in step with the unpaid-order TTL — past it the
   * expiry job cancels the order and returns its reserved stock, so the link must die with it.
   */
  @Column({
    name: 'payment_link_expires_at',
    type: 'timestamptz',
    nullable: true,
  })
  paymentLinkExpiresAt?: Date | null;

  @Column({ type: 'jsonb', name: 'shipping_address', nullable: true })
  shippingAddress?: ShippingAddressSnapshot;

  /** Slug of the chosen shipping method, as defined in the `shipping_methods` table. */
  @Column({ name: 'shipping_method', nullable: true })
  shippingMethod?: string;

  /**
   * The method's label at the time of ordering. Snapshotted like the address so
   * renaming or deleting a shipping method never rewrites a past order.
   */
  @Column({ name: 'shipping_method_label', nullable: true })
  shippingMethodLabel?: string;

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

  /** Not a database column — attached on the admin paths only. See `OrderProfit`. */
  profit?: OrderProfit;

  /**
   * Shareable URL of `paymentLinkToken`, built from the storefront address. Not a database
   * column: it is assembled on the admin paths so the dashboard never has to know how a payment
   * link is shaped.
   */
  paymentUrl?: string;
}
