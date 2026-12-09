import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LOYALTY_PORT } from '../../common/contracts/loyalty.contract';
import { SettingsModule } from '../settings/settings.module';
import { CouponsModule } from '../coupons/coupons.module';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyAdminController } from './loyalty-admin.controller';
import { LoyaltyService } from './loyalty.service';
import { LoyaltyRewardsService } from './loyalty-rewards.service';
import { LoyaltySyncService } from './loyalty-sync.service';
import { LoyaltyExpiryService } from './loyalty-expiry.service';
import { ProgramPeriodsService } from './program-periods.service';
import { PointsLedger } from './points-ledger';
import { CustomerFactsReader } from './customer-facts';
import { LoyaltyTier } from './entities/loyalty-tier.entity';
import { UserLoyalty } from './entities/user-loyalty.entity';
import { PointTransaction } from './entities/point-transaction.entity';
import { LoyaltyProgramPeriod } from './entities/loyalty-program-period.entity';
import { LoyaltyReward } from './entities/loyalty-reward.entity';
import { LoyaltyRewardClaim } from './entities/loyalty-reward-claim.entity';

/**
 * The customer club. Other modules reach it only through `LOYALTY_PORT` and the domain events
 * (see `common/contracts/loyalty.contract.ts`); the one place it reads tables it does not own
 * is `CustomerFactsReader`. Its outside needs are the settings (the `club.*` registry group)
 * and issuing personal coupon codes.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      LoyaltyTier,
      UserLoyalty,
      PointTransaction,
      LoyaltyProgramPeriod,
      LoyaltyReward,
      LoyaltyRewardClaim,
    ]),
    SettingsModule,
    CouponsModule,
  ],
  controllers: [LoyaltyController, LoyaltyAdminController],
  providers: [
    LoyaltyService,
    LoyaltyRewardsService,
    LoyaltySyncService,
    LoyaltyExpiryService,
    ProgramPeriodsService,
    PointsLedger,
    CustomerFactsReader,
    { provide: LOYALTY_PORT, useExisting: LoyaltyService },
  ],
  exports: [LOYALTY_PORT],
})
export class LoyaltyModule {}
