/**
 * Contract between the attribution module and the rest of the backend.
 *
 * Nothing outside `modules/attribution` may import from inside it: other modules depend only on
 * this file (the channel registry and the `AttributionPort` interface) and on the order events in
 * `order-events.contract.ts`. That keeps attribution separable — once it runs as its own service,
 * this port becomes an HTTP client and the events go through a broker, and no caller changes.
 */

/**
 * Every channel an order or a visit can be credited to. Stored as varchar, not as a Postgres enum,
 * so adding a channel is one line here (plus its label in the dashboard) and no migration.
 */
export const ORDER_CHANNELS = [
  // Resolved from the visit (storefront checkout)
  'direct',
  'organic_search',
  'google_ads',
  'torob',
  'instagram',
  'telegram',
  'sms',
  'referral',
  'other_campaign',
  // Picked by the admin who places a manual order
  'phone',
  'instagram_dm',
  'whatsapp',
  'in_person',
  'manual',
] as const;

export type OrderChannel = (typeof ORDER_CHANNELS)[number];

/** The channels an admin may pick for an order typed into the dashboard. */
export const MANUAL_ORDER_CHANNELS = [
  'phone',
  'instagram_dm',
  'whatsapp',
  'in_person',
  'manual',
] as const satisfies readonly OrderChannel[];

export type ManualOrderChannel = (typeof MANUAL_ORDER_CHANNELS)[number];

export function isOrderChannel(value: unknown): value is OrderChannel {
  return (
    typeof value === 'string' &&
    (ORDER_CHANNELS as readonly string[]).includes(value)
  );
}

/** Where an order is credited to, as worked out from the customer's recent visits. */
export interface OrderAttributionResult {
  /** Last non-direct visit of the lookback window (or the last visit when all were direct). */
  channel: OrderChannel | null;
  /** Channel of the earliest visit of the window — what first brought the customer in. */
  firstChannel: OrderChannel | null;
  campaign: string | null;
  creditedVisitId: string | null;
  firstVisitId: string | null;
}

export const EMPTY_ATTRIBUTION: OrderAttributionResult = {
  channel: null,
  firstChannel: null,
  campaign: null,
  creditedVisitId: null,
  firstVisitId: null,
};

/** Injection token of the `AttributionPort` implementation. */
export const ATTRIBUTION_PORT = Symbol('ATTRIBUTION_PORT');

export interface AttributionPort {
  /**
   * Credits an order about to be placed. `visitorId` is the storefront's anonymous visitor
   * cookie; the customer's visits from other devices are found through `userId`.
   */
  resolveForOrder(input: {
    visitorId?: string;
    userId: string;
  }): Promise<OrderAttributionResult>;
}
