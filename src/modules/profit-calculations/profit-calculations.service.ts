import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import { OrderItem } from '../orders/entities/order-item.entity';
import { Product } from '../products/entities/product.entity';
import { computeOrderProfit } from '../orders/order-profit.util';
import { UNEARNED_STATUSES } from '../analytics/analytics.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { paginated } from '../../common/dto/paginated-result';
import { User } from '../users/entities/user.entity';
import {
  AppliedItem,
  ProfitCalculation,
  ProfitCalculationStatus,
  ProfitCalculationSummary,
} from './entities/profit-calculation.entity';
import {
  ListProfitCalculationsDto,
  PreviewProfitDto,
  ProfitRangeDto,
  SaveProfitCalculationDto,
} from './dto/profit-calculation.dto';
import {
  buildCostResolver,
  CostRule,
  CostSource,
  productKey,
  referencedBoundIds,
} from './profit-rules.util';

/** An uncosted line as the calculator shows it. */
export interface PreviewLine {
  orderItemId: string;
  orderId: string;
  orderNumber: string | null;
  createdAt: Date;
  paidAt: Date | null;
  quantity: number;
  unitPrice: number;
  /** The cost the rules give this line, or null when none (or conflicting ones) match. */
  cost: number | null;
  source: CostSource | null;
  conflict: boolean;
}

/** One product that has at least one uncosted line in the range. */
export interface PreviewProduct {
  key: string;
  productId: string | null;
  productName: string;
  /** The product's current cost — a suggestion only, never applied on its own. */
  currentPurchasePrice: number | null;
  uncostedQty: number;
  minUnitPrice: number;
  maxUnitPrice: number;
  resolvedLines: number;
  conflicts: number;
  lines: PreviewLine[];
}

export interface ProfitPreview {
  range: {
    rangeType: ProfitRangeDto['rangeType'];
    from: Date;
    to: Date;
    fromOrderNumber: string | null;
    toOrderNumber: string | null;
  };
  summary: ProfitCalculationSummary;
  products: PreviewProduct[];
}

interface ResolvedRange {
  from: Date;
  to: Date;
  /** SQL condition on alias `o` selecting the range, with its parameters. */
  where: string;
  params: Record<string, unknown>;
  fromOrderNumber: string | null;
  toOrderNumber: string | null;
}

interface Computation {
  preview: ProfitPreview;
  /** Line ids to fill, grouped by the cost each one gets. */
  fills: Map<number, string[]>;
}

/** Postgres caps bind parameters; keep each UPDATE's id list well under it. */
const UPDATE_CHUNK = 1000;

