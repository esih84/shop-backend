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
 * Quantile scoring (1..5) of a value vector. A larger value gets a higher score
 * (for Frequency/Monetary). For Recency, the "days elapsed" value must be negated/inverted.
 */
export function quintileScores(values: number[]): number[] {
  const n = values.length;
  if (n === 0) return [];
  const indexed = values.map((v, i) => ({ v, i }));
  indexed.sort((a, b) => a.v - b.v);
  const scores = new Array<number>(n);
  indexed.forEach((item, rank) => {
    // rank 0..n-1 → score 1..5
    const score = Math.min(5, Math.floor((rank / n) * 5) + 1);
    scores[item.i] = score;
  });
  return scores;
}
