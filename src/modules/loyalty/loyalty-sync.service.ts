import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import { EventBus } from '../../common/events/event-bus';
import {
  ORDER_ITEMS_CHANGED,
  ORDER_PAID,
  ORDER_STATUS_CHANGED,
} from '../../common/contracts/order-events.contract';
import { SETTINGS_CHANGED } from '../../common/contracts/settings-events.contract';
import { SettingsService } from '../settings/settings.service';
import { CouponsService } from '../coupons/coupons.service';
import { readClubConfig, type ClubConfig } from './club-config';
import { CustomerFactsReader } from './customer-facts';
import { PointsLedger } from './points-ledger';
import { ProgramPeriodsService } from './program-periods.service';
import { planSync } from './loyalty-sync.planner';
import { PointTransaction, PointTransactionType } from './entities/point-transaction.entity';
import { UserLoyalty } from './entities/user-loyalty.entity';
import { LoyaltyRewardClaim } from './entities/loyalty-reward-claim.entity';

const VOID_STATUSES = new Set(['cancelled', 'refunded']);

/** A customer synced this recently is not synced again by a read (a page fires several). */
const FRESH_MS = 15 * 1000;
const FRESH_MAX_ENTRIES = 5000;

const GRANT_TYPES: Record<'earn' | 'bonus' | 'refund', PointTransactionType> = {
  earn: PointTransactionType.EARN,
  bonus: PointTransactionType.BONUS,
  refund: PointTransactionType.REFUND,
};

/**
 * Brings a customer's points in line with the facts (see `loyalty-sync.planner.ts`).
 *
 * Runs on the order events, so points land the moment an order is paid or cancelled, and before
 * every club read, which also repairs anything an in-process event lost (a restart between the
 * commit and the handler).
 */
@Injectable()
export class LoyaltySyncService implements OnModuleInit {
  private readonly logger = new Logger(LoyaltySyncService.name);
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly syncedAt = new Map<string, number>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: SettingsService,
    private readonly facts: CustomerFactsReader,
    private readonly ledger: PointsLedger,
    private readonly periods: ProgramPeriodsService,
    private readonly coupons: CouponsService,
    private readonly events: EventBus,
    @InjectRepository(UserLoyalty) private readonly accounts: Repository<UserLoyalty>,
    @InjectRepository(LoyaltyRewardClaim)
    private readonly claims: Repository<LoyaltyRewardClaim>,
  ) {}

  onModuleInit() {
    this.events.subscribe(ORDER_PAID, (e) => this.syncUser(e.userId, { force: true }));
    // An edit moves a paid order's amount, which the club's spend-based figures read.
    this.events.subscribe(ORDER_ITEMS_CHANGED, async (e) => {
      if (e.paid) await this.syncUser(e.userId, { force: true });
    });
    this.events.subscribe(ORDER_STATUS_CHANGED, async (e) => {
      if (!VOID_STATUSES.has(e.status)) return;
      await this.releaseRewardCodes(e.orderId);
      await this.syncUser(e.userId, { force: true });
    });
    this.events.subscribe(SETTINGS_CHANGED, async (e) => {
      if (e.keys && !e.keys.includes('club.enabled')) return;
      const config = await this.config();
      await this.periods.reconcile(config.enabled, e.at);
    });
  }

  async config(): Promise<ClubConfig> {
    return readClubConfig(await this.settings.getFlat());
  }

  /**
   * Syncs one customer. Concurrent calls for the same customer share one run; a read skips a
   * customer synced in the last few seconds unless `force` is set.
   */
  async syncUser(userId: string, opts: { force?: boolean } = {}): Promise<void> {
    if (!opts.force) {
      const at = this.syncedAt.get(userId);
      if (at && Date.now() - at < FRESH_MS) return;
    }
    const running = this.inflight.get(userId);
    if (running) {
      await running.catch(() => undefined);
      // A forced sync must see the state after the event that triggered it, so it runs again.
      if (!opts.force) return;
    }
    const run = this.run(userId).finally(() => this.inflight.delete(userId));
    this.inflight.set(userId, run);
    await run;
  }

  private async run(userId: string): Promise<void> {
    const config = await this.config();
    // Nothing to do for a customer the club never saw while it is off.
    if (!config.enabled) {
      const existing = await this.accounts.findOne({
        where: { userId },
        select: { id: true, activatedAt: true },
      });
      if (!existing?.activatedAt) return;
    }
    const periods = await this.periods.list(config.enabled);

    await this.dataSource.transaction(async (m) => {
      const acc = await this.ledger.lockAccount(m, userId);
      const now = new Date();
      if (!acc.activatedAt) {
        if (!config.enabled) return;
        acc.activatedAt = now;
      }

      const [facts, keyed] = await Promise.all([
        this.facts.read(userId, m),
        m.find(PointTransaction, {
          where: { userId, idempotencyKey: Not(IsNull()), reversedAt: IsNull() },
        }),
      ]);
      const byKey = new Map(keyed.map((t) => [t.idempotencyKey!, t]));

      const plan = planSync({
        config,
        periods,
        facts,
        heldGrants: keyed
          .filter((t) => t.points > 0)
          .map((t) => ({ key: t.idempotencyKey!, points: t.points, referenceId: t.referenceId })),
        checkoutSpends: keyed
          .filter((t) => t.points < 0 && t.idempotencyKey!.startsWith('checkout:'))
          .map((t) => ({ orderId: t.orderId!, points: -t.points })),
        giftsUnlocked: acc.giftsUnlockedAt != null,
      });

      for (const action of plan.actions) {
        if (action.kind === 'reverse') {
          const grant = byKey.get(action.key);
          if (grant) await this.ledger.reverse(m, acc, grant, action.reason, now);
        } else if (action.kind === 'grant') {
          await this.ledger.grant(
            m,
            acc,
            {
              points: action.points,
              type: GRANT_TYPES[action.type],
              reason: action.reason,
              key: action.key,
              orderId: action.orderId,
              referenceType: action.referenceType,
              referenceId: action.referenceId,
              locked: action.locked,
              expiryMonths: config.expiryMonths,
            },
            now,
          );
        } else {
          await this.ledger.unlock(m, acc, now);
        }
      }

      acc.lifetimeOrders = plan.creditedOrders;
      acc.totalSpent = plan.creditedAmount;
      await this.ledger.finalize(m, acc);
    });

    if (this.syncedAt.size >= FRESH_MAX_ENTRIES) this.syncedAt.clear();
    this.syncedAt.set(userId, Date.now());
  }

  /**
   * A cancelled or refunded order gives back the club codes it used, so the customer can use
   * them again (while they are still valid). Ordinary codes stay used, as before.
   */
  private async releaseRewardCodes(orderId: string): Promise<void> {
    const used = await this.coupons.couponIdsUsedByOrder(orderId);
    if (!used.length) return;
    const ours = await this.claims.find({
      where: { couponId: In(used) },
      select: { couponId: true },
    });
    const ids = ours.map((c) => c.couponId!).filter(Boolean);
    const released = await this.coupons.releaseUsagesForOrder(orderId, ids);
    if (released) this.logger.log(`released ${released} club code(s) of cancelled order ${orderId}`);
  }
}
