import { BadRequestException } from "@nestjs/common";
import {
  RevisionLineChange,
  RevisionSettlement,
} from "./entities/order-revision.entity";

/** One line of the order as an admin wants it after the edit. */
export interface EditLineInput {
  productId: string;
  quantity: number;
  /** Hand-set unit price; only honoured for a product the order did not have yet. */
  unitPrice?: number;
  /** The product this line replaces (a removed one), so the customer reads it as a swap. */
  replacesProductId?: string;
}

/** A current order line, as far as the diff is concerned. */
export interface CurrentLine {
  productId?: string | null;
  productName: string;
  quantity: number;
  unitPrice: number | string;
}

/** Name and price of a product the edit adds to the order. */
export interface NewLinePrice {
  productName: string;
  unitPrice: number;
}

/**
 * The per-product changes between the current lines and the requested ones.
 *
 * Lines are compared per product. A product the order already has keeps its snapshot price at
 * whatever quantity — the customer is never re-priced for something they already ordered — and
 * only a product new to the order takes a price (`newPrices`). Lines without a product (the
 * product was deleted since) cannot be named in the request and are left as they are.
 */
export function diffLines(
  current: CurrentLine[],
  next: EditLineInput[],
  newPrices: Map<string, NewLinePrice>,
): RevisionLineChange[] {
  const before = new Map<string, { productName: string; unitPrice: number; quantity: number }>();
  for (const line of current) {
    if (!line.productId) continue;
    const seen = before.get(line.productId);
    if (seen) {
      seen.quantity += line.quantity;
    } else {
      before.set(line.productId, {
        productName: line.productName,
        unitPrice: Number(line.unitPrice),
        quantity: line.quantity,
      });
    }
  }

  const requested = new Set<string>();
  const changes: RevisionLineChange[] = [];
  for (const line of next) {
    if (requested.has(line.productId)) {
      throw new BadRequestException("هر محصول را فقط یک بار در لیست بیاورید");
    }
    requested.add(line.productId);

    const old = before.get(line.productId);
    const from = old?.quantity ?? 0;
    if (from === line.quantity) continue;
    const priced = old ? null : newPrices.get(line.productId);
    if (!old && !priced) {
      throw new BadRequestException("یکی از محصولات این سفارش دیگر در دسترس نیست");
    }
    changes.push({
      productId: line.productId,
      productName: old?.productName ?? priced!.productName,
      unitPrice: old ? old.unitPrice : priced!.unitPrice,
      fromQuantity: from,
      toQuantity: line.quantity,
      replacesProductId: line.replacesProductId ?? null,
    });
  }
  for (const [productId, old] of before) {
    if (requested.has(productId)) continue;
    changes.push({
      productId,
      productName: old.productName,
      unitPrice: old.unitPrice,
      fromQuantity: old.quantity,
      toQuantity: 0,
      replacesProductId: null,
    });
  }
  return changes;
}

/** The order's money as it stands before the edit. */
export interface OrderMoney {
  /** True once the order has been paid (anything past AWAITING_PAYMENT). */
  paid: boolean;
  finalAmount: number;
  discountAmount: number;
  pointsDiscountAmount: number;
  balanceDue: number;
}

export interface EditTotals {
  totalAmount: number;
  discountAmount: number;
  finalAmount: number;
  balanceDue: number;
  /**
   * What the customer owes (positive) or is owed (negative) against what they already paid.
   * Always 0 on an unpaid order, which is simply paid at its new total.
   */
  owed: number;
  /** The settlements that fit `owed`; the first is the one the panel preselects. */
  allowedSettlements: RevisionSettlement[];
  settlement: RevisionSettlement;
  settlementAmount: number;
}

const money = (n: number) => Math.round(n);

/**
 * New totals of an edited order and how its difference is settled.
 *
 * What the customer already paid is `finalAmount - balanceDue`, so a second edit before the
 * first one's balance was paid nets out against it instead of asking for both. Called without a
 * `settlement` (the preview), it only reports which ones fit; with one, it rejects a settlement
 * that does not fit the direction of the money.
 */
