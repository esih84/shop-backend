import { evaluateReward } from './loyalty-rewards.service';
import type { LoyaltyReward } from './entities/loyalty-reward.entity';
import type { LoyaltyRewardClaim } from './entities/loyalty-reward-claim.entity';
import type { LoyaltyTier } from './entities/loyalty-tier.entity';
import type { UserLoyalty } from './entities/user-loyalty.entity';

const NOW = new Date('2026-11-06T12:00:00Z');
const tiers = [
  { id: 't0', name: 'همراه', minPoints: 0 },
  { id: 't1', name: 'همراه ویژه', minPoints: 3000 },
] as LoyaltyTier[];

const reward = (over: Partial<LoyaltyReward> = {}) =>
  ({
    id: 'r1',
    costPoints: 300,
    minPriorOrders: 3,
    minTierId: null,
    perUserLimit: null,
    cooldownDays: null,
    ...over,
  }) as LoyaltyReward;

const account = (availablePoints: number, tierId = 't0') =>
  ({ availablePoints, tierId }) as UserLoyalty;

const claim = (daysAgo: number) =>
  ({ createdAt: new Date(NOW.getTime() - daysAgo * 86_400_000) }) as LoyaltyRewardClaim;

const ctx = (over: Partial<Parameters<typeof evaluateReward>[1]> = {}) => ({
  account: account(500),
  activeOrderCount: 3,
  tiers,
  claims: [] as LoyaltyRewardClaim[],
  now: NOW,
  ...over,
});

describe('evaluateReward', () => {
  it('is available with enough points and orders', () => {
    expect(evaluateReward(reward(), ctx()).status).toBe('available');
  });

  it('asks for more orders before more points', () => {
    const r = evaluateReward(reward(), ctx({ activeOrderCount: 1, account: account(10) }));
    expect(r).toMatchObject({ status: 'needs_orders', orders: { have: 1, need: 3 }, missingPoints: 290 });
  });

  it('reports the missing points', () => {
    expect(evaluateReward(reward(), ctx({ account: account(120) }))).toMatchObject({
      status: 'needs_points',
      missingPoints: 180,
    });
  });

  it('treats a negative balance as missing points', () => {
    expect(evaluateReward(reward(), ctx({ account: account(-50) })).missingPoints).toBe(350);
  });

  it('enforces the per-customer limit', () => {
    const r = reward({ perUserLimit: 1 });
    expect(evaluateReward(r, ctx({ claims: [claim(100)] })).status).toBe('limit_reached');
  });

  it('enforces the cooldown and says when it ends', () => {
    const r = evaluateReward(reward({ cooldownDays: 30 }), ctx({ claims: [claim(10)] }));
    expect(r.status).toBe('cooldown');
    expect(r.availableAt?.toISOString()).toBe('2026-11-26T12:00:00.000Z');
    expect(evaluateReward(reward({ cooldownDays: 30 }), ctx({ claims: [claim(31)] })).status).toBe(
      'available',
    );
  });

  it('enforces the minimum tier', () => {
    const r = reward({ minTierId: 't1' });
    expect(evaluateReward(r, ctx()).status).toBe('needs_tier');
    expect(evaluateReward(r, ctx({ account: account(500, 't1') })).status).toBe('available');
  });
});
