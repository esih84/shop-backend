import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { UserLoyalty } from './entities/user-loyalty.entity';
import { PointTransaction, PointTransactionType } from './entities/point-transaction.entity';
import { LoyaltyTier } from './entities/loyalty-tier.entity';
import { addMonths, lotRemainingAfterGrant, planConsumption } from './points-math';

export interface GrantInput {
  points: number;
  type: PointTransactionType;
  reason: string;
  key?: string | null;
  orderId?: string | null;
  referenceType?: string;
  referenceId?: string | null;
  locked?: boolean;
  /** 0 = never expires. */
  expiryMonths: number;
}

export interface SpendInput {
  points: number;
  type: PointTransactionType;
  reason: string;
  key?: string | null;
  orderId?: string | null;
  referenceType?: string;
  referenceId?: string | null;
  /** Take the points even past zero (a debt), instead of refusing. */
  allowNegative?: boolean;
}

/** Grant types that count towards the lifetime total (the tier). */
const EARNED_TYPES = new Set([
  PointTransactionType.EARN,
  PointTransactionType.BONUS,
  PointTransactionType.ADJUST,
]);

const TIERS_TTL_MS = 5 * 60 * 1000;

/**
 * Every write to a customer's points goes through here, inside a transaction that holds the
 * customer's `user_loyalty` row locked (`lockAccount`). Each method updates the row's running
 * totals in memory; `finalize` saves them once, with the tier.
 */
@Injectable()
export class PointsLedger {
  private tiersCache: { at: number; tiers: LoyaltyTier[] } | null = null;

  constructor(
    @InjectRepository(LoyaltyTier) private readonly tierRepo: Repository<LoyaltyTier>,
  ) {}

