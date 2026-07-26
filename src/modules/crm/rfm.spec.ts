import {
  computeSegment,
  daysSince,
  segmentCaseParams,
  DEFAULT_THRESHOLDS,
  SegmentThresholds,
} from "./rfm";

const DAY_MS = 86_400_000;

describe("computeSegment", () => {
  const now = new Date("2026-07-26T12:00:00Z");
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);

  /**
   * Every branch of the rule tree, with the label Postgres produced for the same row when
   * SEGMENT_CASE_SQL was run against it. computeSegment and SEGMENT_CASE_SQL are two
   * implementations of one rule set — recordPurchase uses the first, recomputeAll the
   * second — so if they ever disagree a customer's segment flips back and forth between a
   * purchase and the nightly job. These cases are the pinned agreement between them.
   */
  const cases: {
    name: string;
    orderCount: number;
    totalSpent: number;
    days: number;
    expected: string;
  }[] = [
    { name: "champion", orderCount: 5, totalSpent: 9_000_000, days: 2, expected: "champion" },
    { name: "loyal", orderCount: 4, totalSpent: 500_000, days: 3, expected: "loyal" },
    { name: "new", orderCount: 1, totalSpent: 100_000, days: 1, expected: "new" },
    { name: "active", orderCount: 2, totalSpent: 200_000, days: 10, expected: "active" },
    {
      name: "recency outranks money",
      orderCount: 3,
      totalSpent: 8_000_000,
      days: 90,
      expected: "at_risk",
    },
    { name: "lost", orderCount: 7, totalSpent: 9_500_000, days: 200, expected: "lost" },
    {
      name: "at-risk boundary is exclusive",
      orderCount: 2,
      totalSpent: 300_000,
      days: 60,
      expected: "active",
    },
    {
      name: "one day past the at-risk boundary",
      orderCount: 2,
      totalSpent: 300_000,
      days: 61,
      expected: "at_risk",
    },
  ];

  it.each(cases)(
    "$name → $expected",
    ({ orderCount, totalSpent, days, expected }) => {
      expect(
        computeSegment(
          { orderCount, totalSpent, lastPurchaseAt: ago(days) },
          now,
        ),
      ).toBe(expected);
    },
  );

  it("labels a user with no orders as prospect", () => {
    expect(
      computeSegment({ orderCount: 0, totalSpent: 0, lastPurchaseAt: null }, now),
    ).toBe("prospect");
  });

  it("labels a user with orders but no purchase date as prospect", () => {
    expect(
      computeSegment({ orderCount: 3, totalSpent: 900_000, lastPurchaseAt: null }, now),
    ).toBe("prospect");
  });

  it("honours custom thresholds instead of the defaults", () => {
    const stats = { orderCount: 2, totalSpent: 300_000, lastPurchaseAt: ago(5) };
    const lenient: SegmentThresholds = {
      ...DEFAULT_THRESHOLDS,
      championMinSpent: 100_000,
    };

    expect(computeSegment(stats, now)).toBe("active");
    expect(computeSegment(stats, now, lenient)).toBe("champion");
  });
});

describe("segmentCaseParams", () => {
  it("returns the thresholds in SEGMENT_CASE_SQL's $1..$4 order", () => {
    // Order matters: $1 is lostDays and $2 atRiskDays, because the SQL tests "lost" first.
    expect(segmentCaseParams(DEFAULT_THRESHOLDS)).toEqual([
      DEFAULT_THRESHOLDS.lostDays,
      DEFAULT_THRESHOLDS.atRiskDays,
      DEFAULT_THRESHOLDS.championMinSpent,
      DEFAULT_THRESHOLDS.loyalMinOrders,
    ]);
  });
});

describe("daysSince", () => {
  const now = new Date("2026-07-26T12:00:00Z");

  it("floors partial days, matching the SQL FLOOR(epoch/86400)", () => {
    expect(daysSince(new Date(now.getTime() - 1.9 * DAY_MS), now)).toBe(1);
  });

  it("returns null when there is no date", () => {
    expect(daysSince(null, now)).toBeNull();
  });
});