export function computeEditTotals(
  order: OrderMoney,
  itemsTotal: number,
  opts: { discountAmount?: number; settlement?: RevisionSettlement } = {},
): EditTotals {
  const totalAmount = money(itemsTotal);
  let discountAmount = money(
    Math.min(Math.max(opts.discountAmount ?? order.discountAmount, 0), totalAmount),
  );

  if (!order.paid) {
    // Points are spent whole when the order is paid; a discount below their value would spend
    // more points than the order still takes off.
    if (discountAmount < money(order.pointsDiscountAmount)) {
      throw new BadRequestException(
        "تخفیف سفارش از ارزش امتیاز مصرف‌شده کمتر می‌شود؛ مبلغ سفارش را کمتر نکنید یا امتیاز را لغو کنید",
      );
    }
    const finalAmount = totalAmount - discountAmount;
    if (opts.settlement && opts.settlement !== RevisionSettlement.NONE) {
      throw new BadRequestException("سفارش پرداخت‌نشده با همان مبلغ جدید پرداخت می‌شود");
    }
    return {
      totalAmount,
      discountAmount,
      finalAmount,
      balanceDue: 0,
      owed: 0,
      allowedSettlements: [RevisionSettlement.NONE],
      settlement: RevisionSettlement.NONE,
      settlementAmount: 0,
    };
  }

  const paidSoFar = money(order.finalAmount - order.balanceDue);
  const owed = totalAmount - discountAmount - paidSoFar;
  const allowedSettlements =
    owed === 0
      ? [RevisionSettlement.NONE]
      : owed < 0
        ? [RevisionSettlement.WALLET_REFUND, RevisionSettlement.MANUAL_REFUND]
        : [
            RevisionSettlement.PAYMENT_LINK,
            RevisionSettlement.OFFLINE_PAYMENT,
            RevisionSettlement.ABSORBED,
          ];

  const settlement = opts.settlement ?? allowedSettlements[0];
  if (!allowedSettlements.includes(settlement)) {
    throw new BadRequestException("روش تسویه با مابه‌التفاوت این ویرایش جور نیست");
  }

  let balanceDue = 0;
  let settlementAmount = Math.abs(owed);
  if (settlement === RevisionSettlement.PAYMENT_LINK) {
    balanceDue = owed;
  } else if (settlement === RevisionSettlement.ABSORBED) {
    discountAmount += owed;
  } else if (settlement === RevisionSettlement.NONE) {
    settlementAmount = 0;
  }

  return {
    totalAmount,
    discountAmount,
    finalAmount: totalAmount - discountAmount,
    balanceDue,
    owed,
    allowedSettlements,
    settlement,
    settlementAmount,
  };
}

/** The net change of one product across every edit, as the customer sees it. */
export interface CustomerLineChange {
  productId: string | null;
  productName: string;
  unitPrice: number;
  /** Quantity when the order was placed (0 = the shop added it). */
  fromQuantity: number;
  /** Quantity now (0 = the shop removed it). */
  toQuantity: number;
  /** Name of the removed product this one stands in for, when the admin marked a swap. */
  replacesProductName: string | null;
}

/** What the customer's order page shows about the edits. Never carries who made them. */
export interface OrderChangeSummary {
  editedAt: Date;
  /** The latest edit's reason, in the admin's words for the customer. */
  reason: string;
  /** `finalAmount` when the order was placed. */
  originalAmount: number;
  lines: CustomerLineChange[];
  refundedToWallet: number;
  refundedManually: number;
}

/** Just the revision fields the summary needs, oldest first. */
export interface RevisionForSummary {
  lines: RevisionLineChange[];
  totalBefore: number | string;
  settlement: RevisionSettlement;
  settlementAmount: number | string;
  customerReason: string;
  createdAt: Date;
}

/**
 * Collapses the edits into a single before → after per product: the quantity before the first
 * edit that touched it, and after the last one. A product changed and changed back drops out,
 * so the customer sees where their order ended up, not every step the shop took.
 */
export function summarizeForCustomer(
  revisions: RevisionForSummary[],
): OrderChangeSummary | null {
  if (!revisions.length) return null;

  const byProduct = new Map<string, CustomerLineChange & { replacesProductId: string | null }>();
  const names = new Map<string, string>();
  for (const revision of revisions) {
    for (const line of revision.lines) {
      const key = line.productId ?? `name:${line.productName}`;
      if (line.productId) names.set(line.productId, line.productName);
      const seen = byProduct.get(key);
      if (seen) {
        seen.toQuantity = line.toQuantity;
        seen.productName = line.productName;
        if (line.toQuantity > 0 && line.replacesProductId) {
          seen.replacesProductId = line.replacesProductId;
        }
      } else {
        byProduct.set(key, {
          productId: line.productId,
          productName: line.productName,
          unitPrice: Number(line.unitPrice),
          fromQuantity: line.fromQuantity,
          toQuantity: line.toQuantity,
          replacesProductId: line.replacesProductId ?? null,
          replacesProductName: null,
        });
      }
    }
  }

  const lines: CustomerLineChange[] = [];
  for (const { replacesProductId, ...line } of byProduct.values()) {
    if (line.fromQuantity === line.toQuantity) continue;
    lines.push({
      ...line,
      replacesProductName:
        line.toQuantity > 0 && replacesProductId ? names.get(replacesProductId) ?? null : null,
    });
  }

  const sum = (settlement: RevisionSettlement) =>
    revisions
      .filter((r) => r.settlement === settlement)
      .reduce((total, r) => total + Number(r.settlementAmount), 0);
  const latest = revisions[revisions.length - 1];
  return {
    editedAt: latest.createdAt,
    reason: latest.customerReason,
    originalAmount: Number(revisions[0].totalBefore),
    lines,
    refundedToWallet: sum(RevisionSettlement.WALLET_REFUND),
    refundedManually: sum(RevisionSettlement.MANUAL_REFUND),
  };
}
