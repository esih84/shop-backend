import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { Order } from "./order.entity";
import { User } from "../../users/entities/user.entity";

/**
 * One product whose quantity an edit changed. `fromQuantity = 0` is a line the edit added,
 * `toQuantity = 0` one it removed. Snapshotted (name and price included) so the history still
 * reads correctly after the product is renamed or deleted.
 */
export interface RevisionLineChange {
  productId: string | null;
  productName: string;
  unitPrice: number;
  fromQuantity: number;
  toQuantity: number;
  /** Set when the admin picked "replace": the product this line stands in for. */
  replacesProductId?: string | null;
}

/** How the money difference of an edit was settled. */
export enum RevisionSettlement {
  /** Nothing to settle: the order is unpaid (it is simply paid at the new total) or the total did not move. */
  NONE = "none",
  /** The customer was overpaid back into their wallet. */
  WALLET_REFUND = "wallet_refund",
  /** The customer was overpaid back by hand (card transfer, cash); only recorded here. */
  MANUAL_REFUND = "manual_refund",
  /** The customer owes the difference and pays it online, through the order's payment link. */
  PAYMENT_LINK = "payment_link",
  /** The customer paid the difference outside the gateway (cash, card transfer, POS). */
  OFFLINE_PAYMENT = "offline_payment",
  /** The shop took the difference on itself as an extra discount. */
  ABSORBED = "absorbed",
}

/**
 * The history of an order's lines: one row per admin edit, written in the same transaction as
 * the edit itself. `order_items` always holds the current lines — everything that reads them
 * (stock, invoice, profit, reports) keeps working unchanged — and this table is the only place
 * the earlier lines live on.
 *
 * Money is kept in typed columns so it can be summed in reports; the changed lines are a jsonb
 * snapshot, written once and always read whole by order.
 */
@Entity("order_revisions")
@Index("IDX_order_revisions_order", ["orderId", "createdAt"])
export class OrderRevision {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "order_id", type: "uuid" })
  orderId: string;

  @ManyToOne(() => Order, { onDelete: "CASCADE" })
  @JoinColumn({ name: "order_id" })
  order: Order;

  /** The admin who made the edit. Kept on the row itself, not only in the activity log. */
  @Column({ name: "actor_id", type: "uuid", nullable: true })
  actorId?: string | null;

  @ManyToOne(() => User, { onDelete: "SET NULL", nullable: true })
  @JoinColumn({ name: "actor_id" })
  actor?: User | null;

  @Column({ type: "jsonb" })
  lines: RevisionLineChange[];

  /** `finalAmount` before and after the edit. */
  @Column({ name: "total_before", type: "decimal", precision: 12, scale: 2 })
  totalBefore: number;

  @Column({ name: "total_after", type: "decimal", precision: 12, scale: 2 })
  totalAfter: number;

  /** Discount before and after, so an absorbed difference or a hand-set discount is visible. */
  @Column({ name: "discount_before", type: "decimal", precision: 12, scale: 2 })
  discountBefore: number;

  @Column({ name: "discount_after", type: "decimal", precision: 12, scale: 2 })
  discountAfter: number;

  @Column({ type: "enum", enum: RevisionSettlement })
  settlement: RevisionSettlement;

  /**
   * Money that moved with the edit, always positive: refunded for the refund settlements, owed
   * or received for the payment ones, given away for `absorbed`. 0 for `none`.
   */
  @Column({ name: "settlement_amount", type: "decimal", precision: 12, scale: 2, default: 0 })
  settlementAmount: number;

  /** Why the order changed, in words the customer reads on their order page. */
  @Column({ name: "customer_reason", type: "text" })
  customerReason: string;

  /** Admin-only note; `select: false` keeps it off the customer's order responses. */
  @Column({ name: "internal_note", type: "text", nullable: true, select: false })
  internalNote?: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;
}
