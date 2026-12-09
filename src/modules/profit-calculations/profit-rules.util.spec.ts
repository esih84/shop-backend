import {
  buildCostResolver,
  CostRule,
  referencedBoundIds,
  RuleLine,
} from './profit-rules.util';

const day = (d: number) => new Date(Date.UTC(2026, 9, d, 8));

const line = (over: Partial<RuleLine> = {}): RuleLine => ({
  productId: 'p1',
  productName: 'Food',
  orderId: 'o5',
  createdAt: day(5),
  paidAt: day(5),
  ...over,
});

const rule = (over: Partial<CostRule>): CostRule => ({
  productId: 'p1',
  productName: 'Food',
  unitCost: 100,
  scope: 'all',
  ...over,
});

const bounds = new Map([
  ['o1', day(1)],
  ['o3', day(3)],
  ['o5', day(5)],
  ['o9', day(9)],
]);

describe('buildCostResolver', () => {
  it('leaves a line without a matching rule unresolved', () => {
    const resolve = buildCostResolver([rule({ productId: 'other' })], bounds);
    expect(resolve(line())).toEqual({ kind: 'none' });
  });

  it('prefers a single-order rule over a sub-range rule over a whole-range rule', () => {
    const rules = [
      rule({ unitCost: 100 }),
      rule({ scope: 'orders', fromOrderId: 'o3', toOrderId: 'o9', unitCost: 200 }),
      rule({ scope: 'order', orderId: 'o5', unitCost: 300 }),
    ];
    const resolve = buildCostResolver(rules, bounds);

    expect(resolve(line())).toMatchObject({ cost: 300, source: 'order', ruleIndex: 2 });
    expect(resolve(line({ orderId: 'o4', createdAt: day(4) }))).toMatchObject({
      cost: 200,
      source: 'range',
    });
    expect(resolve(line({ orderId: 'o2', createdAt: day(2) }))).toMatchObject({
      cost: 100,
      source: 'all',
    });
  });

  it('treats order-range bounds as inclusive and order-independent', () => {
    const resolve = buildCostResolver(
      [rule({ scope: 'orders', fromOrderId: 'o5', toOrderId: 'o3' })],
      bounds,
    );
    expect(resolve(line({ createdAt: day(3) })).kind).toBe('resolved');
    expect(resolve(line({ createdAt: day(5) })).kind).toBe('resolved');
    expect(resolve(line({ createdAt: day(6) })).kind).toBe('none');
  });

  it('matches date sub-ranges on the payment time', () => {
    const resolve = buildCostResolver(
      [
        rule({
          scope: 'dates',
          fromDate: day(4).toISOString(),
          toDate: day(6).toISOString(),
        }),
      ],
      bounds,
    );
    expect(resolve(line({ createdAt: day(1), paidAt: day(5) })).kind).toBe('resolved');
    expect(resolve(line({ createdAt: day(5), paidAt: day(7) })).kind).toBe('none');
    expect(resolve(line({ paidAt: null })).kind).toBe('none');
  });

  it('reports a conflict when two rules of the same specificity disagree on a line', () => {
    const resolve = buildCostResolver(
      [
        rule({ scope: 'orders', fromOrderId: 'o1', toOrderId: 'o5', unitCost: 100 }),
        rule({ scope: 'dates', fromDate: day(4).toISOString(), toDate: day(9).toISOString(), unitCost: 200 }),
      ],
      bounds,
    );
    expect(resolve(line())).toEqual({ kind: 'conflict', source: 'range' });
    // Outside the overlap only one rule matches.
    expect(resolve(line({ createdAt: day(2), paidAt: day(2) }))).toMatchObject({ cost: 100 });
  });

  it('accepts overlapping rules that agree on the cost', () => {
    const resolve = buildCostResolver([rule({}), rule({})], bounds);
    expect(resolve(line())).toMatchObject({ kind: 'resolved', cost: 100 });
  });

  it('matches lines of a deleted product by their snapshotted name', () => {
    const resolve = buildCostResolver(
      [rule({ productId: null, productName: 'Old food', unitCost: 50 })],
      bounds,
    );
    expect(resolve(line({ productId: null, productName: 'Old food' }))).toMatchObject({ cost: 50 });
    expect(resolve(line({ productId: null, productName: 'Other' })).kind).toBe('none');
  });

  it('never matches an order-range rule whose bound is unknown', () => {
    const resolve = buildCostResolver(
      [rule({ scope: 'orders', fromOrderId: 'missing', toOrderId: 'o9' })],
      bounds,
    );
    expect(resolve(line()).kind).toBe('none');
  });

  it('treats a zero cost as a known cost', () => {
    const resolve = buildCostResolver([rule({ unitCost: 0 })], bounds);
    expect(resolve(line())).toMatchObject({ kind: 'resolved', cost: 0 });
  });
});

describe('referencedBoundIds', () => {
  it('collects only order-range bounds', () => {
    expect(
      referencedBoundIds([
        rule({ scope: 'orders', fromOrderId: 'a', toOrderId: 'b' }),
        rule({ scope: 'order', orderId: 'c' }),
        rule({ scope: 'orders', fromOrderId: 'b', toOrderId: 'd' }),
      ]).sort(),
    ).toEqual(['a', 'b', 'd']);
  });
});
