import { BadRequestException } from "@nestjs/common";
import { RevisionSettlement } from "./entities/order-revision.entity";
import {
  computeEditTotals,
  diffLines,
  summarizeForCustomer,
} from "./order-edit.util";

const current = [
  { productId: "a", productName: "غذای ۲ کیلویی", quantity: 1, unitPrice: "400000" },
  { productId: "b", productName: "پوچ", quantity: 4, unitPrice: "45000" },
];

describe("diffLines", () => {
  it("reports quantity changes, removals and additions", () => {
    const changes = diffLines(
      current,
      [
        { productId: "b", quantity: 6 },
        { productId: "c", quantity: 1, replacesProductId: "a" },
      ],
      new Map([["c", { productName: "غذای ۴ کیلویی", unitPrice: 720000 }]]),
    );
    expect(changes).toEqual([
      { productId: "b", productName: "پوچ", unitPrice: 45000, fromQuantity: 4, toQuantity: 6, replacesProductId: null },
      { productId: "c", productName: "غذای ۴ کیلویی", unitPrice: 720000, fromQuantity: 0, toQuantity: 1, replacesProductId: "a" },
      { productId: "a", productName: "غذای ۲ کیلویی", unitPrice: 400000, fromQuantity: 1, toQuantity: 0, replacesProductId: null },
    ]);
  });

  it("keeps the snapshot price of a product the order already has", () => {
    const [change] = diffLines(
      current,
      [{ productId: "a", quantity: 2, unitPrice: 1 }, { productId: "b", quantity: 4 }],
      new Map(),
    );
    expect(change.unitPrice).toBe(400000);
  });

  it("collapses two rows of one product", () => {
    const changes = diffLines(
      [...current, { productId: "b", productName: "پوچ", quantity: 1, unitPrice: 45000 }],
      [{ productId: "a", quantity: 1 }, { productId: "b", quantity: 5 }],
      new Map(),
    );
    expect(changes).toEqual([]);
  });

  it("leaves lines without a product alone", () => {
    const changes = diffLines(
      [...current, { productId: null, productName: "حذف‌شده", quantity: 1, unitPrice: 1000 }],
      [{ productId: "a", quantity: 1 }, { productId: "b", quantity: 4 }],
      new Map(),
    );
    expect(changes).toEqual([]);
  });

  it("rejects a product listed twice", () => {
    expect(() =>
      diffLines(current, [{ productId: "a", quantity: 1 }, { productId: "a", quantity: 2 }], new Map()),
    ).toThrow(BadRequestException);
  });
});

describe("computeEditTotals", () => {
  const paid = {
    paid: true,
    finalAmount: 840000,
    discountAmount: 0,
    pointsDiscountAmount: 0,
    balanceDue: 0,
  };

  it("asks a paid order for the difference through the link by default", () => {
    const t = computeEditTotals(paid, 990000);
    expect(t.owed).toBe(150000);
    expect(t.settlement).toBe(RevisionSettlement.PAYMENT_LINK);
    expect(t.balanceDue).toBe(150000);
    expect(t.finalAmount).toBe(990000);
  });

  it("records a difference paid in cash without a balance", () => {
    const t = computeEditTotals(paid, 990000, { settlement: RevisionSettlement.OFFLINE_PAYMENT });
    expect(t.balanceDue).toBe(0);
    expect(t.settlementAmount).toBe(150000);
  });

  it("absorbs the difference into the discount", () => {
    const t = computeEditTotals(paid, 990000, { settlement: RevisionSettlement.ABSORBED });
    expect(t.discountAmount).toBe(150000);
    expect(t.finalAmount).toBe(840000);
    expect(t.balanceDue).toBe(0);
  });

  it("refunds what a paid order no longer costs", () => {
    const t = computeEditTotals(paid, 760000, { settlement: RevisionSettlement.WALLET_REFUND });
    expect(t.owed).toBe(-80000);
    expect(t.settlementAmount).toBe(80000);
    expect(t.finalAmount).toBe(760000);
  });

  it("rejects a settlement that does not fit the direction", () => {
    expect(() =>
      computeEditTotals(paid, 760000, { settlement: RevisionSettlement.PAYMENT_LINK }),
    ).toThrow(BadRequestException);
  });

  it("nets a second edit against a balance not paid yet", () => {
    // 840k paid, first edit raised it to 990k (150k owed), the second lowers it to 900k.
    const t = computeEditTotals({ ...paid, finalAmount: 990000, balanceDue: 150000 }, 900000);
    expect(t.owed).toBe(60000);
    expect(t.balanceDue).toBe(60000);
  });

  it("re-prices an unpaid order with nothing to settle", () => {
    const t = computeEditTotals({ ...paid, paid: false }, 990000);
    expect(t.settlement).toBe(RevisionSettlement.NONE);
    expect(t.finalAmount).toBe(990000);
    expect(t.balanceDue).toBe(0);
  });

  it("caps the discount at the new items total", () => {
    const t = computeEditTotals({ ...paid, paid: false, discountAmount: 100000 }, 60000);
    expect(t.discountAmount).toBe(60000);
    expect(t.finalAmount).toBe(0);
  });

  it("refuses to cut an unpaid discount below the points it spends", () => {
    expect(() =>
      computeEditTotals(
        { ...paid, paid: false, discountAmount: 50000, pointsDiscountAmount: 50000 },
        40000,
      ),
    ).toThrow(BadRequestException);
  });
});

describe("summarizeForCustomer", () => {
  const at = (day: number) => new Date(Date.UTC(2026, 11, day));

  it("collapses the edits into one before and after per product", () => {
    const summary = summarizeForCustomer([
      {
        lines: [{ productId: "b", productName: "پوچ", unitPrice: 45000, fromQuantity: 4, toQuantity: 6 }],
        totalBefore: "750000",
        settlement: RevisionSettlement.OFFLINE_PAYMENT,
        settlementAmount: "90000",
        customerReason: "به درخواست شما",
        createdAt: at(10),
      },
      {
        lines: [
          { productId: "c", productName: "غذای ۴ کیلویی", unitPrice: 720000, fromQuantity: 0, toQuantity: 1, replacesProductId: "a" },
          { productId: "a", productName: "غذای ۲ کیلویی", unitPrice: 400000, fromQuantity: 1, toQuantity: 0 },
          { productId: "b", productName: "پوچ", unitPrice: 45000, fromQuantity: 6, toQuantity: 4 },
        ],
        totalBefore: "840000",
        settlement: RevisionSettlement.WALLET_REFUND,
        settlementAmount: "10000",
        customerReason: "بسته‌ی ۲ کیلویی تمام شده بود",
        createdAt: at(11),
      },
    ]);
    expect(summary).toEqual({
      editedAt: at(11),
      reason: "بسته‌ی ۲ کیلویی تمام شده بود",
      originalAmount: 750000,
      lines: [
        { productId: "c", productName: "غذای ۴ کیلویی", unitPrice: 720000, fromQuantity: 0, toQuantity: 1, replacesProductName: "غذای ۲ کیلویی" },
        { productId: "a", productName: "غذای ۲ کیلویی", unitPrice: 400000, fromQuantity: 1, toQuantity: 0, replacesProductName: null },
      ],
      refundedToWallet: 10000,
      refundedManually: 0,
    });
  });

  it("returns null for an order never edited", () => {
    expect(summarizeForCustomer([])).toBeNull();
  });
});
