import type { EntityManager } from 'typeorm';

/**
 * Contract between the customer club (`modules/loyalty`) and the rest of the backend.
 *
 * Other modules reach the club only through this port and the domain events (order paid,
 * order status changed, settings changed) — never through its entities or repositories. Points
 * earned from purchases are worked out by the club itself from those events, so the orders
 * module knows nothing about earning.
 *
 * Spending points at checkout is the one synchronous call: it has to commit in the same
 * transaction as the order becoming PAID, hence the `EntityManager`. Once the club runs as its
 * own service, these two methods become a reserve/commit pair over HTTP and no caller's logic
 * changes.
 */

export const LOYALTY_PORT = Symbol('LOYALTY_PORT');

export interface CheckoutRedemptionQuote {
  /** Points accepted for the order (0 when redemption is off or the balance is short). */
  points: number;
  /** Toman taken off the order for those points. */
  amount: number;
}

export interface LoyaltyPort {
  /**
   * How much the requested points are worth on this order. Never throws for a business reason:
   * a refused redemption quotes zero and the order goes ahead at full price.
   */
  quoteCheckoutRedemption(
    manager: EntityManager,
    userId: string,
    requestedPoints: number,
  ): Promise<CheckoutRedemptionQuote>;

  /**
   * Takes the points quoted at order creation off the customer's balance, inside the payment
   * transaction. Idempotent per order. The discount was already granted, so a balance that has
   * shrunk since then goes negative rather than failing the payment.
   */
  spendForOrder(
    manager: EntityManager,
    input: { userId: string; orderId: string; orderNumber?: string | null; points: number },
  ): Promise<void>;
}
