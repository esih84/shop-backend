import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { EventBus } from '../../common/events/event-bus';
import {
  ORDER_CREATED,
  ORDER_PAID,
  ORDER_STATUS_CHANGED,
  OrderCreatedEvent,
  OrderPaidEvent,
  OrderStatusChangedEvent,
} from '../../common/contracts/order-events.contract';
import { OrderAttribution } from './entities/order-attribution.entity';
import { Visit } from './entities/visit.entity';
import { VisitDailyStat } from './entities/visit-daily-stat.entity';
import { tehranDay } from './attribution-settings';

/** Order statuses that take an order out of the revenue figures (as in the analytics module). */
const VOID_STATUSES = new Set(['cancelled', 'refunded']);

/** How long a report result is served from memory. */
const REPORT_TTL_MS = 5 * 60 * 1000;
const REPORT_CACHE_MAX = 100;

export interface ChannelReportRow {
  channel: string;
  campaign?: string;
  visits: number;
  orders: number;
  paidOrders: number;
  revenue: number;
  newCustomers: number;
  /** paidOrders / visits; null when the channel had no recorded visit. */
  conversionRate: number | null;
}

/**
 * Keeps `order_attributions` in step with the order events and answers the channel reports from
 * it and from the daily visit counters — never from the orders table.
 */
@Injectable()
export class OrderAttributionsService implements OnModuleInit {
  private readonly reportCache = new Map<string, { at: number; value: unknown }>();

  constructor(
    @InjectRepository(OrderAttribution)
    private readonly repo: Repository<OrderAttribution>,
    @InjectRepository(Visit) private readonly visits: Repository<Visit>,
    @InjectRepository(VisitDailyStat)
    private readonly dailyStats: Repository<VisitDailyStat>,
    private readonly events: EventBus,
  ) {}

  onModuleInit() {
    this.events.subscribe(ORDER_CREATED, (e) => this.onCreated(e));
    this.events.subscribe(ORDER_PAID, (e) => this.onPaid(e));
    this.events.subscribe(ORDER_STATUS_CHANGED, (e) => this.onStatusChanged(e));
  }

  private async onCreated(e: OrderCreatedEvent): Promise<void> {
    await this.repo.upsert(
      {
        orderId: e.orderId,
        userId: e.userId,
        channel: e.channel,
        firstChannel: e.firstChannel,
        campaign: e.campaign,
        creditedVisitId: e.creditedVisitId,
        firstVisitId: e.firstVisitId,
        amount: e.amount,
        createdAt: e.createdAt,
      },
      ['orderId'],
    );
  }

  private async onPaid(e: OrderPaidEvent): Promise<void> {
    await this.repo.update(
      { orderId: e.orderId },
      { paidAt: e.paidAt, amount: e.amount, isFirstPurchase: e.isFirstPurchase },
    );
  }

  private async onStatusChanged(e: OrderStatusChangedEvent): Promise<void> {
    await this.repo.update(
      { orderId: e.orderId },
      { voidedAt: VOID_STATUSES.has(e.status) ? e.at : null },
    );
  }

  /**
   * Visits, orders, paid orders, revenue and conversion per channel, and the same per campaign.
   * Revenue follows the analytics rule: paid in the range, not cancelled or refunded.
   */
  async getReport(from?: Date, to?: Date) {
    const key = `${from?.toISOString() ?? ''}|${to?.toISOString() ?? ''}`;
    const hit = this.reportCache.get(key);
    if (hit && Date.now() - hit.at < REPORT_TTL_MS) return hit.value;

    const [channels, campaigns] = await Promise.all([
      this.aggregate(false, from, to),
      this.aggregate(true, from, to),
    ]);
    const value = {
      channels,
      campaigns: campaigns.filter((r) => r.campaign),
    };

    if (this.reportCache.size >= REPORT_CACHE_MAX) this.reportCache.clear();
    this.reportCache.set(key, { at: Date.now(), value });
    return value;
  }

