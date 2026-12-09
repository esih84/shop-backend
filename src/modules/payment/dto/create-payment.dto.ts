import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsInt, IsOptional, IsUUID, Min } from "class-validator";
import { Type } from "class-transformer";
import {
  ONLINE_PAYMENT_GATEWAYS,
  type OnlinePaymentGateway,
  PaymentGateway,
} from "../entities/payment.entity";

export class CreatePaymentDto {
  @ApiProperty({ description: "شناسه‌ی سفارشی که باید پرداخت شود" })
  @IsUUID()
  orderId: string;

  @ApiPropertyOptional({ enum: ONLINE_PAYMENT_GATEWAYS, default: PaymentGateway.ZARINPAL })
  @IsOptional()
  @IsIn(ONLINE_PAYMENT_GATEWAYS)
  gateway?: OnlinePaymentGateway;
}

/** Query of the instalment gateways' eligibility endpoints (Torob Pay, SnappPay). */
export class InstallmentEligibilityQueryDto {
  @ApiProperty({ description: "مبلغ قابل پرداخت به تومان", example: 1500000 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  amount: number;
}
