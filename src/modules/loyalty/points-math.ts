/**
 * Arithmetic of the points ledger, kept free of the database so it can be unit-tested.
 *
 * The invariant every operation keeps: the `remaining` of a customer's unlocked lots adds up
 * to `max(available, 0)`. A negative balance (points taken back after they were spent) is a
 * debt with no lot behind it, which the next grants pay off before they become spendable.
 */

export interface Lot {
  id: string;
  remaining: number;
}

/**
 * What is left spendable of a new grant: the part not swallowed by an existing debt.
 * `availableBefore` is the balance before the grant.
 */
export function lotRemainingAfterGrant(availableBefore: number, points: number): number {
  return Math.min(points, Math.max(0, availableBefore + points));
}

/**
 * Takes `amount` from the lots in the order given (oldest-expiring first). Returns how much each
 * touched lot gives; it stops short when the lots run out, so taking back more than is left
 * leaves the rest as a debt instead of failing.
 */
export function planConsumption(lots: Lot[], amount: number): { id: string; take: number }[] {
  const out: { id: string; take: number }[] = [];
  let left = amount;
  for (const lot of lots) {
    if (left <= 0) break;
    if (lot.remaining <= 0) continue;
    const take = Math.min(lot.remaining, left);
    out.push({ id: lot.id, take });
    left -= take;
  }
  return out;
}

/** `date` plus whole months, in UTC (a point earned on the 31st expires on the last day). */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}
