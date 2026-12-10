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
import type { OrderChannel } from '../../../common/contracts/attribution.contract';
import type { OrderRevision } from './order-revision.entity';
import type { OrderChangeSummary } from '../order-edit.util';

/**
 * Where the order came from: the customer's own checkout (signed in, or as a guest without a
 * verified session), or an admin typing it in for them.
 */
export enum OrderSource {
  STOREFRONT = 'storefront',
  ADMIN = 'admin',
  /** Storefront checkout without sign-in; the order belongs to the account behind the typed phone. */
  GUEST = 'guest',
}

export enum OrderStatus {
  AWAITING_PAYMENT = 'awaitingpayment',
  PAID = 'paid',
  PROCESSING = 'processing',
  PACKED = 'packed',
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
  /** Empty when the shipping method does not need an address (e.g. freight-terminal pickup). */
  address?: string;
  plaque?: string;
  /**
   * 10 digits; required for post/courier shipping labels, and so required at storefront
   * checkout unless the shipping method needs no address. Optional here because orders placed before it was collected have none, and an
   * admin taking an order over the phone does not always have it at hand.
   */
  postalCode?: string;
  province?: string;
  petName?: string;
  /** Optional pet type chosen with the pet name (dog / cat / bird / other). */
  petType?: string;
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
   * `gross` minus the costed lines' share of the order-level discount (coupon + redeemed
   * points), the discount being spread over the lines by price. Null only when no line is costed.
   */
  net: number | null;
  /** True when every line of the order carries a cost snapshot. */
  fullyCosted: boolean;
  /** How many lines have no cost snapshot — what the admin has to fill in to get a net figure. */
  itemsWithoutCost: number;
}

@Entity('orders')
export class Order {
  @Column('uuid',{name:'warehouse_id',nullable:true}) warehouseId?: string;
  @Column({name:'warehouse_label',nullable:true}) warehouseLabel?: string;
  @Column({name:'warehouse_city',nullable:true}) warehouseCity?: string;
  @Column('timestamptz',{name:'shipped_at',nullable:true}) shippedAt?: Date;
  @Column('uuid',{name:'shipped_by',nullable:true}) shippedBy?: string;
  @Column({name:'tracking_code',nullable:true}) trackingCode?: string;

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

  /**
   * Toman taken off for `pointsRedeemed`, fixed when the order is placed. Stored rather than
   * recomputed so a change to the point value in the panel never re-prices an unpaid order.
   */
  @Column({
    name: 'points_discount_amount',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  pointsDiscountAmount: number;

  /**
   * Part of `finalAmount` paid from the customer's wallet; the gateway is asked for the rest.
   * Set aside (held) when the order is placed, charged when it is paid. A payment method, not a
   * discount: revenue and discounts are unaffected by it.
   */
  @Column({
    name: 'wallet_amount',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  walletAmount: number;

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

  /**
   * Marketing channel the order is credited to: the last non-direct visit before it, or the
   * channel the admin picked for a manual order. Separate from `source`, which only says who
   * typed the order in. Null for orders placed before tracking existed, or with no visit on record.
   */
  @Index('IDX_orders_channel')
  @Column({ type: 'varchar', length: 32, nullable: true })
  channel?: OrderChannel | null;

  /** Channel of the earliest visit before the order — what first brought the customer in. */
  @Column({ name: 'first_channel', type: 'varchar', length: 32, nullable: true })
  firstChannel?: OrderChannel | null;

  /** utm_campaign of the credited visit. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  campaign?: string | null;

  /**
   * Internal note kept by the admins (set when placing a manual order, editable on any order).
   * Never shown to the customer: `select: false` keeps it out of every default read, and only
   * the admin order paths load it explicitly (`OrdersService.attachAdminNotes`).
   */
  @Column({ name: 'admin_note', type: 'text', nullable: true, select: false })
  adminNote?: string | null;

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

  /**
   * Last time an admin changed the lines (see `OrderRevision`). Lets the order list show an
   * "edited" chip, and the detail read skip the revisions query for the many orders never edited.
   */
  @Column({ name: 'edited_at', type: 'timestamptz', nullable: true })
  editedAt?: Date | null;

  /**
   * What the customer still owes on a paid order after an edit raised its total and the
   * difference was left to be paid online. Cleared by that payment, or by an admin recording it
   * as paid outside the gateway. Always 0 on an unpaid order, which is simply paid at its total.
   */
  @Column({
    name: 'balance_due',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  balanceDue: number;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  /** Not a database column — attached on the admin paths only. See `OrderProfit`. */
  profit?: OrderProfit;

  /** Successful payment methods returned on admin order reads. */
  paymentMethods?: string[];

  /**
   * Shareable URL of `paymentLinkToken`, built from the storefront address. Not a database
   * column: it is assembled on the admin paths so the dashboard never has to know how a payment
   * link is shaped.
   */
  paymentUrl?: string;

  /** Net effect of every edit, for the customer's order page. Only set on edited orders. */
  changeSummary?: OrderChangeSummary;

  /** Every edit, newest first, with its author and internal note. Admin detail read only. */
  revisions?: OrderRevision[];
}
