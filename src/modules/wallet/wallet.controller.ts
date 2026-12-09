import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity';
import { WalletService } from './wallet.service';
import { WalletReasonsService } from './wallet-reasons.service';
import { WalletWithdrawalsService } from './wallet-withdrawals.service';
import {
  UpdateWalletReasonDto,
  WalletAdjustDto,
  WalletListQueryDto,
  WalletReasonDto,
  WalletReasonStatsQueryDto,
  WithdrawalListQueryDto,
  WithdrawalPayDto,
  WithdrawalRejectDto,
  WithdrawalRequestDto,
} from './dto/wallet.dto';

@ApiTags('wallet')
@ApiBearerAuth('access-token')
@Controller('wallet')
export class WalletController {
  constructor(
    private readonly wallet: WalletService,
    private readonly reasons: WalletReasonsService,
    private readonly withdrawals: WalletWithdrawalsService,
  ) {}

  @Get('me')
  @ApiOperation({ summary: 'The customer’s balance and history (enabled=false while the wallet is off)' })
  getMine(@CurrentUser() user: User, @Query() query: WalletListQueryDto) {
    return this.wallet.getMine(user.id, query.page, query.limit);
  }

  @Get('me/withdrawals')
  @ApiOperation({ summary: 'The customer’s latest withdrawal requests' })
  myWithdrawals(@CurrentUser() user: User) {
    return this.withdrawals.mine(user.id);
  }

  @Post('me/withdrawals')
  @ApiOperation({ summary: 'Request a transfer of wallet money to an IBAN; the amount is held' })
  requestWithdrawal(@CurrentUser() user: User, @Body() dto: WithdrawalRequestDto) {
    return this.withdrawals.request(user.id, dto);
  }

  @Post('me/withdrawals/:id/cancel')
  @ApiOperation({ summary: 'Withdraw a pending request; its amount is spendable again' })
  cancelWithdrawal(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.withdrawals.cancel(user.id, id);
  }

  @Get('admin')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Wallets with a balance, and the total the shop owes (admin)' })
  list(@Query() query: WalletListQueryDto) {
    return this.wallet.listForAdmin(query);
  }

  // ---- transaction types (reasons); declared before `admin/:userId` so they are not taken for an id

  @Get('admin/reasons')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Transaction types for manual movements, with how often each was used (admin)' })
  listReasons() {
    return this.reasons.findAll();
  }

  @Get('admin/reasons/stats')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Manual movements per type in the last N days (admin)' })
  reasonStats(@Query() query: WalletReasonStatsQueryDto) {
    return this.reasons.stats(query.days ?? 30);
  }

  @Post('admin/reasons')
  @Roles(Role.ADMIN)
  createReason(@Body() dto: WalletReasonDto) {
    return this.reasons.create(dto);
  }

  @Put('admin/reasons/:id')
  @Roles(Role.ADMIN)
  updateReason(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWalletReasonDto) {
    return this.reasons.update(id, dto);
  }

  @Delete('admin/reasons/:id')
  @Roles(Role.ADMIN)
  removeReason(@Param('id', ParseUUIDPipe) id: string) {
    return this.reasons.remove(id);
  }

  // ---- withdrawal queue; also before `admin/:userId`

  @Get('admin/withdrawals')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Withdrawal requests, by status (admin)' })
  listWithdrawals(@Query() query: WithdrawalListQueryDto) {
    return this.withdrawals.listForAdmin(query);
  }

  @Post('admin/withdrawals/:id/pay')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Mark a request paid with the bank tracking code (admin)' })
  payWithdrawal(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() admin: User,
    @Body() dto: WithdrawalPayDto,
  ) {
    return this.withdrawals.markPaid(id, admin?.id, dto.trackingCode);
  }

  @Post('admin/withdrawals/:id/reject')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Reject a request; the hold is given back (admin)' })
  rejectWithdrawal(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() admin: User,
    @Body() dto: WithdrawalRejectDto,
  ) {
    return this.withdrawals.reject(id, admin?.id, dto.reason);
  }

  @Get('admin/:userId')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'One customer’s wallet and full history (admin)' })
  detail(@Param('userId', ParseUUIDPipe) userId: string, @Query() query: WalletListQueryDto) {
    return this.wallet.getAdminDetail(userId, query.page, query.limit);
  }

  @Post('admin/:userId/adjust')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Manual credit or debit (admin)' })
  adjust(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() admin: User,
    @Body() dto: WalletAdjustDto,
  ) {
    return this.wallet.adjust(userId, admin?.id, dto);
  }
}
