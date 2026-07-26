import { Discount, DiscountType } from "./entities/discount.entity";

/**
 * Computes the product's effective price after applying the active discount — single source of truth for
 * all money paths (product display, cart, order, coupon).
 *
 * Active discount = isActive and within the current date range. If multiple are active, the one
 * that gives the largest price reduction is chosen. If none is active, price = basePrice
 * and activeDiscount = null.
 */
export function computeEffectivePrice(
  basePrice: number,
  discounts: Discount[] | undefined,
  now: number = Date.now(),
): { price: number; activeDiscount: Discount | null } {
  const base = Number(basePrice);
  let bestPrice = base;
  let best: Discount | null = null;

  for (const d of discounts ?? []) {
    if (!d.isActive) continue;
    if (d.startDate && new Date(d.startDate).getTime() > now) continue;
    if (d.endDate && new Date(d.endDate).getTime() < now) continue;
    const price =
      d.type === DiscountType.PERCENTAGE
        ? base - (base * Number(d.value)) / 100
        : base - Number(d.value);
    const clamped = Math.max(0, Math.round(price));
    if (clamped < bestPrice) {
      bestPrice = clamped;
      best = d;
    }
  }

  return { price: bestPrice, activeDiscount: best };
}
