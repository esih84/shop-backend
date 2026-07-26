import {
  IsOptional,
  IsInt,
  Min,
  IsObject,
  IsEnum,
  IsUUID,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ShippingMethod, OrderStatus } from '../entities/order.entity';

export class CreateOrderDto {
  // The discount code is stored on the cart itself (POST /coupons/apply); not needed here.
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) pointsToRedeem?: number;
  @ApiPropertyOptional() @IsOptional() @IsObject() shippingAddress?: Record<string, unknown>;
  @ApiPropertyOptional({ enum: ShippingMethod })
  @IsOptional()
  @IsEnum(ShippingMethod)
  shippingMethod?: ShippingMethod;
}

export class UpdateOrderStatusDto {
  @ApiProperty({ enum: OrderStatus }) @IsEnum(OrderStatus) status: OrderStatus;
  // Required by the service when status is CANCELLED (the cancellation reason).
  @ApiPropertyOptional() @IsOptional() @IsUUID() cancellationReasonId?: string;
}