const chunk = <T>(list: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

/**
 * The profit calculator: prices the uncosted lines of a range of paid orders with the admin's
 * rules, reports the resulting profit with the exact definitions of the order page and the
 * reports (`computeOrderProfit`, paid = `paidAt` set and not cancelled/refunded), and can write
 * the costs onto the lines that are still empty — never over a stored cost.
 */
@Injectable()
export class ProfitCalculationsService {
  constructor(
    @InjectRepository(ProfitCalculation)
    private readonly repo: Repository<ProfitCalculation>,
    private readonly dataSource: DataSource,
    private readonly auditLog: AuditLogService,
  ) {}

  preview(dto: PreviewProfitDto): Promise<ProfitPreview> {
    return this.compute(this.dataSource.manager, dto.range, dto.rules).then(
      (c) => c.preview,
    );
  }

  async findAll(query: ListProfitCalculationsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [data, total] = await this.repo.findAndCount({
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(data, total, page, limit);
  }

  async findOne(id: string): Promise<ProfitCalculation> {
    const calc = await this.repo.findOne({ where: { id } });
    if (!calc) throw new NotFoundException('محاسبه یافت نشد');
    return calc;
  }

  async create(dto: SaveProfitCalculationDto, admin: User) {
    const { preview } = await this.compute(this.dataSource.manager, dto.range, dto.rules);
    const calc = this.repo.create({
      ...this.rangeColumns(dto, preview),
      title: dto.title?.trim() || null,
      rules: dto.rules,
      summary: preview.summary,
      status: ProfitCalculationStatus.DRAFT,
      createdById: admin?.id ?? null,
    });
    return this.repo.save(calc);
  }

  async update(id: string, dto: SaveProfitCalculationDto) {
    const calc = await this.findOne(id);
    this.assertEditable(calc);
    const { preview } = await this.compute(this.dataSource.manager, dto.range, dto.rules);
    Object.assign(calc, this.rangeColumns(dto, preview), {
      title: dto.title?.trim() || null,
      rules: dto.rules,
      summary: preview.summary,
    });
    return this.repo.save(calc);
  }

  async remove(id: string) {
    const calc = await this.findOne(id);
    if (calc.status === ProfitCalculationStatus.APPLIED) {
      throw new BadRequestException(
        'محاسبه‌ی ثبت‌شده روی سفارش‌ها را نمی‌توان حذف کرد؛ ابتدا آن را برگردانید',
      );
    }
    await this.repo.delete(id);
    return { deleted: true };
  }

  /**
   * Writes the rule costs onto the lines of the range that still have no cost. The `IS NULL`
   * guard sits in the UPDATE itself, so a line costed meanwhile (by another calculation or a
   * product change) is never overwritten.
   */
  async apply(id: string) {
    const result = await this.dataSource.transaction(async (manager) => {
      const calc = await manager.findOne(ProfitCalculation, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!calc) throw new NotFoundException('محاسبه یافت نشد');
      this.assertEditable(calc);

      const { preview, fills } = await this.compute(
        manager,
        this.rangeOf(calc),
        calc.rules,
      );
      if (preview.summary.conflicts > 0) {
        throw new BadRequestException(
          'برای بعضی اقلام چند قیمت متفاوت تعریف شده؛ ابتدا تداخل‌ها را برطرف کنید',
        );
      }

      const applied: AppliedItem[] = [];
      for (const [cost, ids] of fills) {
        for (const part of chunk(ids, UPDATE_CHUNK)) {
          const res = await manager
            .createQueryBuilder()
            .update(OrderItem)
            .set({ unitPurchasePrice: cost })
            .where('id IN (:...ids)', { ids: part })
            .andWhere('unit_purchase_price IS NULL')
            .returning('id')
            .execute();
          for (const row of res.raw as { id: string }[]) {
            applied.push({ id: row.id, cost });
          }
        }
      }
      if (applied.length === 0) {
        throw new BadRequestException('هیچ قلم بی‌قیمتی برای ثبت وجود ندارد');
      }

      calc.status = ProfitCalculationStatus.APPLIED;
      calc.appliedItems = applied;
      calc.appliedAt = new Date();
      calc.summary = preview.summary;
      await manager.save(calc);
      return { calc, items: applied.length, orders: preview.summary.orders };
    });

    this.auditLog.record({
      action: 'profit_calc.apply',
      entityType: 'profit_calculation',
      entityId: id,
      entityLabel: this.label(result.calc),
      meta: { items: result.items, orders: result.orders },
    });
    delete result.calc.appliedItems;
    return result.calc;
  }

  /**
   * Clears exactly the lines this calculation filled — and only where they still hold the cost
   * it wrote, so a later correction made elsewhere survives the revert.
   */
  async revert(id: string) {
    const result = await this.dataSource.transaction(async (manager) => {
      const calc = await manager
        .getRepository(ProfitCalculation)
        .createQueryBuilder('c')
        .addSelect('c.appliedItems')
        .where('c.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!calc) throw new NotFoundException('محاسبه یافت نشد');
      if (calc.status !== ProfitCalculationStatus.APPLIED) {
        throw new BadRequestException('این محاسبه روی سفارش‌ها ثبت نشده است');
      }

      const byCost = new Map<number, string[]>();
      for (const item of calc.appliedItems ?? []) {
        const list = byCost.get(Number(item.cost)) ?? [];
        list.push(item.id);
        byCost.set(Number(item.cost), list);
      }
      let cleared = 0;
      for (const [cost, ids] of byCost) {
        for (const part of chunk(ids, UPDATE_CHUNK)) {
          const res = await manager
            .createQueryBuilder()
            .update(OrderItem)
            .set({ unitPurchasePrice: null })
            .where('id IN (:...ids)', { ids: part })
            .andWhere('unit_purchase_price = :cost', { cost })
            .execute();
          cleared += res.affected ?? 0;
        }
      }

      calc.status = ProfitCalculationStatus.REVERTED;
      calc.appliedItems = [];
      calc.appliedAt = null;
      await manager.save(calc);
      return { calc, cleared };
    });

    this.auditLog.record({
      action: 'profit_calc.revert',
      entityType: 'profit_calculation',
      entityId: id,
      entityLabel: this.label(result.calc),
      meta: { items: result.cleared },
    });
    delete result.calc.appliedItems;
    return result.calc;
  }

  // --- computation ----------------------------------------------------------

  private async compute(
    manager: EntityManager,
    rangeDto: ProfitRangeDto,
    rules: CostRule[],
  ): Promise<Computation> {
    const range = await this.resolveRange(manager, rangeDto);

    const orders = await manager
      .getRepository(Order)
      .createQueryBuilder('o')
      .innerJoin('o.items', 'oi')
      .select([
        'o.id',
        'o.orderNumber',
        'o.createdAt',
        'o.paidAt',
        'o.discountAmount',
        'o.finalAmount',
        'oi.id',
        'oi.productId',
        'oi.productName',
        'oi.quantity',
        'oi.unitPrice',
        'oi.unitPurchasePrice',
      ])
      .where('o.paidAt IS NOT NULL')
      .andWhere('o.status NOT IN (:...unearned)', { unearned: UNEARNED_STATUSES })
      .andWhere(range.where, range.params)
      .orderBy('o.createdAt', 'ASC')
      .addOrderBy('oi.id', 'ASC')
      .getMany();

    const boundIds = referencedBoundIds(rules);
    const bounds = new Map<string, Date>();
    if (boundIds.length) {
      const rows = await manager.getRepository(Order).find({
        select: { id: true, createdAt: true },
        where: { id: In(boundIds) },
      });
      for (const row of rows) bounds.set(row.id, row.createdAt);
    }
    const resolve = buildCostResolver(rules, bounds);

    const summary: ProfitCalculationSummary = {
      orders: orders.length,
      revenue: 0,
      costedRevenue: 0,
      grossProfit: 0,
      netProfit: 0,
      uncostedItems: 0,
      ruleCostedItems: 0,
      conflicts: 0,
    };
    const products = new Map<string, PreviewProduct>();
    const fills = new Map<number, string[]>();

    for (const order of orders) {
      summary.revenue += Number(order.finalAmount);
      const lines = order.items.map((item) => {
        const stored = item.unitPurchasePrice;
        if (stored !== null && stored !== undefined) {
          return { unitPrice: item.unitPrice, quantity: item.quantity, unitPurchasePrice: Number(stored) };
        }

        const productId = item.productId ?? null;
        const resolution = resolve({
          productId,
          productName: item.productName,
          orderId: order.id,
          createdAt: order.createdAt,
          paidAt: order.paidAt ?? null,
        });
        const cost = resolution.kind === 'resolved' ? resolution.cost : null;

        const key = productKey(productId, item.productName);
        let product = products.get(key);
        if (!product) {
          product = {
            key,
            productId,
            productName: item.productName,
            currentPurchasePrice: null,
            uncostedQty: 0,
            minUnitPrice: Number(item.unitPrice),
            maxUnitPrice: Number(item.unitPrice),
            resolvedLines: 0,
            conflicts: 0,
            lines: [],
          };
          products.set(key, product);
        }
        product.uncostedQty += item.quantity;
        product.minUnitPrice = Math.min(product.minUnitPrice, Number(item.unitPrice));
        product.maxUnitPrice = Math.max(product.maxUnitPrice, Number(item.unitPrice));
        product.lines.push({
          orderItemId: item.id,
          orderId: order.id,
          orderNumber: order.orderNumber ?? null,
          createdAt: order.createdAt,
          paidAt: order.paidAt ?? null,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          cost,
          source: resolution.kind === 'none' ? null : resolution.source,
          conflict: resolution.kind === 'conflict',
        });

        if (resolution.kind === 'conflict') {
          product.conflicts++;
          summary.conflicts++;
          summary.uncostedItems++;
        } else if (cost === null) {
          summary.uncostedItems++;
        } else {
          product.resolvedLines++;
          summary.ruleCostedItems++;
          const ids = fills.get(cost) ?? [];
          ids.push(item.id);
          fills.set(cost, ids);
        }
        return { unitPrice: item.unitPrice, quantity: item.quantity, unitPurchasePrice: cost };
      });

      const profit = computeOrderProfit(lines, Number(order.discountAmount));
      if (profit.net === null) continue;
      const costedTotal = lines.reduce(
        (sum, l) =>
          l.unitPurchasePrice === null ? sum : sum + Number(l.unitPrice) * l.quantity,
        0,
      );
      const discountShare = profit.gross - profit.net;
      summary.grossProfit += profit.gross;
      summary.netProfit += profit.net;
      summary.costedRevenue += costedTotal - discountShare;
    }

    await this.attachCurrentCosts(manager, products);

    return {
      preview: {
        range: {
          rangeType: rangeDto.rangeType,
          from: range.from,
          to: range.to,
          fromOrderNumber: range.fromOrderNumber,
          toOrderNumber: range.toOrderNumber,
        },
        summary,
        products: [...products.values()].sort((a, b) => b.uncostedQty - a.uncostedQty),
      },
      fills,
    };
  }

  /** Orders mode is bounded by the two orders' placement time; dates mode by payment time. */
  private async resolveRange(
    manager: EntityManager,
    range: ProfitRangeDto,
  ): Promise<ResolvedRange> {
    if (range.rangeType === 'dates') {
      if (!range.fromDate || !range.toDate) {
        throw new BadRequestException('بازه‌ی تاریخ کامل نیست');
      }
      const a = new Date(range.fromDate);
      const b = new Date(range.toDate);
      const [from, to] = a <= b ? [a, b] : [b, a];
      return {
        from,
        to,
        where: 'o.paidAt BETWEEN :rangeFrom AND :rangeTo',
        params: { rangeFrom: from, rangeTo: to },
        fromOrderNumber: null,
        toOrderNumber: null,
      };
    }

    if (!range.fromOrderId || !range.toOrderId) {
      throw new BadRequestException('سفارش ابتدا و انتهای بازه را انتخاب کنید');
    }
    const rows = await manager.getRepository(Order).find({
      select: { id: true, createdAt: true, orderNumber: true },
      where: { id: In([range.fromOrderId, range.toOrderId]) },
    });
    const first = rows.find((r) => r.id === range.fromOrderId);
    const last = rows.find((r) => r.id === range.toOrderId);
    if (!first || !last) throw new NotFoundException('سفارش ابتدا یا انتهای بازه یافت نشد');
    const [lo, hi] = first.createdAt <= last.createdAt ? [first, last] : [last, first];
    // Bounded by subqueries, not by the loaded dates: Postgres keeps microseconds that a JS Date
    // drops, so a round-tripped bound could leave out the boundary order itself.
    const bound = (param: string) => `(SELECT b.created_at FROM orders b WHERE b.id = :${param})`;
    return {
      from: lo.createdAt,
      to: hi.createdAt,
      where: `o.createdAt BETWEEN ${bound('rangeLo')} AND ${bound('rangeHi')}`,
      params: { rangeLo: lo.id, rangeHi: hi.id },
      fromOrderNumber: lo.orderNumber ?? null,
      toOrderNumber: hi.orderNumber ?? null,
    };
  }

  private async attachCurrentCosts(
    manager: EntityManager,
    products: Map<string, PreviewProduct>,
  ) {
    const ids = [...products.values()]
      .map((p) => p.productId)
      .filter((id): id is string => !!id);
    if (!ids.length) return;
    const rows: { id: string; purchasePrice: string | null }[] = await manager
      .getRepository(Product)
      .createQueryBuilder('p')
      .select('p.id', 'id')
      .addSelect('p.purchasePrice', 'purchasePrice')
      .where('p.id IN (:...ids)', { ids })
      .getRawMany();
    for (const row of rows) {
      const product = products.get(row.id);
      if (product && row.purchasePrice !== null) {
        product.currentPurchasePrice = Number(row.purchasePrice);
      }
    }
  }

  // --- helpers --------------------------------------------------------------

  private assertEditable(calc: ProfitCalculation) {
    if (calc.status === ProfitCalculationStatus.APPLIED) {
      throw new BadRequestException(
        'این محاسبه روی سفارش‌ها ثبت شده؛ برای تغییر ابتدا آن را برگردانید',
      );
    }
  }

  private rangeColumns(dto: PreviewProfitDto, preview: ProfitPreview) {
    const isOrders = dto.range.rangeType === 'orders';
    return {
      rangeType: dto.range.rangeType,
      fromOrderId: isOrders ? dto.range.fromOrderId : null,
      toOrderId: isOrders ? dto.range.toOrderId : null,
      fromOrderNumber: isOrders ? preview.range.fromOrderNumber : null,
      toOrderNumber: isOrders ? preview.range.toOrderNumber : null,
      fromDate: isOrders ? null : preview.range.from,
      toDate: isOrders ? null : preview.range.to,
    };
  }

  private rangeOf(calc: ProfitCalculation): ProfitRangeDto {
    return {
      rangeType: calc.rangeType,
      fromOrderId: calc.fromOrderId ?? undefined,
      toOrderId: calc.toOrderId ?? undefined,
      fromDate: calc.fromDate?.toISOString(),
      toDate: calc.toDate?.toISOString(),
    };
  }

  private label(calc: ProfitCalculation): string {
    if (calc.title) return calc.title;
    if (calc.rangeType === 'orders') {
      return `${calc.fromOrderNumber ?? '?'} تا ${calc.toOrderNumber ?? '?'}`;
    }
    return 'بازه‌ی تاریخ';
  }
}
