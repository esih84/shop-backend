import type { SettingValue } from '../settings/settings.definitions';

/** The `club.*` settings, typed and clamped to sane values. */
export interface ClubConfig {
  enabled: boolean;
  /** Toman of paid amount per point; 0 = purchases earn nothing. */
  purchaseTomanPerPoint: number;
  welcome: GiftRule;
  profile: GiftRule;
  pet: GiftRule;
  giftsLockedUntilFirstOrder: boolean;
  journey: {
    firstOrderPoints: number;
    midOrders: number;
    midPoints: number;
    topOrders: number;
    topPoints: number;
    ruleVersion: number;
  };
  /** 0 = points never expire. */
  expiryMonths: number;
  checkoutRedeemEnabled: boolean;
  /** Toman per point at checkout. */
  checkoutPointValue: number;
}

export interface GiftRule {
  enabled: boolean;
  points: number;
}

export function readClubConfig(flat: Record<string, SettingValue>): ClubConfig {
  const bool = (key: string, fallback: boolean) =>
    typeof flat[key] === 'boolean' ? (flat[key] as boolean) : fallback;
  // Whole, non-negative numbers only: a typo in the panel must not hand out fractions or
  // negative grants.
  const int = (key: string, fallback: number, min = 0) => {
    const n = Number(flat[key]);
    return Number.isFinite(n) ? Math.max(min, Math.floor(n)) : fallback;
  };

  return {
    enabled: bool('club.enabled', false),
    purchaseTomanPerPoint: int('club.purchaseTomanPerPoint', 10000),
    welcome: { enabled: bool('club.welcomeEnabled', true), points: int('club.welcomePoints', 50) },
    profile: { enabled: bool('club.profileEnabled', true), points: int('club.profilePoints', 30) },
    pet: { enabled: bool('club.petEnabled', true), points: int('club.petPoints', 30) },
    giftsLockedUntilFirstOrder: bool('club.giftsLockedUntilFirstOrder', true),
    journey: {
      firstOrderPoints: int('club.journeyFirstOrderPoints', 50),
      midOrders: int('club.journeyMidOrders', 3, 2),
      midPoints: int('club.journeyMidPoints', 100),
      topOrders: int('club.journeyTopOrders', 5, 2),
      topPoints: int('club.journeyTopPoints', 200),
      ruleVersion: int('club.ruleVersion', 1, 1),
    },
    expiryMonths: int('club.expiryMonths', 12),
    checkoutRedeemEnabled: bool('club.checkoutRedeemEnabled', false),
    checkoutPointValue: int('club.checkoutPointValue', 100),
  };
}

/** Points a paid amount earns. */
export function purchasePoints(amount: number, tomanPerPoint: number): number {
  if (tomanPerPoint <= 0 || !(amount > 0)) return 0;
  return Math.floor(amount / tomanPerPoint);
}
