import { OrderItem } from './entities/order-item.entity';
import { OrderProfit } from './entities/order.entity';

/** The subset of an order line the profit math needs. */
type ProfitInput = Pick<OrderItem, 'unitPrice' | 'quantity' | 'unitPurchasePrice'>;

/**
 * Single source of truth for order profit — the same definition the reports aggregate in SQL.
 *
 * A line contributes only when it carries a cost snapshot. Lines without one (products with no
 * recorded cost, and every order placed before the cost column existed) are counted as unknown
 * rather than as pure profit, and they never hide the profit of the costed lines next to them.
 *
 * The order-level discount (coupon + redeemed points) is spread over the lines in proportion to
 * their price, and only the costed lines' share is taken out of the gross. For a fully costed
 * order that share is the whole discount; for a partially costed one it is the part that belongs
 * to the lines the gross actually covers.
 *
 * Returns `net: null` only when no line is costed at all.
 *
 * Mutates the given items, filling in `unitProfit`/`totalProfit` for display.
 */
export function computeOrderProfit(
  items: ProfitInput[],
  discountAmount: number,
): OrderProfit {
  let gross = 0;
  let itemsWithoutCost = 0;
  let itemsTotal = 0;
  let costedTotal = 0;

  for (const item of items as (ProfitInput & Partial<OrderItem>)[]) {
    const lineTotal = Number(item.unitPrice) * item.quantity;
    itemsTotal += lineTotal;
    const cost = item.unitPurchasePrice ?? null;
    if (cost === null) {
      item.unitProfit = null;
      item.totalProfit = null;
      itemsWithoutCost++;
      continue;
    }
    item.unitProfit = Number(item.unitPrice) - Number(cost);
    item.totalProfit = item.unitProfit * item.quantity;
    gross += item.totalProfit;
    costedTotal += lineTotal;
  }

  const costedItems = items.length - itemsWithoutCost;
  const discountShare =
    itemsTotal > 0 ? (Number(discountAmount) * costedTotal) / itemsTotal : 0;

  return {
    gross,
    net: costedItems > 0 ? gross - discountShare : null,
    fullyCosted: items.length > 0 && itemsWithoutCost === 0,
    itemsWithoutCost,
  };
}
