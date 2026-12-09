import { purchasePoints, type ClubConfig } from './club-config';
import {
  activeOrders,
  isProfileComplete,
  type CustomerFacts,
  type PaidOrderFact,
} from './customer-facts';

/**
 * Works out which grants a customer should hold, from what is true about them (paid orders,
 * pets, profile) and what the ledger already holds. Pure: the sync service applies the result.
 *
 * Because it compares desired state with held state instead of reacting to single events, the
 * same plan comes out however often it runs and in whatever order events arrive — a lost or
 * replayed event is corrected by the next run.
 */

export interface PeriodFact {
  startedAt: Date;
  endedAt: Date | null;
}

/** A positive ledger row that carries an idempotency key and is not reversed. */
export interface HeldGrant {
  key: string;
  points: number;
  referenceId?: string | null;
}

export interface CheckoutSpend {
  orderId: string;
  points: number;
}

export interface PlannerInput {
  config: ClubConfig;
  periods: PeriodFact[];
  facts: CustomerFacts;
  heldGrants: HeldGrant[];
  checkoutSpends: CheckoutSpend[];
  giftsUnlocked: boolean;
}

export type GrantType = 'earn' | 'bonus' | 'refund';

export type PlannedAction =
  | {
      kind: 'grant';
      key: string;
      points: number;
      type: GrantType;
      reason: string;
      orderId?: string;
      referenceType: string;
      referenceId?: string;
      locked: boolean;
    }
  | { kind: 'reverse'; key: string; reason: string }
  | { kind: 'unlock' };

export interface SyncPlan {
  actions: PlannedAction[];
  /** Orders that earned points (paid while the club was on) and are not cancelled. */
  creditedOrders: number;
  creditedAmount: number;
}

export const JOURNEY_STEPS = ['first', 'mid', 'top'] as const;
export type JourneyStepId = (typeof JOURNEY_STEPS)[number];

export const orderKey = (orderId: string) => `order:${orderId}`;
export const journeyKey = (version: number, step: JourneyStepId) => `journey:v${version}:${step}`;
export const giftKey = (gift: 'welcome' | 'profile' | 'pet') => `gift:${gift}`;
export const checkoutKey = (orderId: string) => `checkout:${orderId}`;
export const checkoutRefundKey = (orderId: string) => `checkout-refund:${orderId}`;

/** The step a journey key belongs to, whatever its rule version. */
export function journeyStepOf(key: string): JourneyStepId | null {
  const m = /^journey:v\d+:(first|mid|top)$/.exec(key);
  return m ? (m[1] as JourneyStepId) : null;
}

/** Orders needed for each journey step, and the points it pays. */
export function journeySteps(config: ClubConfig): { id: JourneyStepId; orders: number; points: number }[] {
  const j = config.journey;
  return [
    { id: 'first', orders: 1, points: j.firstOrderPoints },
    { id: 'mid', orders: j.midOrders, points: j.midPoints },
    { id: 'top', orders: j.topOrders, points: j.topPoints },
  ];
}

export function isInPeriods(periods: PeriodFact[], at: Date): boolean {
  const t = at.getTime();
  return periods.some(
    (p) => p.startedAt.getTime() <= t && (p.endedAt == null || t < p.endedAt.getTime()),
  );
}

const orderLabel = (o: PaidOrderFact) => o.orderNumber ?? '';

