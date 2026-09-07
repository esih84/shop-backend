import { OrderItem } from './entities/order-item.entity';
import { OrderProfit } from './entities/order.entity';

/** The subset of an order line the profit math needs. */
type ProfitInput = Pick<OrderItem, 'unitPrice' | 'quantity' | 'unitPurchasePrice'>;

/**
 * Single source of truth for order profit — the same definition the reports aggregate in SQL.
 *
 * A line contributes only when it carries a cost snapshot. Lines without one (products with no
 * recorded cost, and every order placed before the cost column existed) are counted as unknown
 * rather than as pure profit.
 *
 * The order-level discount (coupon + redeemed points) is never spread over the lines, so it can
 * only be subtracted from the order as a whole — and only when every line is costed. Taking the
 * full discount out of a partial gross would understate the profit by an unknown amount, so a
 * partially costed order reports `net: null` instead of a misleading number.
 *
 * Mutates the given items, filling in `unitProfit`/`totalProfit` for display.
 */
export function computeOrderProfit(
  items: ProfitInput[],
  discountAmount: number,
): OrderProfit {
  let gross = 0;
  let itemsWithoutCost = 0;

  for (const item of items as (ProfitInput & Partial<OrderItem>)[]) {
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
  }

  const fullyCosted = items.length > 0 && itemsWithoutCost === 0;

  return {
    gross,
    net: fullyCosted ? gross - Number(discountAmount) : null,
    fullyCosted,
    itemsWithoutCost,
  };
}
