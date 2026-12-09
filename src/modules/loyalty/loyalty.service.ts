import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, EntityManager, Like, Not, IsNull, Repository } from 'typeorm';
import { LoyaltyTier } from './entities/loyalty-tier.entity';
import { UserLoyalty } from './entities/user-loyalty.entity';
import { PointTransaction, PointTransactionType } from './entities/point-transaction.entity';
import { LoyaltyRewardClaim } from './entities/loyalty-reward-claim.entity';
import { CreateLoyaltyTierDto, ListMembersDto } from './dto/loyalty.dto';
import { paginated } from '../../common/dto/paginated-result';
import { AuditLogService } from '../audit-log/audit-log.service';
import type {
  CheckoutRedemptionQuote,
  LoyaltyPort,
} from '../../common/contracts/loyalty.contract';
import { PointsLedger } from './points-ledger';
import { LoyaltySyncService } from './loyalty-sync.service';
import { LoyaltyRewardsService } from './loyalty-rewards.service';
import { CustomerFactsReader, activeOrders, isProfileComplete } from './customer-facts';
import {
  checkoutKey,
  giftKey,
  journeyStepOf,
  journeySteps,
  type JourneyStepId,
} from './loyalty-sync.planner';
import type { ClubConfig } from './club-config';

const NO_REDEMPTION: CheckoutRedemptionQuote = { points: 0, amount: 0 };
const EXPIRING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DONATIONS_TTL_MS = 10 * 60 * 1000;

export type JourneyStatus = 'earned' | 'done' | 'current' | 'upcoming';

