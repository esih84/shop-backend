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

  @Column({ default: "zarinpal" })
  gateway: string;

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

  /** Set only for `source = offline` — how the money actually arrived. */
  @Column({ type: "enum", enum: PaymentMethod, nullable: true })
  method?: PaymentMethod;

  /** Free-text note for an offline payment (transfer reference, who handed over the cash, ...). */
  @Column({ type: "text", nullable: true })
  note?: string;

  /** The admin who recorded an offline payment. Null for gateway payments. */
  @Column({ name: "created_by_id", nullable: true })
  createdById?: string;


  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
