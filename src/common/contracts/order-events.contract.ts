import type { OrderChannel } from './attribution.contract';
import { SETTINGS_CHANGED, type SettingsChangedEvent } from './settings-events.contract';

/**
 * Events the orders module publishes after the change is committed. Each payload carries
 * everything a subscriber needs, so no subscriber has to read the orders table back — the
 * condition for moving a subscriber into its own service later.
 *
 * Handlers must be idempotent: the same event may be delivered again once a broker is in place.
 */

export const ORDER_CREATED = 'order.created';
export const ORDER_PAID = 'order.paid';
export const ORDER_STATUS_CHANGED = 'order.status_changed';
export const ORDER_ITEMS_CHANGED = 'order.items_changed';

export interface OrderCreatedEvent {
  orderId: string;
  userId: string;
  channel: OrderChannel | null;
  firstChannel: OrderChannel | null;
  campaign: string | null;
  creditedVisitId: string | null;
  firstVisitId: string | null;
  amount: number;
  createdAt: Date;
}

export interface OrderPaidEvent {
  orderId: string;
  userId: string;
  amount: number;
  paidAt: Date;
  channel: OrderChannel | null;
  firstChannel: OrderChannel | null;
  /** True when the customer has no other paid order — their first purchase ever. */
  isFirstPurchase: boolean;
}

export interface OrderStatusChangedEvent {
  orderId: string;
  /** The order's customer, so a per-customer subscriber (the club) needs no lookup. */
  userId: string;
  status: string;
  at: Date;
}

/** An admin changed the lines of an order (and so, usually, its amount). */
export interface OrderItemsChangedEvent {
  orderId: string;
  userId: string;
  /** `finalAmount` before and after the edit. */
  amountBefore: number;
  amountAfter: number;
  /** Whether the order was already paid when it was edited. */
  paid: boolean;
  at: Date;
}

/** Name → payload map, so publishing and subscribing are type-checked against each other. */
export interface DomainEvents {
  [ORDER_CREATED]: OrderCreatedEvent;
  [ORDER_PAID]: OrderPaidEvent;
  [ORDER_STATUS_CHANGED]: OrderStatusChangedEvent;
  [ORDER_ITEMS_CHANGED]: OrderItemsChangedEvent;
  [SETTINGS_CHANGED]: SettingsChangedEvent;
}