  /** The customer's account, created when missing, locked until the transaction ends. */
  async lockAccount(m: EntityManager, userId: string): Promise<UserLoyalty> {
    await m.query(
      `INSERT INTO user_loyalty (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [userId],
    );
    const account = await m.findOne(UserLoyalty, {
      where: { userId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!account) throw new Error(`user_loyalty row missing for ${userId}`);
    return account;
  }

  async grant(
    m: EntityManager,
    acc: UserLoyalty,
    input: GrantInput,
    now = new Date(),
  ): Promise<PointTransaction> {
    const locked = Boolean(input.locked);
    let remaining: number;
    if (locked) {
      remaining = input.points;
      acc.lockedPoints += input.points;
    } else {
      remaining = lotRemainingAfterGrant(acc.availablePoints, input.points);
      acc.availablePoints += input.points;
    }
    if (EARNED_TYPES.has(input.type)) acc.totalPoints += input.points;

    return m.save(
      m.create(PointTransaction, {
        userId: acc.userId,
        points: input.points,
        type: input.type,
        reason: input.reason,
        idempotencyKey: input.key ?? null,
        orderId: input.orderId ?? undefined,
        referenceType: input.referenceType,
        referenceId: input.referenceId ?? undefined,
        remaining,
        locked,
        expiresAt: input.expiryMonths > 0 ? addMonths(now, input.expiryMonths) : null,
        balanceAfter: acc.availablePoints,
      }),
    );
  }

  async spend(m: EntityManager, acc: UserLoyalty, input: SpendInput): Promise<PointTransaction> {
    if (!input.allowNegative && acc.availablePoints < input.points) {
      throw new BadRequestException('امتیاز قابل استفاده‌ی شما کافی نیست');
    }
    await this.consume(m, acc.userId, input.points);
    acc.availablePoints -= input.points;
    return m.save(
      m.create(PointTransaction, {
        userId: acc.userId,
        points: -input.points,
        type: input.type,
        reason: input.reason,
        idempotencyKey: input.key ?? null,
        orderId: input.orderId ?? undefined,
        referenceType: input.referenceType,
        referenceId: input.referenceId ?? undefined,
        balanceAfter: acc.availablePoints,
      }),
    );
  }

  /**
   * Takes a grant back. What is left of it goes first; whatever of it was already spent comes
   * out of the other lots, and past them out of the balance (a debt). What already expired is
   * not taken a second time.
   */
  async reverse(
    m: EntityManager,
    acc: UserLoyalty,
    grant: PointTransaction,
    reason: string,
    now = new Date(),
  ): Promise<void> {
    const amount = grant.points - grant.expiredPoints;
    const own = grant.remaining;
    grant.remaining = 0;
    grant.reversedAt = now;
    await m.save(grant);

    if (grant.locked) {
      acc.lockedPoints -= own;
    } else {
      if (amount > own) await this.consume(m, acc.userId, amount - own);
      acc.availablePoints -= amount;
    }
    if (EARNED_TYPES.has(grant.type)) acc.totalPoints -= grant.points;

    if (amount > 0) {
      await m.save(
        m.create(PointTransaction, {
          userId: acc.userId,
          points: -amount,
          type: PointTransactionType.REVERSAL,
          reason,
          orderId: grant.orderId,
          referenceType: 'reversal',
          referenceId: grant.id,
          balanceAfter: acc.availablePoints,
        }),
      );
    }
  }

  /** Makes the customer's locked gift points spendable; they are never locked again. */
  async unlock(m: EntityManager, acc: UserLoyalty, now = new Date()): Promise<void> {
    const lots = await m.find(PointTransaction, {
      where: { userId: acc.userId, locked: true },
      order: { createdAt: 'ASC' },
    });
    for (const lot of lots) {
      const r = lot.remaining;
      lot.remaining = lotRemainingAfterGrant(acc.availablePoints, r);
      lot.locked = false;
      acc.availablePoints += r;
      acc.lockedPoints -= r;
      await m.save(lot);
    }
    acc.giftsUnlockedAt = now;
  }

  /** Expires what is left of one lot. */
  async expire(m: EntityManager, acc: UserLoyalty, lot: PointTransaction): Promise<void> {
    const amount = lot.remaining;
    if (amount <= 0) return;
    if (lot.locked) acc.lockedPoints -= amount;
    else acc.availablePoints -= amount;
    lot.remaining = 0;
    lot.expiredPoints += amount;
    await m.save(lot);
    await m.save(
      m.create(PointTransaction, {
        userId: acc.userId,
        points: -amount,
        type: PointTransactionType.EXPIRE,
        reason: 'انقضای امتیاز',
        referenceType: 'expiry',
        referenceId: lot.id,
        balanceAfter: acc.availablePoints,
      }),
    );
  }

  /** Saves the running totals and the tier they reach. */
  async finalize(m: EntityManager, acc: UserLoyalty): Promise<UserLoyalty> {
    const tiers = await this.tiers();
    const tier = [...tiers]
      .sort((a, b) => b.minPoints - a.minPoints)
      .find(
        (t) =>
          acc.totalPoints >= t.minPoints && Number(acc.totalSpent) >= Number(t.minSpent ?? 0),
      );
    acc.tierId = tier?.id;
    await m.update(UserLoyalty, acc.id, {
      tierId: acc.tierId ?? null,
      totalPoints: acc.totalPoints,
      availablePoints: acc.availablePoints,
      lockedPoints: acc.lockedPoints,
      totalSpent: acc.totalSpent,
      lifetimeOrders: acc.lifetimeOrders,
      activatedAt: acc.activatedAt ?? null,
      giftsUnlockedAt: acc.giftsUnlockedAt ?? null,
    });
    return acc;
  }

  /** Tiers, lowest first; cached briefly since they change only from the panel. */
  async tiers(): Promise<LoyaltyTier[]> {
    if (this.tiersCache && Date.now() - this.tiersCache.at < TIERS_TTL_MS) {
      return this.tiersCache.tiers;
    }
    const tiers = await this.tierRepo.find({ order: { minPoints: 'ASC' } });
    this.tiersCache = { at: Date.now(), tiers };
    return tiers;
  }

  invalidateTiers(): void {
    this.tiersCache = null;
  }

  /** Spends `amount` from the customer's unlocked lots, the soonest to expire first. */
  private async consume(m: EntityManager, userId: string, amount: number): Promise<void> {
    if (amount <= 0) return;
    const lots = await m
      .createQueryBuilder(PointTransaction, 't')
      .select(['t.id', 't.remaining'])
      .where('t.user_id = :userId', { userId })
      .andWhere('t.remaining > 0')
      .andWhere('t.locked = false')
      .orderBy('t.expires_at', 'ASC', 'NULLS LAST')
      .addOrderBy('t.created_at', 'ASC')
      .getMany();
    for (const { id, take } of planConsumption(lots, amount)) {
      await m.decrement(PointTransaction, { id }, 'remaining', take);
    }
  }
}