export function planSync(input: PlannerInput): SyncPlan {
  const { config, periods, facts } = input;
  const held = new Map(input.heldGrants.map((g) => [g.key, g]));
  const active = activeOrders(facts);
  const inPeriod = (o: PaidOrderFact) => isInPeriods(periods, o.paidAt);
  const reverses: PlannedAction[] = [];
  const grants: PlannedAction[] = [];

  // Purchases: every order paid while the club was on earns once; a cancelled one gives it back.
  for (const o of facts.paidOrders) {
    const key = orderKey(o.id);
    if (o.voided) {
      if (held.has(key)) {
        reverses.push({ kind: 'reverse', key, reason: `برگشت امتیاز خرید؛ لغو سفارش ${orderLabel(o)}` });
      }
      continue;
    }
    if (held.has(key) || !inPeriod(o)) continue;
    const points = purchasePoints(o.amount, config.purchaseTomanPerPoint);
    if (points <= 0) continue;
    grants.push({
      kind: 'grant',
      key,
      points,
      type: 'earn',
      reason: `امتیاز خرید سفارش ${orderLabel(o)}`,
      orderId: o.id,
      referenceType: 'order',
      referenceId: o.id,
      locked: false,
    });
  }

  // Journey: step N belongs to the customer's N-th paid, not cancelled order, and pays only when
  // that order was itself paid while the club was on. A grant keeps the N it was earned with,
  // so changing a step's order count in the panel neither repays nor takes back what was given.
  const reachedBy = (n: number): PaidOrderFact | null => {
    const o = n >= 1 ? active[n - 1] : undefined;
    return o && inPeriod(o) ? o : null;
  };
  for (const g of input.heldGrants) {
    if (!journeyStepOf(g.key)) continue;
    const n = Number(g.referenceId);
    if (!reachedBy(n)) {
      reverses.push({ kind: 'reverse', key: g.key, reason: 'برگشت امتیاز مسیر همراهی؛ لغو سفارش' });
    }
  }
  for (const step of journeySteps(config)) {
    const key = journeyKey(config.journey.ruleVersion, step.id);
    if (step.points <= 0 || held.has(key)) continue;
    const order = reachedBy(step.orders);
    if (!order) continue;
    grants.push({
      kind: 'grant',
      key,
      points: step.points,
      type: 'bonus',
      reason: step.orders === 1 ? 'مسیر همراهی: اولین خرید' : `مسیر همراهی: ${step.orders} سفارش`,
      orderId: order.id,
      referenceType: 'journey',
      referenceId: String(step.orders),
      locked: false,
    });
  }

  // Points spent at checkout come back when that order is cancelled.
  const byId = new Map(facts.paidOrders.map((o) => [o.id, o]));
  for (const spend of input.checkoutSpends) {
    const o = byId.get(spend.orderId);
    const key = checkoutRefundKey(spend.orderId);
    if (!o?.voided || held.has(key) || spend.points <= 0) continue;
    grants.push({
      kind: 'grant',
      key,
      points: spend.points,
      type: 'refund',
      reason: `بازگشت امتیاز خرج‌شده؛ لغو سفارش ${orderLabel(o)}`,
      orderId: o.id,
      referenceType: 'order',
      referenceId: o.id,
      locked: false,
    });
  }

  // Gifts: once each, only while the club is on, and never taken back. Locked until the first
  // paid order when the panel says so — a customer who already bought is never locked.
  const hasPaid = active.length > 0;
  const unlocked = input.giftsUnlocked || hasPaid || !config.giftsLockedUntilFirstOrder;
  if (config.enabled) {
    const gifts: { gift: 'welcome' | 'profile' | 'pet'; due: boolean; rule: ClubConfig['welcome']; reason: string }[] = [
      { gift: 'welcome', due: true, rule: config.welcome, reason: 'هدیه‌ی خوش‌آمد باشگاه' },
      { gift: 'profile', due: isProfileComplete(facts), rule: config.profile, reason: 'تکمیل مشخصات' },
      { gift: 'pet', due: facts.firstPetAt != null, rule: config.pet, reason: 'معرفی پت' },
    ];
    for (const g of gifts) {
      const key = giftKey(g.gift);
      if (!g.due || !g.rule.enabled || g.rule.points <= 0 || held.has(key)) continue;
      grants.push({
        kind: 'grant',
        key,
        points: g.rule.points,
        type: 'bonus',
        reason: g.reason,
        referenceType: 'gift',
        referenceId: g.gift,
        locked: !unlocked,
      });
    }
  }

  const actions: PlannedAction[] = [...reverses, ...grants];
  if (!input.giftsUnlocked && unlocked) actions.push({ kind: 'unlock' });

  const credited = active.filter(inPeriod);
  return {
    actions,
    creditedOrders: credited.length,
    creditedAmount: credited.reduce((sum, o) => sum + o.amount, 0),
  };
}
