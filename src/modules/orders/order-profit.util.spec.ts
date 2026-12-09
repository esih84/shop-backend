import { getMetadataArgsStorage } from 'typeorm';
import { computeOrderProfit } from './order-profit.util';
import { OrderItem } from './entities/order-item.entity';
import { Order } from './entities/order.entity';
import { Product } from '../products/entities/product.entity';

type Line = Pick<OrderItem, 'unitPrice' | 'quantity' | 'unitPurchasePrice'>;

const line = (
  unitPrice: number,
  quantity: number,
  unitPurchasePrice: number | null,
): Line => ({ unitPrice, quantity, unitPurchasePrice });

describe('computeOrderProfit', () => {
  it('multiplies the per-unit margin by the quantity of every line', () => {
    const items = [line(100_000, 3, 70_000), line(50_000, 1, 20_000)];

    const profit = computeOrderProfit(items, 0);

    expect(profit.gross).toBe(90_000 + 30_000);
    expect(profit.net).toBe(120_000);
    expect(profit.fullyCosted).toBe(true);
    expect(profit.itemsWithoutCost).toBe(0);
  });

  it('fills in the per-line profit for display', () => {
    const items = [line(100_000, 3, 70_000)];

    computeOrderProfit(items, 0);

    expect(items[0]).toMatchObject({ unitProfit: 30_000, totalProfit: 90_000 });
  });

  it('subtracts the order-level discount (coupon + points) from the net profit', () => {
    const profit = computeOrderProfit([line(100_000, 2, 60_000)], 30_000);

    expect(profit.gross).toBe(80_000);
    expect(profit.net).toBe(50_000);
  });

  it('keeps the costed lines of a partially costed order, with their share of the discount', () => {
    const items = [line(100_000, 1, 60_000), line(50_000, 2, null)];

    const profit = computeOrderProfit(items, 10_000);

    expect(profit.gross).toBe(40_000);
    // The costed line is half of the 200,000 order, so it carries half of the discount.
    expect(profit.net).toBe(35_000);
    expect(profit.fullyCosted).toBe(false);
    expect(profit.itemsWithoutCost).toBe(1);
    expect(items[1]).toMatchObject({ unitProfit: null, totalProfit: null });
  });

  it('reports an unknown net profit when no line is costed', () => {
    const profit = computeOrderProfit([line(50_000, 2, null)], 10_000);

    expect(profit.gross).toBe(0);
    expect(profit.net).toBeNull();
  });

  it('treats a zero cost as known, not as missing', () => {
    const profit = computeOrderProfit([line(100_000, 1, 0)], 0);

    expect(profit.gross).toBe(100_000);
    expect(profit.fullyCosted).toBe(true);
  });

  it('keeps a loss negative rather than clamping it', () => {
    const profit = computeOrderProfit([line(50_000, 2, 80_000)], 0);

    expect(profit.gross).toBe(-60_000);
    expect(profit.net).toBe(-60_000);
  });

  it('does not call an empty order fully costed', () => {
    const profit = computeOrderProfit([], 5_000);

    expect(profit.fullyCosted).toBe(false);
    expect(profit.net).toBeNull();
  });

  it('handles the decimal strings the pg driver returns for numeric columns', () => {
    const items = [
      line('100000.00' as unknown as number, 2, '60000.00' as unknown as number),
    ];

    const profit = computeOrderProfit(items, '10000.00' as unknown as number);

    expect(profit.gross).toBe(80_000);
    expect(profit.net).toBe(70_000);
  });
});

/**
 * The cost price, the profit derived from it and the internal order note are admin-only, and the product and order
 * endpoints return raw entities with no serializer in between. `select: false` is the whole
 * defence: it keeps both columns out of every default read, so the storefront cannot receive
 * them even from an endpoint written later. Dropping it would leak silently.
 */
describe('cost columns are hidden by default', () => {
  const columnOptions = (target: unknown, propertyName: string) =>
    getMetadataArgsStorage().columns.find(
      (column) => column.target === target && column.propertyName === propertyName,
    )?.options;

  it('never selects Product.purchasePrice by default', () => {
    expect(columnOptions(Product, 'purchasePrice')?.select).toBe(false);
  });

  it('never selects OrderItem.unitPurchasePrice by default', () => {
    expect(columnOptions(OrderItem, 'unitPurchasePrice')?.select).toBe(false);
  });

  it('never selects Order.adminNote by default', () => {
    expect(columnOptions(Order, 'adminNote')?.select).toBe(false);
  });
});
