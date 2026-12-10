import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";
import { Order } from "../../orders/entities/order.entity";

export enum PaymentStatus {
  PENDING = "pending",
  PAID = "paid",
  FAILED = "failed",
}

/** Every value stored in `payments.gateway`. */
export enum PaymentGateway {
  ZARINPAL = "zarinpal",
  /** Torob Pay four-instalment credit; `authority` holds its paymentToken. */
  TOROBPAY = "torobpay",
  /** SnappPay instalments; `authority` holds its paymentToken. */
  SNAPPPAY = "snapppay",
  /** Money an admin recorded by hand (`source = offline`); no gateway was involved. */
  OFFLINE = "offline",
  /** The share of an order paid from the customer's wallet; no gateway was involved. */
  WALLET = "wallet",
}

/** The gateways a customer may pick at checkout — never `OFFLINE` or `WALLET`. */
export const ONLINE_PAYMENT_GATEWAYS = [
  PaymentGateway.ZARINPAL,
  PaymentGateway.TOROBPAY,
  PaymentGateway.SNAPPPAY,
] as const;

export type OnlinePaymentGateway = (typeof ONLINE_PAYMENT_GATEWAYS)[number];

/** How the transaction was started. */
export enum PaymentSource {
  /** The customer's own checkout on the storefront. */
  STOREFRONT = "storefront",
  /** A shared payment link (`/p/<token>`), opened without signing in. */
  LINK = "link",
  /** Cash / card transfer / POS, recorded by an admin — no gateway involved. */
  OFFLINE = "offline",
}

/** Offline payment methods an admin can record by hand. */
export enum PaymentMethod {
  CASH = "cash",
  CARD_TRANSFER = "card_transfer",
  POS = "pos",
}

/**
 * What a payment pays for. An order is paid once (`order`); a later edit that raises a paid
 * order's total leaves a balance, paid by payments of their own (`balance`) that must not run
 * the one-time confirmation again (coupon usage, points, wallet capture, status).
 */
export enum PaymentPurpose {
  ORDER = "order",
  BALANCE = "balance",
}

@Entity("payments")
export class Payment {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Index()
  @Column({ name: "order_id" })
  orderId: string;

  @ManyToOne(() => Order, { onDelete: "CASCADE" })
  @JoinColumn({ name: "order_id" })
  order: Order;

  @Column({ name: "user_id" })
  userId: string;

  @Column({ type: "decimal", precision: 12, scale: 2 })
  amount: number;

  @Column({ type: "enum", enum: PaymentGateway, default: PaymentGateway.ZARINPAL })
  gateway: PaymentGateway;

  @Index()
  @Column({ nullable: true })
  authority?: string;

  @Column({ name: "ref_id", nullable: true })
  refId?: string;

  @Column({ type: "enum", enum: PaymentStatus, default: PaymentStatus.PENDING })
  status: PaymentStatus;

  /**
   * Which path started this payment. `verify` uses it to pick the page the customer returns to:
   * a link payer has no session, so sending them to the storefront's order page would be a dead end.
   */
  @Column({ type: "enum", enum: PaymentSource, default: PaymentSource.STOREFRONT })
  source: PaymentSource;

  @Column({ type: "varchar", length: 16, default: PaymentPurpose.ORDER })
  purpose: PaymentPurpose;

  /** Set only for `source = offline` — how the money actually arrived. */
  @Column({ type: "enum", enum: PaymentMethod, nullable: true })
  method?: PaymentMethod;

  /** Free-text note for an offline payment (transfer reference, who handed over the cash, ...). */
  @Column({ type: "text", nullable: true })
  note?: string;

  /** The admin who recorded an offline payment. Null for gateway payments. */
  @Column({ name: "created_by_id", nullable: true })
  createdById?: string;

  /**
   * When an instalment gateway confirmed `settle`. Null on a PAID instalment payment means settle
   * is still owed — the reconcile job retries it, since SnappPay reverts an unsettled payment.
   */
  @Column({ name: "gateway_settled_at", type: "timestamptz", nullable: true })
  gatewaySettledAt?: Date | null;


  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
