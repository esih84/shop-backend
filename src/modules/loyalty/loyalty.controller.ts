import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import { LoyaltyService } from './loyalty.service';
import { LoyaltyRewardsService } from './loyalty-rewards.service';
import { CreateLoyaltyTierDto } from './dto/loyalty.dto';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity';

/** The customer's side of the club. Every route below `me` and `rewards` answers 404 while it is off. */
@ApiTags('loyalty')
@Controller('loyalty')
export class LoyaltyController {
  constructor(
    private readonly loyaltyService: LoyaltyService,
    private readonly rewardsService: LoyaltyRewardsService,
  ) {}

  @Get('tiers')
  @Public()
  findTiers() {
    return this.loyaltyService.findAllTiers();
  }

  @Post('tiers')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  createTier(@Body() dto: CreateLoyaltyTierDto) {
    return this.loyaltyService.createTier(dto);
  }

  @Put('tiers/:id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  updateTier(@Param('id', ParseUUIDPipe) id: string, @Body() dto: Partial<CreateLoyaltyTierDto>) {
    return this.loyaltyService.updateTier(id, dto);
  }

  @Get('me')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Club card: balances, tier, next step (same as me/summary)' })
  getMyLoyalty(@CurrentUser() user: User) {
    return this.loyaltyService.getSummary(user.id);
  }

  @Get('me/summary')
  @ApiBearerAuth('access-token')
  getSummary(@CurrentUser() user: User) {
    return this.loyaltyService.getSummary(user.id);
  }

  @Get('me/transactions')
  @ApiBearerAuth('access-token')
  getTransactions(
    @CurrentUser() user: User,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    return this.loyaltyService.getTransactionHistory(user.id, Number(page), Number(limit));
  }

  @Get('me/journey')
  @ApiBearerAuth('access-token')
  getJourney(@CurrentUser() user: User) {
    return this.loyaltyService.getJourney(user.id);
  }

  @Get('me/claims')
  @ApiBearerAuth('access-token')
  async getClaims(@CurrentUser() user: User) {
    await this.loyaltyService.assertEnabled();
    return this.rewardsService.listClaims(user.id);
  }

  @Get('rewards')
  @ApiBearerAuth('access-token')
  async getRewards(@CurrentUser() user: User) {
    await this.loyaltyService.assertEnabled();
    return this.rewardsService.listForUser(user.id);
  }

  @Post('rewards/:id/claim')
  @ApiBearerAuth('access-token')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Same key = same claim; a retried request never spends twice',
  })
  async claimReward(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key?: string,
  ) {
    await this.loyaltyService.assertEnabled();
    const requestKey = key?.trim() || randomUUID();
    if (requestKey.length > 100) throw new BadRequestException('Idempotency-Key is too long');
    return this.rewardsService.claim(user.id, id, requestKey);
  }
}
