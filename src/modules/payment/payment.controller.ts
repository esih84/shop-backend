import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { User } from "../users/entities/user.entity";
import { CreateOrderDto, GuestCheckoutDto } from "../orders/dto/order.dto";
import { CreatePaymentDto, InstallmentEligibilityQueryDto } from "./dto/create-payment.dto";
import { PaymentGateway } from "./entities/payment.entity";
import { InstallmentGateway } from "./installment-gateway.client";
import { PaymentService } from "./payment.service";

@ApiTags("payments")
@Controller("payments")
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  /**
   * One-step checkout: in a single request it builds the order from the cart, creates the payment
   * transaction, and returns the gateway URL.
   */
  @Post()
  @ApiOperation({ summary: "Create order from cart and start payment" })
  checkout(@CurrentUser() user: User, @Body() dto: CreateOrderDto) {
    return this.paymentService.checkout(user, dto);
  }

  /**
   * Checkout without signing in, allowed only while the panel's `orders.requireLogin` is off.
   * Public, so rate limited on its own like the payment-link routes; the service also caps the
   * unpaid orders a single phone can hold.
   */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @Post("guest")
  @ApiOperation({ summary: "Create a guest order and start payment" })
  guestCheckout(@Body() dto: GuestCheckoutDto) {
    return this.paymentService.guestCheckout(dto);
  }

  /** Retry payment for an existing order awaiting payment. */
  @Post("retry")
  @ApiOperation({ summary: "Start a new payment for an existing pending order" })
  retry(@CurrentUser() user: User, @Body() dto: CreatePaymentDto) {
    return this.paymentService.createForOrder(user, dto.orderId, dto.gateway);
  }

  /**
   * The public payment link an admin sends a customer. No session and no account are involved —
   * the token is the credential — so both routes are rate limited on their own: without a guard
   * here, a token could be brute-forced as fast as the network allows.
   */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @Get("link/:token")
  @ApiOperation({ summary: "خلاصه‌ی سفارش برای صفحه‌ی لینک پرداخت" })
  getLink(@Param("token") token: string) {
    return this.paymentService.getLinkView(token);
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post("link/:token")
  @ApiOperation({ summary: "شروع پرداخت از روی لینک پرداخت" })
  payLink(@Param("token") token: string) {
    return this.paymentService.startLinkPayment(token);
  }

  /**
   * Zarinpal callback: the user's browser returns here without an auth cookie,
   * so it must be @Public. After verification, the user is redirected to the storefront result page.
   */
  @Public()
  @Get("verify")
  async verify(
    @Query("Authority") authority: string,
    @Query("Status") status: string,
    @Res() res: Response,
  ): Promise<void> {
    const url = await this.paymentService.verify(authority ?? "", status ?? "");
    res.redirect(url);
  }

  /**
   * Whether checkout may offer Torob Pay for this amount (Toman). The doc asks for this check
   * every time the checkout page is shown; public because guests check out too.
   */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @Get("torobpay/eligibility")
  @ApiOperation({ summary: "بررسی امکان پرداخت اقساطی ترب‌پی برای این مبلغ" })
  torobPayEligibility(@Query() query: InstallmentEligibilityQueryDto) {
    return this.paymentService.installmentEligibility(PaymentGateway.TOROBPAY, query.amount);
  }

  /** Same check for SnappPay. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @Get("snapppay/eligibility")
  @ApiOperation({ summary: "بررسی امکان پرداخت اقساطی اسنپ‌پی برای این مبلغ" })
  snappPayEligibility(@Query() query: InstallmentEligibilityQueryDto) {
    return this.paymentService.installmentEligibility(PaymentGateway.SNAPPPAY, query.amount);
  }

  /**
   * Torob Pay return URL. The customer's browser arrives with a form POST (transactionId, state,
   * amount) and no auth cookie. 303 so the browser follows with a GET to the result page.
   */
  @Public()
  @Post("torobpay/callback")
  @HttpCode(303)
  async torobPayCallback(
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    await this.installmentReturn(PaymentGateway.TOROBPAY, body, res);
  }

  /**
   * SnappPay return URL. Its exact shape is not confirmed yet, so both a form POST and a GET with
   * query parameters are accepted, and the result may come as `state` or `status`.
   */
  @Public()
  @Post("snapppay/callback")
  @HttpCode(303)
  async snappPayCallbackPost(
    @Body() body: Record<string, unknown>,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    await this.installmentReturn(PaymentGateway.SNAPPPAY, { ...query, ...body }, res);
  }

  @Public()
  @Get("snapppay/callback")
  async snappPayCallbackGet(
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    await this.installmentReturn(PaymentGateway.SNAPPPAY, query, res);
  }

  private async installmentReturn(
    gateway: InstallmentGateway,
    params: Record<string, unknown>,
    res: Response,
  ): Promise<void> {
    const url = await this.paymentService.installmentCallback(
      gateway,
      String(params?.transactionId ?? ""),
      String(params?.state ?? params?.status ?? "").toUpperCase(),
    );
    res.redirect(303, url);
  }
}