/** The customer club: what the customer sees, the checkout port, and the admin views. */
@Injectable()
export class LoyaltyService implements LoyaltyPort {
  private donationsCache: { at: number; value: { count: number; points: number } } | null = null;

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(LoyaltyTier) private readonly tierRepository: Repository<LoyaltyTier>,
    @InjectRepository(UserLoyalty) private readonly accounts: Repository<UserLoyalty>,
    @InjectRepository(PointTransaction) private readonly ledgerRows: Repository<PointTransaction>,
    @InjectRepository(LoyaltyRewardClaim) private readonly claims: Repository<LoyaltyRewardClaim>,
    private readonly ledger: PointsLedger,
    private readonly sync: LoyaltySyncService,
    private readonly rewards: LoyaltyRewardsService,
    private readonly facts: CustomerFactsReader,
    private readonly auditLog: AuditLogService,
  ) {}

  /** The club config, refusing customer requests while the club is switched off. */
  async assertEnabled(): Promise<ClubConfig> {
    const config = await this.sync.config();
    if (!config.enabled) throw new NotFoundException('باشگاه مشتریان فعال نیست');
    return config;
  }

  // ---- Tiers ----

  async createTier(dto: CreateLoyaltyTierDto): Promise<LoyaltyTier> {
    const saved = await this.tierRepository.save(this.tierRepository.create(dto));
    this.ledger.invalidateTiers();
    return saved;
  }

  async findAllTiers(): Promise<LoyaltyTier[]> {
    return this.tierRepository.find({ order: { minPoints: 'ASC' } });
  }

  async updateTier(id: string, dto: Partial<CreateLoyaltyTierDto>): Promise<LoyaltyTier> {
    const tier = await this.tierRepository.findOne({ where: { id } });
    if (!tier) throw new NotFoundException('سطح باشگاه مشتریان یافت نشد');
    Object.assign(tier, dto);
    const saved = await this.tierRepository.save(tier);
    this.ledger.invalidateTiers();
    this.auditLog.record({
      action: 'loyalty.tier_update',
      entityType: 'loyalty_tier',
      entityId: saved.id,
      entityLabel: saved.name,
      meta: { fields: Object.keys(dto) },
    });
    return saved;
  }

  // ---- Customer ----

  /** The club card and its side panel: balances, tier progress and the next small step. */
  async getSummary(userId: string) {
    const config = await this.assertEnabled();
    await this.sync.syncUser(userId);
    const now = new Date();
    const [account, facts, tiers, heldKeys, expiring, myDonations, donations] = await Promise.all([
      this.accounts.findOne({ where: { userId } }),
      this.facts.read(userId),
      this.ledger.tiers(),
      this.heldKeys(userId),
      this.ledgerRows
        .createQueryBuilder('t')
        .select('COALESCE(SUM(t.remaining), 0)::int', 'points')
        .addSelect('MIN(t.expires_at)', 'firstAt')
        .where('t.user_id = :userId', { userId })
        .andWhere('t.remaining > 0 AND t.locked = false')
        .andWhere('t.expires_at BETWEEN :now AND :until', {
          now,
          until: new Date(now.getTime() + EXPIRING_WINDOW_MS),
        })
        .getRawOne<{ points: number; firstAt: Date | null }>(),
      this.claims.count({ where: { userId, kind: 'donation' } }),
      this.donationTotals(),
    ]);
    if (!account) throw new NotFoundException('حساب باشگاه پیدا نشد');

    const lifetime = account.totalPoints;
    const tier = tiers.find((t) => t.id === account.tierId) ?? tiers[0] ?? null;
    const nextTier = tiers.find((t) => t.minPoints > lifetime) ?? null;
    const name = [facts.firstName, facts.lastName].filter(Boolean).join(' ') || null;

    return {
      memberCode: account.memberCode ?? null,
      name,
      memberSince: account.activatedAt ?? account.joinedAt,
      tier: tier ? { id: tier.id, name: tier.name, slug: tier.slug } : null,
      nextTier: nextTier
        ? {
            id: nextTier.id,
            name: nextTier.name,
            slug: nextTier.slug,
            minPoints: nextTier.minPoints,
            pointsToGo: nextTier.minPoints - lifetime,
          }
        : null,
      availablePoints: account.availablePoints,
      lockedPoints: account.lockedPoints,
      lifetimePoints: lifetime,
      expiringSoon:
        expiring && expiring.points > 0
          ? { points: expiring.points, firstAt: expiring.firstAt }
          : null,
      nextStep: this.nextStep(config, facts, heldKeys),
      kindness: { myDonations, totalDonations: donations.count, totalPoints: donations.points },
    };
  }

  /** The five-step journey with what each step pays and where the customer stands. */
  async getJourney(userId: string) {
    const config = await this.assertEnabled();
    await this.sync.syncUser(userId);
    const [account, facts, held] = await Promise.all([
      this.accounts.findOne({ where: { userId } }),
      this.facts.read(userId),
      this.ledgerRows.find({
        where: { userId, reversedAt: IsNull(), idempotencyKey: Not(IsNull()) },
        select: { idempotencyKey: true, points: true, createdAt: true },
      }),
    ]);
    const grantOf = (predicate: (key: string) => boolean) =>
      held.find((t) => t.points > 0 && predicate(t.idempotencyKey!)) ?? null;
    const active = activeOrders(facts);
    const steps: {
      key: 'join' | 'pet' | JourneyStepId;
      status: JourneyStatus;
      points: number;
      date: Date | null;
      orders?: { have: number; need: number };
    }[] = [];

    const welcome = grantOf((k) => k === giftKey('welcome'));
    steps.push({
      key: 'join',
      status: welcome ? 'earned' : 'done',
      points: welcome?.points ?? 0,
      date: account?.activatedAt ?? null,
    });

    const pet = grantOf((k) => k === giftKey('pet'));
    steps.push({
      key: 'pet',
      status: pet ? 'earned' : facts.firstPetAt ? 'done' : 'upcoming',
      points: pet?.points ?? (config.pet.enabled ? config.pet.points : 0),
      date: facts.firstPetAt,
    });

    for (const step of journeySteps(config)) {
      const grant = grantOf((k) => journeyStepOf(k) === step.id);
      const reached = active[step.orders - 1];
      steps.push({
        key: step.id,
        status: grant ? 'earned' : reached ? 'done' : 'upcoming',
        points: grant?.points ?? step.points,
        date: reached?.paidAt ?? null,
        orders: { have: Math.min(active.length, step.orders), need: step.orders },
      });
    }

    const current = steps.find((s) => s.status === 'upcoming');
    if (current) current.status = 'current';
    return { steps, paidOrders: active.length };
  }

  /** The points history, newest first. */
  async getTransactionHistory(userId: string, page = 1, limit = 20) {
    await this.assertEnabled();
    await this.sync.syncUser(userId);
    return this.ledgerPage(userId, page, limit);
  }

  private async ledgerPage(userId: string, page: number, limit: number) {
    const take = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const p = Math.max(Number(page) || 1, 1);
    const [rows, total] = await this.ledgerRows.findAndCount({
      where: { userId, points: Not(0) },
      order: { createdAt: 'DESC' },
      skip: (p - 1) * take,
      take,
    });
    return paginated(
      rows.map((t) => ({
        id: t.id,
        title: t.reason,
        points: t.points,
        type: t.type,
        locked: t.locked,
        reversed: t.reversedAt != null,
        expiresAt: t.points > 0 ? (t.expiresAt ?? null) : null,
        createdAt: t.createdAt,
      })),
      total,
      p,
      take,
    );
  }

  /** "قدم کوچیک بعدی": the nearest thing that pays points. */
  private nextStep(config: ClubConfig, facts: Awaited<ReturnType<CustomerFactsReader['read']>>, held: Set<string>) {
    if (
      config.profile.enabled &&
      config.profile.points > 0 &&
      !held.has(giftKey('profile')) &&
      !isProfileComplete(facts)
    ) {
      return { key: 'profile' as const, points: config.profile.points, ordersToGo: null };
    }
    if (config.pet.enabled && config.pet.points > 0 && !held.has(giftKey('pet')) && !facts.firstPetAt) {
      return { key: 'pet' as const, points: config.pet.points, ordersToGo: null };
    }
    const count = activeOrders(facts).length;
    const next = journeySteps(config).find((s) => s.points > 0 && s.orders > count);
    if (next) return { key: next.id, points: next.points, ordersToGo: next.orders - count };
    return null;
  }

  private async heldKeys(userId: string): Promise<Set<string>> {
    const rows = await this.ledgerRows.find({
      where: [
        { userId, reversedAt: IsNull(), idempotencyKey: Like('gift:%') },
        { userId, reversedAt: IsNull(), idempotencyKey: Like('journey:%') },
      ],
      select: { idempotencyKey: true },
    });
    return new Set(rows.map((r) => r.idempotencyKey!));
  }

  private async donationTotals() {
    if (this.donationsCache && Date.now() - this.donationsCache.at < DONATIONS_TTL_MS) {
      return this.donationsCache.value;
    }
    const value = await this.rewards.donationTotals();
    this.donationsCache = { at: Date.now(), value };
    return value;
  }

  // ---- Checkout port ----

  async quoteCheckoutRedemption(
    manager: EntityManager,
    userId: string,
    requestedPoints: number,
  ): Promise<CheckoutRedemptionQuote> {
    const points = Math.floor(Number(requestedPoints) || 0);
    if (points <= 0) return NO_REDEMPTION;
    const config = await this.sync.config();
    if (!config.enabled || !config.checkoutRedeemEnabled || config.checkoutPointValue <= 0) {
      return NO_REDEMPTION;
    }
    const account = await manager.findOne(UserLoyalty, { where: { userId } });
    if (!account || account.availablePoints < points) return NO_REDEMPTION;
    return { points, amount: points * config.checkoutPointValue };
  }

  async spendForOrder(
    manager: EntityManager,
    input: { userId: string; orderId: string; orderNumber?: string | null; points: number },
  ): Promise<void> {
    if (!(input.points > 0)) return;
    const account = await this.ledger.lockAccount(manager, input.userId);
    const key = checkoutKey(input.orderId);
    const done = await manager.exists(PointTransaction, {
      where: { userId: input.userId, idempotencyKey: key },
    });
    if (done) return;
    await this.ledger.spend(manager, account, {
      points: input.points,
      type: PointTransactionType.REDEEM,
      reason: `استفاده از امتیاز در سفارش ${input.orderNumber ?? ''}`.trim(),
      key,
      orderId: input.orderId,
      referenceType: 'order',
      referenceId: input.orderId,
      allowNegative: true,
    });
    await this.ledger.finalize(manager, account);
  }

  // ---- Admin ----

  async adminStats() {
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [members, movement, donations, config] = await Promise.all([
      this.accounts
        .createQueryBuilder('a')
        .select('COUNT(*) FILTER (WHERE a.activated_at IS NOT NULL)::int', 'members')
        .addSelect('COALESCE(SUM(GREATEST(a.available_points, 0)), 0)::int', 'outstanding')
        .addSelect('COALESCE(SUM(a.locked_points), 0)::int', 'locked')
        .addSelect('COUNT(*) FILTER (WHERE a.available_points < 0)::int', 'inDebt')
        .addSelect('COALESCE(SUM(LEAST(a.available_points, 0)), 0)::int', 'debt')
        .getRawOne<Record<string, number>>(),
      this.ledgerRows
        .createQueryBuilder('t')
        .select('t.type', 'type')
        .addSelect('COALESCE(SUM(t.points), 0)::int', 'points')
        .where('t.created_at >= :since', { since })
        .groupBy('t.type')
        .getRawMany<{ type: PointTransactionType; points: number }>(),
      this.rewards.donationTotals(),
      this.sync.config(),
    ]);
    const byType = Object.fromEntries(movement.map((r) => [r.type, r.points]));
    return {
      enabled: config.enabled,
      members: members?.members ?? 0,
      outstandingPoints: members?.outstanding ?? 0,
      lockedPoints: members?.locked ?? 0,
      membersInDebt: members?.inDebt ?? 0,
      debtPoints: members?.debt ?? 0,
      /** Rough toman value of the outstanding points (at the checkout point value). */
      pointValue: config.checkoutPointValue,
      last30Days: {
        earned: (byType.earn ?? 0) + (byType.bonus ?? 0),
        adjusted: byType.adjust ?? 0,
        redeemed: -(byType.redeem ?? 0),
        expired: -(byType.expire ?? 0),
        reversed: -(byType.reversal ?? 0),
        refunded: byType.refund ?? 0,
      },
      donations,
    };
  }

  async adminListMembers(dto: ListMembersDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const qb = this.accounts
      .createQueryBuilder('a')
      .innerJoin('a.user', 'u')
      .leftJoin('a.tier', 't')
      .select([
        'a.id',
        'a.userId',
        'a.memberCode',
        'a.availablePoints',
        'a.lockedPoints',
        'a.totalPoints',
        'a.lifetimeOrders',
        'a.totalSpent',
        'a.activatedAt',
        'u.id',
        'u.phone',
        'u.firstName',
        'u.lastName',
        't.id',
        't.name',
        't.slug',
      ])
      .where('a.activated_at IS NOT NULL');
    const term = dto.search?.trim();
    if (term) {
      qb.andWhere(
        new Brackets((w) =>
          w
            .where('u.phone ILIKE :term', { term: `%${term}%` })
            .orWhere('u.first_name ILIKE :term')
            .orWhere('u.last_name ILIKE :term')
            .orWhere('a.member_code ILIKE :term'),
        ),
      );
    }
    if (dto.sort === 'points') qb.orderBy('a.available_points', 'DESC');
    else if (dto.sort === 'lifetime') qb.orderBy('a.total_points', 'DESC');
    else qb.orderBy('a.activated_at', 'DESC');
    qb.skip((page - 1) * limit).take(limit);

    const [rows, total] = await qb.getManyAndCount();
    return paginated(
      rows.map((a) => ({
        userId: a.userId,
        memberCode: a.memberCode ?? null,
        phone: a.user?.phone ?? null,
        name: [a.user?.firstName, a.user?.lastName].filter(Boolean).join(' ') || null,
        tier: a.tier ? { id: a.tier.id, name: a.tier.name, slug: a.tier.slug } : null,
        availablePoints: a.availablePoints,
        lockedPoints: a.lockedPoints,
        lifetimePoints: a.totalPoints,
        orders: a.lifetimeOrders,
        totalSpent: Number(a.totalSpent),
        activatedAt: a.activatedAt,
      })),
      total,
      page,
      limit,
    );
  }

  /**
   * One member: account, facts the rules use, and their rewards. Syncs first. Null for a
   * customer who never used the club: looking them up in the panel must not enrol them (and so
   * hand them the welcome gift).
   */
  async adminMember(userId: string) {
    if (!(await this.isMember(userId))) return null;
    await this.sync.syncUser(userId, { force: true });
    const account = await this.accounts.findOne({
      where: { userId },
      relations: { user: true, tier: true },
    });
    if (!account) return null;
    const [facts, claims] = await Promise.all([
      this.facts.read(userId),
      this.rewards.listClaims(userId),
    ]);
    return {
      userId,
      memberCode: account.memberCode ?? null,
      phone: account.user?.phone ?? null,
      name: [account.user?.firstName, account.user?.lastName].filter(Boolean).join(' ') || null,
      tier: account.tier ? { id: account.tier.id, name: account.tier.name } : null,
      availablePoints: account.availablePoints,
      lockedPoints: account.lockedPoints,
      lifetimePoints: account.totalPoints,
      creditedOrders: account.lifetimeOrders,
      paidOrders: activeOrders(facts).length,
      totalSpent: Number(account.totalSpent),
      activatedAt: account.activatedAt ?? null,
      giftsUnlockedAt: account.giftsUnlockedAt ?? null,
      profileComplete: isProfileComplete(facts),
      hasPet: facts.firstPetAt != null,
      claims,
    };
  }

  async adminMemberTransactions(userId: string, page = 1, limit = 30) {
    return this.ledgerPage(userId, page, limit);
  }

  /** A manual correction, recorded in the ledger and the activity log. */
  async adminAdjust(userId: string, points: number, reason: string) {
    if (!(await this.isMember(userId))) {
      throw new BadRequestException('این مشتری هنوز عضو باشگاه نشده است');
    }
    const config = await this.sync.config();
    await this.dataSource.transaction(async (m) => {
      const account = await this.ledger.lockAccount(m, userId);
      const text = `اصلاح دستی: ${reason.trim()}`;
      if (points > 0) {
        await this.ledger.grant(m, account, {
          points,
          type: PointTransactionType.ADJUST,
          reason: text,
          referenceType: 'admin',
          expiryMonths: config.expiryMonths,
        });
      } else {
        await this.ledger.spend(m, account, {
          points: -points,
          type: PointTransactionType.ADJUST,
          reason: text,
          referenceType: 'admin',
          allowNegative: true,
        });
      }
      await this.ledger.finalize(m, account);
    });
    this.auditLog.record({
      action: 'loyalty.adjust',
      entityType: 'user',
      entityId: userId,
      meta: { points, reason },
    });
    return this.adminMember(userId);
  }

  private async isMember(userId: string): Promise<boolean> {
    return this.accounts.exists({ where: { userId, activatedAt: Not(IsNull()) } });
  }
}
