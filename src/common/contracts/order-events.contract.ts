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

/** Name → payload map, so publishing and subscribing are type-checked against each other. */
export interface DomainEvents {
  [ORDER_CREATED]: OrderCreatedEvent;
  [ORDER_PAID]: OrderPaidEvent;
  [ORDER_STATUS_CHANGED]: OrderStatusChangedEvent;
  [SETTINGS_CHANGED]: SettingsChangedEvent;
}
