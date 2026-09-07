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
 * Line-level gross profit. Only ever used on a query already narrowed to fully costed orders,
 * so `unit_purchase_price` is never null there and the sum needs no null handling of its own.
 */
const PROFIT_SUM_EXPR =
  'COALESCE(SUM((oi.unitPrice - oi.unitPurchasePrice) * oi.quantity), 0)';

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
 * - `revenue`/`paidOrders`: orders actually paid inside the range (`paidAt`), refunds excluded.
 * - `orders`: orders *placed* inside the range (`createdAt`), every status included.
 * - `newUsers`: customer accounts created inside the range.
 * - `newCustomers`: customers whose *first purchase* happened inside the range.
 *
 * The profit figures have a narrower basis: only *fully costed* paid orders, i.e. those whose
 * every line carries a purchase-price snapshot. Old orders predate the cost column and are not
 * back-filled, so mixing them in would report their whole price as profit. Profit and
 * `costedRevenue` therefore come from the same set of orders, which is what makes the margin
 * honest — comparing profit against the full `revenue` would understate it.
 * - `grossProfit`: sum of (unit price − unit cost) × quantity over those orders' lines.
 * - `netProfit`: `grossProfit` minus their order-level discounts (coupons + redeemed points).
 * - `costedRevenue`/`profitOrders`: the revenue and order count that basis covers.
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
type ProfitRow = { date?: string; grossProfit: string };
type CostedRow = CountRow & { costedRevenue: string; discount: string };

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
    const [paid, placed, newUsers, newCustomers, costed, profit] =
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
        // The order-level sums stay on an unjoined query: joining the lines in would
        // repeat each order row and count its amount once per line.
        this.costedOrdersQb(from, to)
          .select('COUNT(*)', 'count')
          .addSelect('COALESCE(SUM(o.finalAmount), 0)', 'costedRevenue')
          .addSelect('COALESCE(SUM(o.discountAmount), 0)', 'discount')
          .getRawOne<CostedRow>(),
        this.costedProfitQb(from, to).getRawOne<ProfitRow>(),
      ]);

    const grossProfit = Number(profit?.grossProfit ?? 0);

    return {
      revenue: Number(paid?.revenue ?? 0),
      paidOrders: Number(paid?.count ?? 0),
      orders: Number(placed?.count ?? 0),
      newUsers: Number(newUsers?.count ?? 0),
      newCustomers: Number(newCustomers?.count ?? 0),
      grossProfit,
      netProfit: grossProfit - Number(costed?.discount ?? 0),
      costedRevenue: Number(costed?.costedRevenue ?? 0),
      profitOrders: Number(costed?.count ?? 0),
    };
  }

  /** The most profitable products of the range, over the same fully-costed basis as `getSummary`. */
  async getTopProfitProducts(
    from?: Date,
    to?: Date,
    limit = 10,
  ): Promise<ProductProfitRow[]> {
    const rows = await this.costedOrdersQb(from, to)
      .innerJoin('o.items', 'oi')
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
    const [paid, placed, newUsers, newCustomers, costed, profit] =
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
        this.bucket(this.costedOrdersQb(from, to), 'o.paidAt')
          .addSelect('COALESCE(SUM(o.finalAmount), 0)', 'costedRevenue')
          .addSelect('COALESCE(SUM(o.discountAmount), 0)', 'discount')
          .getRawMany<CostedRow>(),
        // Profit needs the lines joined in, which repeats the order row — hence its own
        // query, summing only line-level columns.
        this.costedOrdersQb(from, to)
          .innerJoin('o.items', 'oi')
          .select(this.dayExpr('o.paidAt'), 'date')
          .addSelect(PROFIT_SUM_EXPR, 'grossProfit')
          .groupBy(this.dayExpr('o.paidAt'))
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
    costed.forEach((row) => {
      const point = at(row.date!);
      point.profitOrders = Number(row.count);
      point.costedRevenue = Number(row.costedRevenue);
      // The discount is subtracted here and the gross added below. Both loops write the same
      // day bucket, so netProfit ends up as gross − discount whichever runs first.
      point.netProfit -= Number(row.discount);
    });
    profit.forEach((row) => {
      const point = at(row.date!);
      point.grossProfit = Number(row.grossProfit);
      point.netProfit += point.grossProfit;
    });

    return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  // --- query building -------------------------------------------------------

  /** Orders whose payment succeeded inside the range — the revenue basis. */
  private paidOrdersQb(from?: Date, to?: Date): SelectQueryBuilder<Order> {
    const qb = this.orderRepository
      .createQueryBuilder('o')
      .where('o.paidAt IS NOT NULL')
      .andWhere('o.status != :refunded', { refunded: OrderStatus.REFUNDED });
    return this.applyRange(qb, 'o.paidAt', from, to);
  }

  /**
   * Paid orders every line of which carries a cost snapshot — the profit basis. An order with
   * even one uncosted line is left out entirely rather than counted at a partial cost, and the
   * EXISTS clause drops the (in practice impossible) order with no lines at all, whose
   * NOT EXISTS would otherwise hold vacuously.
   */
  private costedOrdersQb(from?: Date, to?: Date): SelectQueryBuilder<Order> {
    return this.paidOrdersQb(from, to)
      // Raw SQL with its own alias: `oi` is taken by the line join the profit sums use.
      .andWhere(
        'EXISTS (SELECT 1 FROM order_items line WHERE line.order_id = o.id)',
      )
      .andWhere(
        `NOT EXISTS (SELECT 1 FROM order_items line
                     WHERE line.order_id = o.id AND line.unit_purchase_price IS NULL)`,
      );
  }

  /** Gross profit of the whole range as a single row. */
  private costedProfitQb(from?: Date, to?: Date): SelectQueryBuilder<Order> {
    return this.costedOrdersQb(from, to)
      .innerJoin('o.items', 'oi')
      .select(PROFIT_SUM_EXPR, 'grossProfit');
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
