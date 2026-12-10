import type { EntityManager } from 'typeorm';

/**
 * Contract between the wallet (`modules/wallet`) and the rest of the backend.
 *
 * Other modules reach the wallet only through this port, never through its entities. Every call
 * takes the caller's `EntityManager` because a wallet movement must commit in the same
 * transaction as the order change it belongs to: the hold with the order's creation, the charge
 * with the order becoming PAID, the release with its cancellation, the refund with its
 * cancellation or refund.
 *
 * All calls are idempotent per order, so a replayed callback or a retried job never moves the
 * money twice.
 */

export const WALLET_PORT = Symbol('WALLET_PORT');

export interface WalletOrderRef {
  userId: string;
  orderId: string;
  orderNumber?: string | null;
}

export interface WalletPort {
  /**
   * Sets aside up to `amount` of the customer's available balance for an unpaid order and
   * returns how much was set aside: 0 while the wallet is switched off or the balance is empty.
   * Never throws for a business reason — the rest simply goes to the gateway.
   */
  holdForOrder(manager: EntityManager, input: WalletOrderRef & { amount: number }): Promise<number>;

  /** Turns the order's hold into a charge, inside the payment transaction. Throws without a hold. */
  captureForOrder(manager: EntityManager, input: WalletOrderRef): Promise<void>;

  /** Gives an unpaid order's hold back to the available balance. A no-op without one. */
  releaseForOrder(manager: EntityManager, orderId: string): Promise<void>;

  /** Credits money back for a cancelled or refunded paid order. Once per order. */
  refundOrder(manager: EntityManager, input: WalletOrderRef & { amount: number }): Promise<void>;

  /** Whether the wallet is switched on (`wallet.enabled`) — refunds to it are offered only then. */
  isEnabled(): Promise<boolean>;

  /**
   * Lowers an unpaid order's active hold to at most `maxAmount` (an edit made the order cheaper
   * than the money set aside for it) and returns the hold left. Never raises it. A no-op, returning
   * 0, without an active hold.
   */
  shrinkHoldForOrder(manager: EntityManager, orderId: string, maxAmount: number): Promise<number>;

  /**
   * Credits back what an edit took off a paid order. Once per edit (`revisionId`), and separate
   * from `refundOrder`, so a later cancellation can still refund the rest.
   */
  refundOrderEdit(
    manager: EntityManager,
    input: WalletOrderRef & { amount: number; revisionId: string },
  ): Promise<void>;
}
