import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { LoyaltyService } from './loyalty.service';
import { LoyaltyRewardsService } from './loyalty-rewards.service';
import {
  AdjustPointsDto,
  CreateRewardDto,
  ListMembersDto,
  UpdateRewardDto,
} from './dto/loyalty.dto';

/** The panel's side of the club. Works while the club is off, so it can be set up first. */
@ApiTags('loyalty')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('loyalty/admin')
export class LoyaltyAdminController {
  constructor(
    private readonly loyaltyService: LoyaltyService,
    private readonly rewardsService: LoyaltyRewardsService,
  ) {}

  @Get('stats')
  @ApiOperation({ summary: 'Members, outstanding points and the last 30 days of movement' })
  stats() {
    return this.loyaltyService.adminStats();
  }

  @Get('members')
  members(@Query() dto: ListMembersDto) {
    return this.loyaltyService.adminListMembers(dto);
  }

  @Get('members/:userId')
  member(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.loyaltyService.adminMember(userId);
  }

  @Get('members/:userId/transactions')
  memberTransactions(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query('page') page = 1,
    @Query('limit') limit = 30,
  ) {
    return this.loyaltyService.adminMemberTransactions(userId, Number(page), Number(limit));
  }

  @Post('members/:userId/adjust')
  adjust(@Param('userId', ParseUUIDPipe) userId: string, @Body() dto: AdjustPointsDto) {
    return this.loyaltyService.adminAdjust(userId, dto.points, dto.reason);
  }

  @Post('members/:userId/sync')
  @ApiOperation({ summary: 'Recompute a member against their orders, pets and profile' })
  sync(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.loyaltyService.adminMember(userId);
  }

  @Get('rewards')
  rewards() {
    return this.rewardsService.adminList();
  }

  @Post('rewards')
  createReward(@Body() dto: CreateRewardDto) {
    return this.rewardsService.create(dto);
  }

  @Put('rewards/:id')
  updateReward(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRewardDto) {
    return this.rewardsService.update(id, dto);
  }

  @Delete('rewards/:id')
  removeReward(@Param('id', ParseUUIDPipe) id: string) {
    return this.rewardsService.remove(id);
  }
}
