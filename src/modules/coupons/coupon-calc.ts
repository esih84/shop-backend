import { Coupon, CouponScope, CouponType } from "./entities/coupon.entity";

/** A cart line item for discount calculation (independent of entities so it can be used at both calc points). */
export interface CouponLine {
  productId: string;
  categoryId?: string | null;
  unitPrice: number;
  quantity: number;
  /** Does the product itself have an active discount? Such items are excluded from coupon coverage. */
  hasProductDiscount?: boolean;
}

/** Is this line item within the coupon's scope? */
function isLineEligible(coupon: Coupon, line: CouponLine): boolean {
  // A shipping code pays for the delivery, so every item counts towards it.
  if (coupon.type === CouponType.SHIPPING) return true;
  // Items that already have a product discount are not eligible for the coupon (no "discount on discount").
  if (line.hasProductDiscount) return false;
  switch (coupon.scope) {
    case CouponScope.PRODUCT:
      return (coupon.products ?? []).some((p) => p.id === line.productId);
    case CouponScope.CATEGORY:
      return (
        line.categoryId != null &&
        (coupon.categories ?? []).some((c) => c.id === line.categoryId)
      );
    case CouponScope.CART:
    default:
      return true;
  }
}

/** Sum of the amount of items within the coupon's scope. */
export function eligibleSubtotal(coupon: Coupon, lines: CouponLine[]): number {
  return lines
    .filter((line) => isLineEligible(coupon, line))
    .reduce((sum, line) => sum + Number(line.unitPrice) * line.quantity, 0);
}

/**
 * Discount amount based on CouponType, applied only to the eligible items subtotal (eligibleSubtotal).
 * percentage: a percentage with an optional maxDiscount cap; fixed and shipping: a fixed amount
 * capped at the eligible subtotal; free_shipping: zero (affects the shipping cost, not the items).
 */
export function calcCouponDiscount(
  coupon: Coupon,
  lines: CouponLine[],
): number {
  const base = eligibleSubtotal(coupon, lines);
  if (base <= 0) return 0;

  if (coupon.type === CouponType.PERCENTAGE) {
    let discount = (base * Number(coupon.value)) / 100;
    if (coupon.maxDiscount) {
      discount = Math.min(discount, Number(coupon.maxDiscount));
    }
    return discount;
  }

  if (coupon.type === CouponType.FIXED || coupon.type === CouponType.SHIPPING) {
    return Math.min(Number(coupon.value), base);
  }

  return 0; // free_shipping
}
