import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { CouponsService } from '../coupons/coupons.service';
import { CouponType } from '../coupons/entities/coupon.entity';
import { AuditLogService } from '../audit-log/audit-log.service';
import { LoyaltyReward, type RewardKind } from './entities/loyalty-reward.entity';
import { LoyaltyRewardClaim } from './entities/loyalty-reward-claim.entity';
import { LoyaltyTier } from './entities/loyalty-tier.entity';
import { UserLoyalty } from './entities/user-loyalty.entity';
import { PointTransactionType } from './entities/point-transaction.entity';
import { PointsLedger } from './points-ledger';
import { LoyaltySyncService } from './loyalty-sync.service';
import { CustomerFactsReader, activeOrders } from './customer-facts';
import { CreateRewardDto, UpdateRewardDto } from './dto/loyalty.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

const COUPON_TYPES: Record<Exclude<RewardKind, 'donation'>, CouponType> = {
  fixed_coupon: CouponType.FIXED,
  percent_coupon: CouponType.PERCENTAGE,
  shipping_coupon: CouponType.SHIPPING,
};

/** Why a reward cannot be taken right now, most binding first. */
export type RewardStatus =
  | 'available'
  | 'limit_reached'
  | 'cooldown'
  | 'needs_tier'
  | 'needs_orders'
  | 'needs_points';

export interface RewardEligibility {
  status: RewardStatus;
  missingPoints: number;
  orders: { have: number; need: number };
  /** When a cooldown ends. */
  availableAt: Date | null;
  claimedCount: number;
}

interface EligibilityContext {
  account: UserLoyalty;
  activeOrderCount: number;
  tiers: LoyaltyTier[];
  /** This customer's earlier claims of the reward, newest first. */
  claims: LoyaltyRewardClaim[];
  now: Date;
}

export function evaluateReward(reward: LoyaltyReward, ctx: EligibilityContext): RewardEligibility {
  const missingPoints = Math.max(0, reward.costPoints - ctx.account.availablePoints);
  const need = reward.minPriorOrders ?? 0;
  const base = {
    missingPoints,
    orders: { have: Math.min(ctx.activeOrderCount, need), need },
    availableAt: null as Date | null,
    claimedCount: ctx.claims.length,
  };

  if (reward.perUserLimit != null && reward.perUserLimit > 0 && ctx.claims.length >= reward.perUserLimit) {
    return { ...base, status: 'limit_reached' };
  }
  const last = ctx.claims[0];
  if (reward.cooldownDays && last) {
    const until = new Date(last.createdAt.getTime() + reward.cooldownDays * DAY_MS);
    if (until > ctx.now) return { ...base, status: 'cooldown', availableAt: until };
  }
  if (reward.minTierId) {
    const required = ctx.tiers.find((t) => t.id === reward.minTierId);
    const current = ctx.tiers.find((t) => t.id === ctx.account.tierId);
    if (required && (current?.minPoints ?? -1) < required.minPoints) {
      return { ...base, status: 'needs_tier' };
    }
  }
  if (ctx.activeOrderCount < need) return { ...base, status: 'needs_orders' };
  if (missingPoints > 0) return { ...base, status: 'needs_points' };
  return { ...base, status: 'available' };
}

const REFUSAL: Record<Exclude<RewardStatus, 'available'>, string> = {
  limit_reached: 'سقف دریافت این پاداش برای شما پر شده است',
  cooldown: 'این پاداش را به‌تازگی گرفته‌اید؛ کمی بعد دوباره امتحان کنید',
  needs_tier: 'این پاداش برای سطح بالاتر باشگاه است',
  needs_orders: 'برای این پاداش باید سفارش‌های بیشتری ثبت کرده باشید',
  needs_points: 'امتیاز قابل استفاده‌ی شما کافی نیست',
};

