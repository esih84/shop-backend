import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  Headers,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ShipDto } from '../inventory/inventory.dto';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { User } from '../users/entities/user.entity';
import { UpdateOrderNoteDto, UpdateOrderStatusDto } from './dto/order.dto';
import { ListAdminOrdersDto } from './dto/list-admin-orders.dto';
import { EditOrderItemsDto, PreviewOrderEditDto } from './dto/order-edit.dto';
import { SkipAudit } from '../audit-log/decorators/skip-audit.decorator';
import {
  CreateManualOrderDto,
  MarkOrderPaidDto,
} from './dto/manual-order.dto';

@ApiTags('orders')
@ApiBearerAuth('access-token')
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  // Order placement no longer has a standalone endpoint; building an order from the cart happens only
  // via the checkout payment flow (POST /payments) so order and payment are a single unit.

  @Get()
  @ApiOperation({ summary: 'Get user orders' })
  findAll(
    @CurrentUser() user: User,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    return this.ordersService.findUserOrders(user.id, page, limit);
  }

  // Declared before `:id` so "pending-payment" is not read as an order id.
  @Get('pending-payment')
  @ApiOperation({ summary: 'Get the newest unpaid order of the current user' })
  findPendingPayment(@CurrentUser() user: User) {
    return this.ordersService.findPendingPayment(user.id);
  }

  @Post('admin/manual')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'ثبت دستی سفارش برای یک مشتری (admin)',
    description:
      'سفارش را برای مشتری موجود یا شماره‌ی موبایل جدید ثبت می‌کند و — جز در حالت پرداخت نقدی — لینک پرداخت می‌سازد.',
  })
  createManual(@CurrentUser() admin: User, @Body() dto: CreateManualOrderDto) {
    return this.ordersService.createManualOrder(admin, dto);
  }

  @Post('admin/:id/payment-link')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'ساخت/تمدید لینک پرداخت سفارش (admin)' })
  issuePaymentLink(@Param('id') id: string) {
    return this.ordersService.issuePaymentLink(id);
  }

  @Post('admin/:id/payment-link/sms')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'ارسال پیامکِ لینک پرداخت به مشتری (admin)' })
  sendPaymentLinkSms(@Param('id') id: string) {
    return this.ordersService.sendPaymentLinkSms(id);
  }

  @Post('admin/:id/mark-paid')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'ثبت پرداخت خارج از درگاه — نقدی/کارت‌به‌کارت/POS (admin)',
  })
  markPaid(
    @CurrentUser() admin: User,
    @Param('id') id: string,
    @Body() dto: MarkOrderPaidDto,
  ) {
    return this.ordersService.markPaidOffline(id, dto, admin.id);
  }

  @Post('admin/:id/items/preview')
  @Roles(Role.ADMIN)
  // A read: it runs on every keystroke of the editor and changes nothing worth logging.
  @SkipAudit()
  @ApiOperation({
    summary: 'پیش‌نمایش ویرایش اقلام سفارش، بدون ذخیره (admin)',
  })
  previewEdit(@Param('id') id: string, @Body() dto: PreviewOrderEditDto) {
    return this.ordersService.previewEdit(id, dto);
  }

  @Put('admin/:id/items')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'ویرایش اقلام سفارش و تسویه‌ی مابه‌التفاوت (admin)',
    description:
      'اقلام نهایی را می‌گیرد، فقط اختلاف را در انبار اعمال می‌کند و یک ردیف تاریخچه با نام ادمین ثبت می‌کند.',
  })
  editItems(
    @CurrentUser() admin: User,
    @Param('id') id: string,
    @Body() dto: EditOrderItemsDto,
  ) {
    return this.ordersService.editItems(id, dto, admin);
  }

  @Post('admin/:id/balance/mark-paid')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'ثبت دریافت مابه‌التفاوت خارج از درگاه — نقدی/کارت‌به‌کارت/POS (admin)',
  })
  markBalancePaid(
    @CurrentUser() admin: User,
    @Param('id') id: string,
    @Body() dto: MarkOrderPaidDto,
  ) {
    return this.ordersService.markBalancePaidOffline(id, dto, admin.id);
  }

  @Get('admin/all')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'List all orders (admin)' })
  findAllAdmin(@Query() dto: ListAdminOrdersDto) {
    return this.ordersService.findAllOrders(dto);
  }

  @Get('admin/user/:userId')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'List a specific user orders (admin)' })
  findUserOrdersAdmin(
    @Param('userId') userId: string,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    return this.ordersService.findUserOrders(
      userId,
      Number(page),
      Number(limit),
    );
  }

  @Patch('admin/:id/note')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'ویرایش یادداشت داخلی سفارش (admin)' })
  updateNote(@Param('id') id: string, @Body() dto: UpdateOrderNoteDto) {
    return this.ordersService.updateAdminNote(id, dto.adminNote);
  }

  @Get('admin/:id')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Get any order details (admin)' })
  findOneAdmin(@Param('id') id: string) {
    return this.ordersService.findByIdAdmin(id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get order details' })
  findOne(@CurrentUser() user: User, @Param('id') id: string) {
    return this.ordersService.findById(id, user.id);
  }

  @Post('admin/:id/ship')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Mark an order shipped, with an optional tracking code (admin)' })
  ship(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ShipDto, @Headers('idempotency-key') key: string, @CurrentUser() user: User) {
    return this.ordersService.shipOrder(id, user.id, key, dto.trackingCode);
  }

  @Put(':id/status')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Update order status (admin)' })
  updateStatus(@Param('id') id: string, @Body() dto: UpdateOrderStatusDto,@CurrentUser() user:User) {
    return this.ordersService.updateStatus(
      id,
      dto.status,
      dto.cancellationReasonId,
      dto.refundToWallet ? { amount: dto.walletRefundAmount } : undefined,
      user.id,
    );
  }
}