  private async aggregate(
    byCampaign: boolean,
    from?: Date,
    to?: Date,
  ): Promise<ChannelReportRow[]> {
    const visitsQb = this.dailyStats
      .createQueryBuilder('s')
      .select('s.channel', 'channel')
      .addSelect('SUM(s.visits)', 'visits')
      .groupBy('s.channel');
    if (byCampaign) visitsQb.addSelect('s.campaign', 'campaign').addGroupBy('s.campaign');
    if (from) visitsQb.andWhere('s.day >= :fromDay', { fromDay: tehranDay(from) });
    if (to) visitsQb.andWhere('s.day <= :toDay', { toDay: tehranDay(to) });

    // Old orders placed before tracking existed have no channel: reported as "unknown".
    const channelExpr = "COALESCE(a.channel, 'unknown')";
    const campaignExpr = "COALESCE(a.campaign, '')";

    const ordersQb = this.repo
      .createQueryBuilder('a')
      .select(channelExpr, 'channel')
      .addSelect('COUNT(1)', 'orders')
      .groupBy(channelExpr);
    if (byCampaign) ordersQb.addSelect(campaignExpr, 'campaign').addGroupBy(campaignExpr);
    if (from) ordersQb.andWhere('a.createdAt >= :from', { from });
    if (to) ordersQb.andWhere('a.createdAt <= :to', { to });

    const paidQb = this.repo
      .createQueryBuilder('a')
      .select(channelExpr, 'channel')
      .addSelect('COUNT(1)', 'paidOrders')
      .addSelect('COALESCE(SUM(a.amount), 0)', 'revenue')
      .addSelect('COUNT(1) FILTER (WHERE a.isFirstPurchase)', 'newCustomers')
      .where('a.paidAt IS NOT NULL')
      .andWhere('a.voidedAt IS NULL')
      .groupBy(channelExpr);
    if (byCampaign) paidQb.addSelect(campaignExpr, 'campaign').addGroupBy(campaignExpr);
    if (from) paidQb.andWhere('a.paidAt >= :from', { from });
    if (to) paidQb.andWhere('a.paidAt <= :to', { to });

    type Raw = Record<string, string | null>;
    const [visitRows, orderRows, paidRows] = await Promise.all([
      visitsQb.getRawMany<Raw>(),
      ordersQb.getRawMany<Raw>(),
      paidQb.getRawMany<Raw>(),
    ]);

    const rows = new Map<string, ChannelReportRow>();
    const rowFor = (r: Raw): ChannelReportRow => {
      const channel = r.channel ?? 'unknown';
      const campaign = byCampaign ? (r.campaign ?? '') : undefined;
      const key = `${channel}|${campaign ?? ''}`;
      let row = rows.get(key);
      if (!row) {
        row = {
          channel,
          ...(byCampaign ? { campaign } : {}),
          visits: 0,
          orders: 0,
          paidOrders: 0,
          revenue: 0,
          newCustomers: 0,
          conversionRate: null,
        };
        rows.set(key, row);
      }
      return row;
    };
    for (const r of visitRows) rowFor(r).visits = Number(r.visits ?? 0);
    for (const r of orderRows) rowFor(r).orders = Number(r.orders ?? 0);
    for (const r of paidRows) {
      const row = rowFor(r);
      row.paidOrders = Number(r.paidOrders ?? 0);
      row.revenue = Number(r.revenue ?? 0);
      row.newCustomers = Number(r.newCustomers ?? 0);
    }
    for (const row of rows.values()) {
      row.conversionRate = row.visits > 0 ? row.paidOrders / row.visits : null;
    }
    return [...rows.values()].sort((a, b) => b.revenue - a.revenue || b.visits - a.visits);
  }

  /** Campaign names seen lately, newest first — suggestions for the link builder. */
  async recentCampaigns(limit = 50): Promise<string[]> {
    const rows = await this.dailyStats
      .createQueryBuilder('s')
      .select('s.campaign', 'campaign')
      .addSelect('MAX(s.day)', 'last_day')
      .where("s.campaign <> ''")
      .groupBy('s.campaign')
      .orderBy('last_day', 'DESC')
      .limit(limit)
      .getRawMany<{ campaign: string }>();
    return rows.map((r) => r.campaign);
  }

  /** Where one order came from, with the two visits behind it. */
  async getForOrder(orderId: string) {
    const row = await this.repo.findOne({ where: { orderId } });
    if (!row) throw new NotFoundException('اطلاعات منبع این سفارش ثبت نشده است');
    const ids = [row.firstVisitId, row.creditedVisitId].filter((id): id is string => !!id);
    const visits = ids.length ? await this.visits.find({ where: { id: In(ids) } }) : [];
    const byId = new Map(visits.map((v) => [v.id, v]));
    return {
      ...row,
      amount: Number(row.amount),
      firstVisit: row.firstVisitId ? (byId.get(row.firstVisitId) ?? null) : null,
      creditedVisit: row.creditedVisitId ? (byId.get(row.creditedVisitId) ?? null) : null,
    };
  }
}
