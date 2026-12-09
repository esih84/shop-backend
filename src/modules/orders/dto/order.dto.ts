import { PetType } from '../../pets/entities/pet.entity';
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
  MaxLength,
  ValidateNested,
  ValidateIf,
  IsArray,
  ArrayNotEmpty,
  ArrayMaxSize,
  Max,
  IsIn,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderStatus, ShippingAddressSnapshot } from '../entities/order.entity';
import {
  ONLINE_PAYMENT_GATEWAYS,
  type OnlinePaymentGateway,
  PaymentGateway,
} from '../../payment/entities/payment.entity';

/**
 * Recipient and delivery details, snapshotted onto the order. Validated field by field rather
 * than accepted as a loose object. The street address, plaque and postal code are only optional
 * here: whether they are required depends on the shipping method (a freight-terminal pickup
 * needs none), so OrdersService enforces them once the method is resolved.
 */
export class ShippingAddressDto implements ShippingAddressSnapshot {
  @ApiProperty() @IsString() @IsNotEmpty() firstName: string;
  @ApiProperty() @IsString() @IsNotEmpty() lastName: string;
  @ApiProperty() @IsString() @IsNotEmpty() city: string;
  @ApiPropertyOptional() @IsOptional() @IsString() address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() plaque?: string;

  /** Iranian postal codes are exactly 10 digits; checked only when one is given. */
  @ApiPropertyOptional({ example: '9185743561' })
  @ValidateIf((o: ShippingAddressDto) => !!o.postalCode)
  @IsString()
  @Matches(/^\d{10}$/, { message: 'کد پستی باید ۱۰ رقم باشد' })
  postalCode?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() province?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() petName?: string;
  @ApiPropertyOptional({ enum: PetType, description: 'Optional pet type picked next to the pet name at checkout' })
  @IsOptional()
  @IsEnum(PetType)
  petType?: PetType;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}

export class CreateOrderDto {
  @IsOptional() @IsUUID() warehouseId?:string;

  // The discount code is stored on the cart itself (POST /coupons/apply); not needed here.
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) pointsToRedeem?: number;
  /**
   * Pay what the wallet can cover of the order; the gateway gets the rest. The amount is
   * worked out on the server from the customer's balance, never taken from the browser.
   */
  @ApiPropertyOptional() @IsOptional() @IsBoolean() useWallet?: boolean;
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

  /**
   * The storefront's anonymous visitor id. Only the id: which channel the order is credited to is
   * worked out on the server from the visits it recorded, never taken from the browser.
   */
  @ApiPropertyOptional() @IsOptional() @IsUUID() visitorId?: string;

  /** Online gateway to pay with; Zarinpal when omitted. */
  @ApiPropertyOptional({ enum: ONLINE_PAYMENT_GATEWAYS, default: PaymentGateway.ZARINPAL })
  @IsOptional()
  @IsIn(ONLINE_PAYMENT_GATEWAYS)
  gateway?: OnlinePaymentGateway;
}

/** One line of a guest's cart, which lives in the browser rather than on the server. */
export class GuestOrderLineDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiProperty({ example: 1 }) @IsInt() @Min(1) @Max(100) quantity: number;
}

/**
 * Checkout without signing in. Prices, stock and the coupon are all re-resolved on the server;
 * the browser only says what it wants and who it is for. Loyalty points and the address book are
 * absent on purpose: the phone is not verified, so nothing that belongs to an existing account
 * may be spent or changed from here.
 */
export class GuestCheckoutDto {
  @IsOptional() @IsUUID() warehouseId?:string;

  @ApiProperty({ example: '09123456789' })
  @IsString()
  @Matches(/^09\d{9}$/, {
    message: 'شماره موبایل وارد شده معتبر نیست. نمونه: 09123456789',
  })
  phone: string;

  @ApiProperty({ type: [GuestOrderLineDto] })
  @IsArray()
  @ArrayNotEmpty({ message: 'سبد خرید خالی است' })
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => GuestOrderLineDto)
  items: GuestOrderLineDto[];

  @ApiProperty({ type: ShippingAddressDto })
  @ValidateNested()
  @Type(() => ShippingAddressDto)
  shippingAddress: ShippingAddressDto;

  /** Slug of a method from the `shipping_methods` table; validated against the city. */
  @ApiPropertyOptional({ example: 'tipax' })
  @IsOptional()
  @IsString()
  shippingMethod?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) couponCode?: string;

  /** See `CreateOrderDto.visitorId`. */
  @ApiPropertyOptional() @IsOptional() @IsUUID() visitorId?: string;

  /**
   * Generated by the browser once per checkout attempt. A repeat request with the same key (a
   * double click, a timed-out request the backend still finished) gets the order the first one
   * made instead of reserving the same stock twice.
   */
  @ApiProperty() @IsUUID() checkoutKey: string;

  /** Online gateway to pay with; Zarinpal when omitted. */
  @ApiPropertyOptional({ enum: ONLINE_PAYMENT_GATEWAYS, default: PaymentGateway.ZARINPAL })
  @IsOptional()
  @IsIn(ONLINE_PAYMENT_GATEWAYS)
  gateway?: OnlinePaymentGateway;
}

export class UpdateOrderStatusDto {
  @ApiProperty({ enum: OrderStatus }) @IsEnum(OrderStatus) status: OrderStatus;
  // Required by the service when status is CANCELLED (the cancellation reason).
  @ApiPropertyOptional() @IsOptional() @IsUUID() cancellationReasonId?: string;
  /** Cancelling or refunding a paid order: credit the money to the customer's wallet. */
  @ApiPropertyOptional() @IsOptional() @IsBoolean() refundToWallet?: boolean;
  /** Toman credited with `refundToWallet`; the whole paid amount when omitted. */
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) walletRefundAmount?: number;
}

/** The admins' internal note on an order. Empty or null clears it. */
export class UpdateOrderNoteDto {
  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'یادداشت حداکثر ۲۰۰۰ نویسه است' })
  adminNote?: string | null;
}
