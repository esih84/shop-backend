/**
 * Cost-rule resolution for the profit calculator.
 *
 * The admin prices the uncosted lines of a range of orders with rules of three
 * specificities, the most specific one winning for a given line:
 *   1. `order`  — one product in one order;
 *   2. `orders` / `dates` — one product inside a sub-range (by order placement or by payment day);
 *   3. `all`    — one product across the whole calculation range.
 * Two rules of the same specificity that both match a line with different costs are a
 * conflict: the line is left unresolved and reported, never priced by guesswork.
 */

export type RuleScope = 'all' | 'orders' | 'dates' | 'order';

export interface CostRule {
  /** Null for lines whose product was deleted; those are matched by `productName`. */
  productId: string | null;
  productName: string;
  unitCost: number;
  scope: RuleScope;
  /** `orders` scope: inclusive bounds by order placement. */
  fromOrderId?: string;
  toOrderId?: string;
  fromOrderNumber?: string;
  toOrderNumber?: string;
  /** `dates` scope: inclusive ISO bounds on the payment time. */
  fromDate?: string;
  toDate?: string;
  /** `order` scope. */
  orderId?: string;
  orderNumber?: string;
}

/** The line facts a rule is matched against. */
export interface RuleLine {
  productId: string | null;
  productName: string;
  orderId: string;
  createdAt: Date;
  paidAt: Date | null;
}

export type CostSource = 'order' | 'range' | 'all';

export type Resolution =
  | { kind: 'none' }
  | { kind: 'resolved'; cost: number; source: CostSource; ruleIndex: number }
  | { kind: 'conflict'; source: CostSource };

/** Groups lines and rules by product; a deleted product falls back to its snapshotted name. */
export const productKey = (productId: string | null, productName: string) =>
  productId ?? `name:${productName}`;

const SPECIFICITY: Record<RuleScope, CostSource> = {
  order: 'order',
  orders: 'range',
  dates: 'range',
  all: 'all',
};
const TIERS: CostSource[] = ['order', 'range', 'all'];

const within = (t: number, from: number, to: number) =>
  t >= Math.min(from, to) && t <= Math.max(from, to);

/**
 * Builds a resolver over a fixed rule set.
 *
 * `orderCreatedAt` maps every order id referenced as an `orders`-scope bound to its placement
 * time; a rule whose bound is missing from it never matches.
 */
export function buildCostResolver(
  rules: CostRule[],
  orderCreatedAt: Map<string, Date>,
): (line: RuleLine) => Resolution {
  const byProduct = new Map<string, { rule: CostRule; index: number }[]>();
  rules.forEach((rule, index) => {
    const key = productKey(rule.productId, rule.productName);
    const list = byProduct.get(key) ?? [];
    list.push({ rule, index });
    byProduct.set(key, list);
  });

  const matches = (rule: CostRule, line: RuleLine): boolean => {
    switch (rule.scope) {
      case 'all':
        return true;
      case 'order':
        return rule.orderId === line.orderId;
      case 'orders': {
        const from = rule.fromOrderId && orderCreatedAt.get(rule.fromOrderId);
        const to = rule.toOrderId && orderCreatedAt.get(rule.toOrderId);
        if (!from || !to) return false;
        return within(line.createdAt.getTime(), from.getTime(), to.getTime());
      }
      case 'dates': {
        if (!line.paidAt || !rule.fromDate || !rule.toDate) return false;
        return within(
          line.paidAt.getTime(),
          new Date(rule.fromDate).getTime(),
          new Date(rule.toDate).getTime(),
        );
      }
    }
  };

  return (line) => {
    const candidates = byProduct.get(productKey(line.productId, line.productName));
    if (!candidates) return { kind: 'none' };

    for (const tier of TIERS) {
      const hits = candidates.filter(
        ({ rule }) => SPECIFICITY[rule.scope] === tier && matches(rule, line),
      );
      if (hits.length === 0) continue;
      const costs = new Set(hits.map(({ rule }) => Number(rule.unitCost)));
      if (costs.size > 1) return { kind: 'conflict', source: tier };
      const last = hits[hits.length - 1];
      return {
        kind: 'resolved',
        cost: Number(last.rule.unitCost),
        source: tier,
        ruleIndex: last.index,
      };
    }
    return { kind: 'none' };
  };
}

/** Order ids an `orders`-scope rule needs the placement time of. */
export function referencedBoundIds(rules: CostRule[]): string[] {
  const ids = new Set<string>();
  for (const rule of rules) {
    if (rule.scope !== 'orders') continue;
    if (rule.fromOrderId) ids.add(rule.fromOrderId);
    if (rule.toOrderId) ids.add(rule.toOrderId);
  }
  return [...ids];
}