@Injectable()
export class LoyaltyRewardsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(LoyaltyReward) private readonly rewards: Repository<LoyaltyReward>,
    @InjectRepository(LoyaltyRewardClaim)
    private readonly claims: Repository<LoyaltyRewardClaim>,
    @InjectRepository(UserLoyalty) private readonly accounts: Repository<UserLoyalty>,
    private readonly ledger: PointsLedger,
    private readonly sync: LoyaltySyncService,
    private readonly facts: CustomerFactsReader,
    private readonly coupons: CouponsService,
    private readonly auditLog: AuditLogService,
  ) {}

  /** The active catalogue, each reward with what stands between this customer and it. */
  async listForUser(userId: string) {
    await this.sync.syncUser(userId);
    const [account, facts, catalogue, claims, tiers] = await Promise.all([
      this.accounts.findOneOrFail({ where: { userId } }),
      this.facts.read(userId),
      this.rewards.find({ where: { isActive: true }, order: { sortOrder: 'ASC', createdAt: 'ASC' } }),
      this.claims.find({ where: { userId }, order: { createdAt: 'DESC' } }),
      this.ledger.tiers(),
    ]);
    const now = new Date();
    const activeOrderCount = activeOrders(facts).length;
    return catalogue.map((reward) => ({
      ...rewardView(reward),
      ...evaluateReward(reward, {
        account,
        activeOrderCount,
        tiers,
        claims: claims.filter((c) => c.rewardId === reward.id),
        now,
      }),
      minTierName: tiers.find((t) => t.id === reward.minTierId)?.name ?? null,
    }));
  }

  /**
   * Spends the points and issues the reward in one transaction. `requestKey` (the client's
   * Idempotency-Key) makes a retried request return the first claim instead of paying twice.
   */
  async claim(userId: string, rewardId: string, requestKey: string) {
    await this.sync.syncUser(userId, { force: true });
    const claim = await this.dataSource.transaction(async (m) => {
      const account = await this.ledger.lockAccount(m, userId);
      const previous = await m.findOne(LoyaltyRewardClaim, { where: { userId, requestKey } });
      if (previous) return previous;

      const reward = await m.findOne(LoyaltyReward, { where: { id: rewardId, isActive: true } });
      if (!reward) throw new NotFoundException('این پاداش پیدا نشد یا دیگر فعال نیست');

      const [facts, earlier, tiers] = await Promise.all([
        this.facts.read(userId, m),
        m.find(LoyaltyRewardClaim, { where: { userId, rewardId }, order: { createdAt: 'DESC' } }),
        this.ledger.tiers(),
      ]);
      const now = new Date();
      const verdict = evaluateReward(reward, {
        account,
        activeOrderCount: activeOrders(facts).length,
        tiers,
        claims: earlier,
        now,
      });
      if (verdict.status !== 'available') throw new BadRequestException(REFUSAL[verdict.status]);

      const claimId = randomUUID();
      await this.ledger.spend(m, account, {
        points: reward.costPoints,
        type: PointTransactionType.REDEEM,
        reason: `دریافت پاداش: ${reward.title}`,
        referenceType: 'reward_claim',
        referenceId: claimId,
      });
      const expiresAt =
        reward.kind !== 'donation' && reward.validDays > 0
          ? new Date(now.getTime() + reward.validDays * DAY_MS)
          : null;
      const coupon =
        reward.kind === 'donation'
          ? null
          : await this.coupons.issuePersonal(m, {
              userId,
              type: COUPON_TYPES[reward.kind],
              value: Number(reward.value),
              maxDiscount: reward.maxDiscount != null ? Number(reward.maxDiscount) : null,
              minPurchase: Number(reward.minPurchase ?? 0),
              endDate: expiresAt,
            });
      const saved = await m.save(
        m.create(LoyaltyRewardClaim, {
          id: claimId,
          userId,
          rewardId: reward.id,
          title: reward.title,
          kind: reward.kind,
          value: reward.value,
          points: reward.costPoints,
          couponId: coupon?.id ?? null,
          couponCode: coupon?.code ?? null,
          expiresAt,
          requestKey,
        }),
      );
      await this.ledger.finalize(m, account);
      return saved;
    });
    const [view] = await this.claimViews([claim]);
    return view;
  }

  /** The customer's rewards, newest first, with whether each code is still usable. */
  async listClaims(userId: string) {
    const claims = await this.claims.find({ where: { userId }, order: { createdAt: 'DESC' } });
    return this.claimViews(claims);
  }

  private async claimViews(claims: LoyaltyRewardClaim[]) {
    const used = await this.coupons.usedCouponIds(
      claims.map((c) => c.couponId).filter((id): id is string => Boolean(id)),
    );
    const now = new Date();
    return claims.map((c) => ({
      id: c.id,
      rewardId: c.rewardId ?? null,
      title: c.title,
      kind: c.kind,
      value: Number(c.value),
      points: c.points,
      code: c.couponCode ?? null,
      expiresAt: c.expiresAt ?? null,
      createdAt: c.createdAt,
      status:
        c.kind === 'donation'
          ? ('donated' as const)
          : c.couponId && used.has(c.couponId)
            ? ('used' as const)
            : c.expiresAt && c.expiresAt < now
              ? ('expired' as const)
              : ('active' as const),
    }));
  }

  // ---- Admin ----

  async adminList() {
    const [rewards, counts] = await Promise.all([
      this.rewards.find({ order: { sortOrder: 'ASC', createdAt: 'ASC' } }),
      this.claims
        .createQueryBuilder('c')
        .select('c.reward_id', 'rewardId')
        .addSelect('COUNT(*)::int', 'count')
        .addSelect('COALESCE(SUM(c.points), 0)::int', 'points')
        .groupBy('c.reward_id')
        .getRawMany<{ rewardId: string; count: number; points: number }>(),
    ]);
    const byId = new Map(counts.map((c) => [c.rewardId, c]));
    return rewards.map((r) => ({
      ...rewardView(r),
      perUserLimit: r.perUserLimit ?? null,
      cooldownDays: r.cooldownDays ?? null,
      minTierId: r.minTierId ?? null,
      isActive: r.isActive,
      sortOrder: r.sortOrder,
      claimCount: byId.get(r.id)?.count ?? 0,
      claimedPoints: byId.get(r.id)?.points ?? 0,
    }));
  }

  async create(dto: CreateRewardDto) {
    assertRewardShape(dto);
    const saved = await this.rewards.save(this.rewards.create(dto));
    this.auditLog.record({
      action: 'loyalty.reward_create',
      entityType: 'loyalty_reward',
      entityId: saved.id,
      entityLabel: saved.title,
    });
    return saved;
  }

  async update(id: string, dto: UpdateRewardDto) {
    const reward = await this.rewards.findOne({ where: { id } });
    if (!reward) throw new NotFoundException('پاداش پیدا نشد');
    Object.assign(reward, dto);
    assertRewardShape(reward);
    const saved = await this.rewards.save(reward);
    this.auditLog.record({
      action: 'loyalty.reward_update',
      entityType: 'loyalty_reward',
      entityId: saved.id,
      entityLabel: saved.title,
      meta: { fields: Object.keys(dto) },
    });
    return saved;
  }

  /** Deletes a reward nobody took; one that was taken is only switched off, to keep its history. */
  async remove(id: string): Promise<{ deleted: boolean }> {
    const reward = await this.rewards.findOne({ where: { id } });
    if (!reward) throw new NotFoundException('پاداش پیدا نشد');
    const taken = await this.claims.exists({ where: { rewardId: id } });
    if (taken) await this.rewards.update(id, { isActive: false });
    else await this.rewards.delete(id);
    this.auditLog.record({
      action: taken ? 'loyalty.reward_deactivate' : 'loyalty.reward_delete',
      entityType: 'loyalty_reward',
      entityId: id,
      entityLabel: reward.title,
    });
    return { deleted: !taken };
  }

  /** Club-wide donation count and points, for the kindness card. */
  async donationTotals(m?: EntityManager): Promise<{ count: number; points: number }> {
    const repo = m ? m.getRepository(LoyaltyRewardClaim) : this.claims;
    const row = await repo
      .createQueryBuilder('c')
      .select('COUNT(*)::int', 'count')
      .addSelect('COALESCE(SUM(c.points), 0)::int', 'points')
      .where(`c.kind = 'donation'`)
      .getRawOne<{ count: number; points: number }>();
    return { count: row?.count ?? 0, points: row?.points ?? 0 };
  }
}

function rewardView(r: LoyaltyReward) {
  return {
    id: r.id,
    title: r.title,
    description: r.description ?? null,
    icon: r.icon ?? null,
    kind: r.kind,
    value: Number(r.value),
    maxDiscount: r.maxDiscount != null ? Number(r.maxDiscount) : null,
    minPurchase: Number(r.minPurchase ?? 0),
    costPoints: r.costPoints,
    minPriorOrders: r.minPriorOrders,
    validDays: r.validDays,
  };
}

function assertRewardShape(r: Partial<LoyaltyReward>): void {
  if (r.kind === 'percent_coupon' && (Number(r.value) <= 0 || Number(r.value) > 100)) {
    throw new BadRequestException('درصد تخفیف باید بین ۱ تا ۱۰۰ باشد');
  }
  if ((r.kind === 'fixed_coupon' || r.kind === 'shipping_coupon') && !(Number(r.value) > 0)) {
    throw new BadRequestException('مبلغ تخفیف را وارد کنید');
  }
}
