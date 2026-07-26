/**
 * Pure RFM / customer segmentation functions. No database dependency, so they are testable.
 */

export interface CustomerStats {
  orderCount: number;
  totalSpent: number;
  lastPurchaseAt?: Date | null;
}

export interface SegmentThresholds {
  /** Minimum total amount for "champion/VIP" (Toman). */
  championMinSpent: number;
  /** Day threshold for "at risk" (more than this and less than lostDays). */
  atRiskDays: number;
  /** Day threshold for "lost". */
  lostDays: number;
  /** Minimum order count for "loyal". */
  loyalMinOrders: number;
}

export const DEFAULT_THRESHOLDS: SegmentThresholds = {
  championMinSpent: 5_000_000,
  atRiskDays: 60,
  lostDays: 120,
  loyalMinOrders: 3,
};

/** Segment labels (same key in backend/dashboard). */
export const SEGMENTS = [
  'champion',
  'loyal',
  'active',
  'new',
  'at_risk',
  'lost',
  'prospect',
] as const;
export type Segment = (typeof SEGMENTS)[number];

export function daysSince(date: Date | null | undefined, now = new Date()): number | null {
  if (!date) return null;
  const ms = now.getTime() - new Date(date).getTime();
  return Math.floor(ms / (1000 * 60 * 60 * 24));
}

/**
 * Rule-based segment (no batch needed; always fresh). The order of conditions matters.
 */
export function computeSegment(
  s: CustomerStats,
  now = new Date(),
  t: SegmentThresholds = DEFAULT_THRESHOLDS,
): Segment {
  if (!s.orderCount || s.orderCount <= 0 || !s.lastPurchaseAt) return 'prospect';
  const days = daysSince(s.lastPurchaseAt, now) ?? 0;
  if (days > t.lostDays) return 'lost';
  if (days > t.atRiskDays) return 'at_risk';
  // Recent buyers (fewer than atRiskDays days)
  if (s.totalSpent >= t.championMinSpent && s.orderCount >= 2) return 'champion';
  if (s.orderCount >= t.loyalMinOrders) return 'loyal';
  if (s.orderCount <= 1) return 'new';
  return 'active';
}

/**
 * SQL mirror of computeSegment(), used by the set-based batch recomputation so the whole
 * table can be relabelled in one statement instead of one UPDATE per user.
 *
 * IT MUST STAY IN SYNC WITH computeSegment() ABOVE — same conditions, same order. The two
 * live next to each other on purpose: recordPurchase labels a single user through the TS
 * function while recomputeAll relabels everyone through this SQL, and if they disagree a
 * customer's segment would flip back and forth between a purchase and the nightly job.
 *
 * Expects the users table aliased as `u`, and the thresholds bound as parameters in the
 * order returned by segmentCaseParams(). The day arithmetic deliberately reproduces
 * daysSince()'s `Math.floor(ms / 86400000)` rather than using an interval comparison, so
 * the boundary day is classified identically in both implementations.
 */
export const SEGMENT_CASE_SQL = `
      CASE
        WHEN u.last_purchase_at IS NULL THEN 'prospect'
        WHEN FLOOR(EXTRACT(EPOCH FROM (NOW() - u.last_purchase_at)) / 86400) > $1::int THEN 'lost'
        WHEN FLOOR(EXTRACT(EPOCH FROM (NOW() - u.last_purchase_at)) / 86400) > $2::int THEN 'at_risk'
        WHEN u.total_spent >= $3::numeric AND u.order_count >= 2 THEN 'champion'
        WHEN u.order_count >= $4::int THEN 'loyal'
        WHEN u.order_count <= 1 THEN 'new'
        ELSE 'active'
      END`;

/** Parameter values for SEGMENT_CASE_SQL, in placeholder order ($1..$4). */
export function segmentCaseParams(t: SegmentThresholds): [number, number, number, number] {
  return [t.lostDays, t.atRiskDays, t.championMinSpent, t.loyalMinOrders];
}

/**
 * R/F/M quantile scoring is done in SQL by recomputeAll() with `ntile(5)`, not here:
 * scoring is inherently a whole-population operation, so loading every buyer into Node
 * just to sort them was the expensive part of the old batch job.
 */
