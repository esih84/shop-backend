import { Body, Controller, Get, Param, Post, Query, Res, UseGuards } from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { User } from "../users/entities/user.entity";
import { CreateOrderDto } from "../orders/dto/order.dto";
import { CreatePaymentDto } from "./dto/create-payment.dto";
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

  /** Retry payment for an existing order awaiting payment. */
  @Post("retry")
  @ApiOperation({ summary: "Start a new payment for an existing pending order" })
  retry(@CurrentUser() user: User, @Body() dto: CreatePaymentDto) {
    return this.paymentService.createForOrder(user, dto.orderId);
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
}
