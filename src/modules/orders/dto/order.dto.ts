import {
  IsOptional,
  IsInt,
  Min,
  IsEnum,
  IsUUID,
  IsBoolean,
  IsString,
  IsNotEmpty,
  Matches,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderStatus, ShippingAddressSnapshot } from '../entities/order.entity';

/**
 * Recipient and delivery details, snapshotted onto the order. Validated field by field rather
 * than accepted as a loose object: a shipment cannot be handed to the post or the courier
 * without a postal code, so an order must never be created without one.
 */
export class ShippingAddressDto implements ShippingAddressSnapshot {
  @ApiProperty() @IsString() @IsNotEmpty() firstName: string;
  @ApiProperty() @IsString() @IsNotEmpty() lastName: string;
  @ApiProperty() @IsString() @IsNotEmpty() city: string;
  @ApiProperty() @IsString() @IsNotEmpty() address: string;
  @ApiProperty() @IsString() @IsNotEmpty() plaque: string;

  /** Iranian postal codes are exactly 10 digits. */
  @ApiProperty({ example: '9185743561' })
  @IsString()
  @Matches(/^\d{10}$/, { message: 'کد پستی باید ۱۰ رقم باشد' })
  postalCode: string;

  @ApiPropertyOptional() @IsOptional() @IsString() province?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() petName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}

export class CreateOrderDto {
  // The discount code is stored on the cart itself (POST /coupons/apply); not needed here.
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) pointsToRedeem?: number;
  @ApiPropertyOptional({ type: ShippingAddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShippingAddressDto)
  shippingAddress?: ShippingAddressDto;
  /** Slug of a method from the `shipping_methods` table; validated against the city. */
  @ApiPropertyOptional({ example: 'tipax' })
  @IsOptional()
  @IsString()
  shippingMethod?: string;

  // Saving the address is done here rather than with a second request from the storefront, so it
  // costs no extra round trip on the way to the payment gateway.
  @ApiPropertyOptional() @IsOptional() @IsBoolean() saveShippingAddress?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() addressLabel?: string;

  /**
   * The saved address the customer picked, when they did. Lets the postal code they typed be
   * written back onto it — addresses saved before postal codes were collected have none, and
   * without this the customer would retype it on every order.
   */
  @ApiPropertyOptional() @IsOptional() @IsUUID() shippingAddressId?: string;
}

export class UpdateOrderStatusDto {
  @ApiProperty({ enum: OrderStatus }) @IsEnum(OrderStatus) status: OrderStatus;
  // Required by the service when status is CANCELLED (the cancellation reason).
  @ApiPropertyOptional() @IsOptional() @IsUUID() cancellationReasonId?: string;
}
