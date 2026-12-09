import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { ProductView } from './entities/product-view.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { User } from '../users/entities/user.entity';
import { Role } from '../../common/decorators/roles.decorator';

/**
 * The shop is Iranian, so a "day" in a report is a Tehran calendar day. The date
 * columns are `timestamptz`, and a bare `DATE(col)` would bucket by the database
 * session timezone (UTC in the container), shifting every day boundary by 3.5h.
 */
const REPORT_TZ = 'Asia/Tehran';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Line-level gross profit. A line without a cost snapshot yields NULL, which SUM skips, so an
 * uncosted line drops out on its own without taking the rest of its order with it.
 */
const PROFIT_SUM_EXPR =
  'COALESCE(SUM((oi.unitPrice - oi.unitPurchasePrice) * oi.quantity), 0)';

/**
 * The costed lines' share of an order's discount, over a row of `orderProfitQb`. The discount is
 * spread over the lines by price, the same rule `computeOrderProfit` applies to a single order.
 */
const DISCOUNT_SHARE_EXPR =
  'COALESCE(po."discountAmount" * po."costedTotal" / NULLIF(po."totalAmount", 0), 0)';

/** Paid orders that were later cancelled or refunded earned nothing, so no report counts them. */
export const UNEARNED_STATUSES = [OrderStatus.REFUNDED, OrderStatus.CANCELLED];

