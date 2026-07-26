import { Body, Controller, Get, Post, Query, Res } from "@nestjs/common";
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