/** Formats an instant as a Tehran calendar day (YYYY-MM-DD), matching `dayExpr`. */
const tehranDay = (date: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: REPORT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

/**
 * Totals for a period. The definitions live here so the dashboard cards and the
 * reports charts can never drift apart:
 * - `revenue`/`paidOrders`: orders actually paid inside the range (`paidAt`), refunded and
 *   cancelled ones excluded.
 * - `orders`: orders *placed* inside the range (`createdAt`), every status included.
 * - `newUsers`: customer accounts created inside the range.
 * - `newCustomers`: customers whose *first purchase* happened inside the range.
 *
 * The profit figures have a narrower basis: the *costed lines* of those paid orders, i.e. the
 * lines that carry a purchase-price snapshot. Lines without one (old orders, products with no
 * recorded cost) are left out rather than reported as pure profit, but they do not take the
 * costed lines of the same order down with them. Profit and `costedRevenue` come from the same
 * lines, which is what makes the margin honest.
 * - `grossProfit`: sum of (unit price − unit cost) × quantity over the costed lines.
 * - `netProfit`: `grossProfit` minus those lines' share of their orders' discounts (coupons +
 *   redeemed points), the discount being spread over an order's lines by price.
 * - `costedRevenue`: what the costed lines brought in after that discount share.
 * - `profitOrders`: paid orders with at least one costed line.
 */
export interface AnalyticsSummary {
  revenue: number;
  paidOrders: number;
  orders: number;
  newUsers: number;
  newCustomers: number;
  grossProfit: number;
  netProfit: number;
  costedRevenue: number;
  profitOrders: number;
}

/** One product's contribution to profit over a range. Gross: order-level discounts are not
 *  spread over lines, so they cannot be attributed to a single product. */
export interface ProductProfitRow {
  productId: string | null;
  productName: string;
  quantity: number;
  revenue: number;
  profit: number;
}

/** One day of the report. `date` is a Tehran calendar day as Gregorian YYYY-MM-DD. */
export interface AnalyticsPoint extends AnalyticsSummary {
  date: string;
}

type CountRow = { date?: string; count: string };
type RevenueRow = CountRow & { revenue: string };
type ProfitRow = CountRow & {
  grossProfit: string;
  discount: string;
  costedRevenue: string;
};

const emptyPoint = (date: string): AnalyticsPoint => ({
  date,
  revenue: 0,
  paidOrders: 0,
  orders: 0,
  newUsers: 0,
  newCustomers: 0,
  grossProfit: 0,
  netProfit: 0,
  costedRevenue: 0,
  profitOrders: 0,
});

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectRepository(ProductView)
    private readonly productViewRepository: Repository<ProductView>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  async trackProductView(
    productId: string,
    userId?: string,
    sessionId?: string,
  ): Promise<void> {
    await this.productViewRepository.save(
      this.productViewRepository.create({ productId, userId, sessionId }),
    );
  }

  async getTopProducts(limit = 10) {
    return this.productViewRepository
      .createQueryBuilder('pv')
      .select('pv.productId', 'productId')
      .addSelect('COUNT(*)', 'views')
      .groupBy('pv.productId')
      .orderBy('views', 'DESC')
      .limit(limit)
      .getRawMany<{ productId: string; views: string }>();
  }

  async getSalesSummary(from: Date, to: Date) {
    return this.orderRepository
      .createQueryBuilder('o')
      .select('DATE(o.createdAt)', 'date')
      .addSelect('COUNT(*)', 'orders')
      .addSelect('SUM(o.finalAmount)', 'revenue')
      .where('o.createdAt BETWEEN :from AND :to', { from, to })
      .groupBy('DATE(o.createdAt)')
      .orderBy('date', 'ASC')
      .getRawMany<{ date: string; orders: string; revenue: string }>();
  }

  /** Totals for the range. Both ends are optional — omitting them means all time. */
  async getSummary(from?: Date, to?: Date): Promise<AnalyticsSummary> {
    const [paid, placed, newUsers, newCustomers, profit] =
      await Promise.all([
        this.paidOrdersQb(from, to)
          .select('COUNT(*)', 'count')
          .addSelect('COALESCE(SUM(o.finalAmount), 0)', 'revenue')
          .getRawOne<RevenueRow>(),
        this.placedOrdersQb(from, to)
          .select('COUNT(*)', 'count')
          .getRawOne<CountRow>(),
        this.newUsersQb(from, to)
          .select('COUNT(*)', 'count')
          .getRawOne<CountRow>(),
        this.newCustomersQb(from, to)
          .select('COUNT(*)', 'count')
          .getRawOne<CountRow>(),
        this.profitSums(this.profitBasisQb(from, to)).getRawOne<ProfitRow>(),
      ]);

    const grossProfit = Number(profit?.grossProfit ?? 0);

    return {
      revenue: Number(paid?.revenue ?? 0),
      paidOrders: Number(paid?.count ?? 0),
      orders: Number(placed?.count ?? 0),
      newUsers: Number(newUsers?.count ?? 0),
      newCustomers: Number(newCustomers?.count ?? 0),
      grossProfit,
      netProfit: grossProfit - Number(profit?.discount ?? 0),
      costedRevenue: Number(profit?.costedRevenue ?? 0),
      profitOrders: Number(profit?.count ?? 0),
    };
  }

  /** The most profitable products of the range, over the same costed lines as `getSummary`. */
  async getTopProfitProducts(
    from?: Date,
    to?: Date,
    limit = 10,
  ): Promise<ProductProfitRow[]> {
    const rows = await this.paidOrdersQb(from, to)
      .innerJoin('o.items', 'oi')
      .andWhere('oi.unitPurchasePrice IS NOT NULL')
      .select('oi.productId', 'productId')
      // The line keeps a name snapshot, so a deleted product still has a label. MIN picks one
      // deterministically when the same product was sold under an older name.
      .addSelect('MIN(oi.productName)', 'productName')
      .addSelect('COALESCE(SUM(oi.quantity), 0)', 'quantity')
      .addSelect('COALESCE(SUM(oi.totalPrice), 0)', 'revenue')
      .addSelect(PROFIT_SUM_EXPR, 'profit')
      .groupBy('oi.productId')
      .orderBy('profit', 'DESC')
      .limit(Math.min(Math.max(limit, 1), 50))
      .getRawMany<{
        productId: string | null;
        productName: string;
        quantity: string;
        revenue: string;
        profit: string;
      }>();

    return rows.map((row) => ({
      productId: row.productId,
      productName: row.productName,
      quantity: Number(row.quantity),
      revenue: Number(row.revenue),
      profit: Number(row.profit),
    }));
  }

  /** One row per Tehran day in the range, zero-filled so the chart has no gaps. */
  async getTimeseries(from: Date, to: Date): Promise<AnalyticsPoint[]> {
    const [paid, placed, newUsers, newCustomers, profit] =
      await Promise.all([
        this.bucket(this.paidOrdersQb(from, to), 'o.paidAt')
          .addSelect('COALESCE(SUM(o.finalAmount), 0)', 'revenue')
          .getRawMany<RevenueRow>(),
        this.bucket(
          this.placedOrdersQb(from, to),
          'o.createdAt',
        ).getRawMany<CountRow>(),
        this.bucket(this.newUsersQb(from, to), 'u.createdAt').getRawMany<CountRow>(),
        this.bucket(
          this.newCustomersQb(from, to),
          'u.firstPurchaseAt',
        ).getRawMany<CountRow>(),
        this.profitSums(this.profitBasisQb(from, to))
          .addSelect(this.dayExpr('po."paidAt"'), 'date')
          .groupBy(this.dayExpr('po."paidAt"'))
          .getRawMany<ProfitRow>(),
      ]);

    const byDay = new Map<string, AnalyticsPoint>(
      this.daysBetween(from, to).map((date) => [date, emptyPoint(date)]),
    );

    // A row can land outside the pre-seeded days when a boundary falls mid-day,
    // so an unknown bucket is created rather than dropped.
    const at = (date: string): AnalyticsPoint => {
      let point = byDay.get(date);
      if (!point) {
        point = emptyPoint(date);
        byDay.set(date, point);
      }
      return point;
    };

    paid.forEach((row) => {
      const point = at(row.date!);
      point.revenue = Number(row.revenue);
      point.paidOrders = Number(row.count);
    });
    placed.forEach((row) => {
      at(row.date!).orders = Number(row.count);
    });
    newUsers.forEach((row) => {
      at(row.date!).newUsers = Number(row.count);
    });
    newCustomers.forEach((row) => {
      at(row.date!).newCustomers = Number(row.count);
    });
    profit.forEach((row) => {
      const point = at(row.date!);
      point.profitOrders = Number(row.count);
      point.grossProfit = Number(row.grossProfit);
      point.netProfit = point.grossProfit - Number(row.discount);
      point.costedRevenue = Number(row.costedRevenue);
    });

    return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  // --- query building -------------------------------------------------------

  /** Orders whose payment succeeded inside the range — the revenue basis. */
  private paidOrdersQb(from?: Date, to?: Date): SelectQueryBuilder<Order> {
    const qb = this.orderRepository
      .createQueryBuilder('o')
      .where('o.paidAt IS NOT NULL')
      .andWhere('o.status NOT IN (:...unearned)', {
        unearned: UNEARNED_STATUSES,
      });
    return this.applyRange(qb, 'o.paidAt', from, to);
  }

  /**
   * One row per paid order that has at least one costed line: its gross over those lines, their
   * combined price, and the order figures needed to work out their share of the discount.
   * Grouped per order because the discount lives on the order and the cost on the line.
   */
  private orderProfitQb(from?: Date, to?: Date): SelectQueryBuilder<Order> {
    return this.paidOrdersQb(from, to)
      .innerJoin('o.items', 'oi')
      .select('o.id', 'orderId')
      .addSelect('o.paidAt', 'paidAt')
      .addSelect('o.totalAmount', 'totalAmount')
      .addSelect('o.discountAmount', 'discountAmount')
      .addSelect(PROFIT_SUM_EXPR, 'gross')
      .addSelect(
        'SUM(CASE WHEN oi.unitPurchasePrice IS NOT NULL THEN oi.totalPrice ELSE 0 END)',
        'costedTotal',
      )
      .groupBy('o.id')
      .having('COUNT(oi.unitPurchasePrice) > 0');
  }

  /** `orderProfitQb` wrapped as a derived table `po`, so its per-order rows can be summed. */
  private profitBasisQb(from?: Date, to?: Date): SelectQueryBuilder<Order> {
    const perOrder = this.orderProfitQb(from, to);
    return this.orderRepository.manager
      .createQueryBuilder()
      .from(`(${perOrder.getQuery()})`, 'po')
      .setParameters(perOrder.getParameters()) as SelectQueryBuilder<Order>;
  }

  /** The profit totals over a `profitBasisQb`. */
  private profitSums<T extends object>(
    qb: SelectQueryBuilder<T>,
  ): SelectQueryBuilder<T> {
    return qb
      .select('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(po."gross"), 0)', 'grossProfit')
      .addSelect(`COALESCE(SUM(${DISCOUNT_SHARE_EXPR}), 0)`, 'discount')
      .addSelect(
        `COALESCE(SUM(po."costedTotal" - ${DISCOUNT_SHARE_EXPR}), 0)`,
        'costedRevenue',
      );
  }

  /** Every order placed inside the range, whatever became of it afterwards. */
  private placedOrdersQb(from?: Date, to?: Date): SelectQueryBuilder<Order> {
    const qb = this.orderRepository.createQueryBuilder('o');
    return this.applyRange(qb, 'o.createdAt', from, to);
  }

  /** Customer sign-ups. Admin accounts are not customers and are never counted. */
  private newUsersQb(from?: Date, to?: Date): SelectQueryBuilder<User> {
    const qb = this.userRepository
      .createQueryBuilder('u')
      .where('u.role = :role', { role: Role.USER });
    return this.applyRange(qb, 'u.createdAt', from, to);
  }

  /** Sign-ups that turned into buyers, dated by their first purchase. */
  private newCustomersQb(from?: Date, to?: Date): SelectQueryBuilder<User> {
    const qb = this.userRepository
      .createQueryBuilder('u')
      .where('u.role = :role', { role: Role.USER })
      .andWhere('u.firstPurchaseAt IS NOT NULL');
    return this.applyRange(qb, 'u.firstPurchaseAt', from, to);
  }

  private applyRange<T extends object>(
    qb: SelectQueryBuilder<T>,
    column: string,
    from?: Date,
    to?: Date,
  ): SelectQueryBuilder<T> {
    if (from) qb.andWhere(`${column} >= :rangeFrom`, { rangeFrom: from });
    if (to) qb.andWhere(`${column} <= :rangeTo`, { rangeTo: to });
    return qb;
  }

  /** Turns a filtered query into `date, count` rows bucketed by Tehran day. */
  private bucket<T extends object>(
    qb: SelectQueryBuilder<T>,
    column: string,
  ): SelectQueryBuilder<T> {
    const day = this.dayExpr(column);
    return qb.select(day, 'date').addSelect('COUNT(*)', 'count').groupBy(day);
  }

  /**
   * `to_char` rather than a bare `::date` cast: the pg driver turns a `date` value
   * into a JS Date at *local* midnight, which would undo the timezone conversion.
   */
  private dayExpr(column: string): string {
    return `to_char((${column} AT TIME ZONE '${REPORT_TZ}')::date, 'YYYY-MM-DD')`;
  }

  private daysBetween(from: Date, to: Date): string[] {
    const days: string[] = [];
    const seen = new Set<string>();
    for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) {
      const day = tehranDay(new Date(t));
      if (!seen.has(day)) {
        seen.add(day);
        days.push(day);
      }
    }
    // A range shorter than one step still has to produce its final bucket.
    const last = tehranDay(to);
    if (!seen.has(last)) days.push(last);
    return days;
  }
}
