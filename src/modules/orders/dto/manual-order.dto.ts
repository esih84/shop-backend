import {
  IsArray,
  ArrayNotEmpty,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
  ValidateNested,
  IsNotEmpty,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentMethod } from '../../payment/entities/payment.entity';
import { ShippingAddressSnapshot } from '../entities/order.entity';

/** One line of an admin-placed order. */
export class ManualOrderItemDto {
  @ApiProperty() @IsUUID() productId: string;

  @ApiProperty({ example: 2 }) @IsInt() @Min(1) quantity: number;

  /**
   * Unit price in Toman. Omitted means "use the catalogue price" — the same effective price
   * (product discount included) the customer would pay on the storefront. An admin may override
   * it for a wholesale or agreed price; the cost snapshot still comes from the product, so profit
   * reporting stays correct either way.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  unitPrice?: number;
}

/**
 * Who the order is for: an existing customer picked by id, or a phone number. An unknown phone
 * number creates the account right there — that is what lets an admin take an order from someone
 * who has never used the site. They own the order from that moment and see it as soon as they
 * sign in with that number over OTP.
 */
export class ManualOrderCustomerDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;

  @ApiPropertyOptional({ example: '09123456789' })
  @IsOptional()
  @Matches(/^09\d{9}$/, {
    message: 'شماره موبایل وارد شده معتبر نیست. نمونه: 09123456789',
  })
  phone?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() firstName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() lastName?: string;
}

/**
 * Delivery details for an admin-placed order. Same shape as the storefront's `ShippingAddressDto`
 * except the postal code, which is only validated when given: these orders are typed while on the
 * phone or reading a chat message, and refusing the whole order over a missing postal code would
 * be worse than recording it and asking later.
 */
export class ManualShippingAddressDto implements ShippingAddressSnapshot {
  @ApiProperty() @IsString() @IsNotEmpty() firstName: string;
  @ApiProperty() @IsString() @IsNotEmpty() lastName: string;
  @ApiProperty() @IsString() @IsNotEmpty() city: string;
  @ApiProperty() @IsString() @IsNotEmpty() address: string;
  @ApiProperty() @IsString() @IsNotEmpty() plaque: string;

  @ApiPropertyOptional({ example: '9185743561' })
  @IsOptional()
  @Matches(/^\d{10}$/, { message: 'کد پستی باید ۱۰ رقم باشد' })
  postalCode?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() province?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() petName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}

/** How the admin intends the order to be paid. */
export enum ManualOrderPaymentMode {
  /** Leave it awaiting payment and issue a shareable payment link. */
  LINK = 'link',
  /** The money is already in hand (cash / card transfer / POS): confirm the order immediately. */
  OFFLINE = 'offline',
}

export class ManualOrderPaymentDto {
  @ApiProperty({ enum: ManualOrderPaymentMode })
  @IsEnum(ManualOrderPaymentMode)
  mode: ManualOrderPaymentMode;

  /** Required when mode is `offline`. */
  @ApiPropertyOptional({ enum: PaymentMethod })
  @IsOptional()
  @IsEnum(PaymentMethod)
  method?: PaymentMethod;

  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}

export class CreateManualOrderDto {
  @ApiProperty({ type: ManualOrderCustomerDto })
  @ValidateNested()
  @Type(() => ManualOrderCustomerDto)
  customer: ManualOrderCustomerDto;

  @ApiProperty({ type: [ManualOrderItemDto] })
  @IsArray()
  @ArrayNotEmpty({ message: 'سفارش باید حداقل یک قلم کالا داشته باشد' })
  @ValidateNested({ each: true })
  @Type(() => ManualOrderItemDto)
  items: ManualOrderItemDto[];

  @ApiProperty({ type: ManualShippingAddressDto })
  @ValidateNested()
  @Type(() => ManualShippingAddressDto)
  shippingAddress: ManualShippingAddressDto;

  /** Slug of a method from the `shipping_methods` table; validated against the city. */
  @ApiPropertyOptional({ example: 'tipax' })
  @IsOptional()
  @IsString()
  shippingMethod?: string;

  /**
   * A flat discount on the whole order, in Toman. Admin orders carry no coupon and no loyalty
   * points — this single figure is the only discount they can have.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  discountAmount?: number;

  /** Internal note (where the order came from, what was agreed). Never shown to the customer. */
  @ApiPropertyOptional() @IsOptional() @IsString() adminNote?: string;

  @ApiProperty({ type: ManualOrderPaymentDto })
  @ValidateNested()
  @Type(() => ManualOrderPaymentDto)
  payment: ManualOrderPaymentDto;
}

/** Recording a payment that happened outside the gateway. */
export class MarkOrderPaidDto {
  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @ApiPropertyOptional() @IsOptional() @IsString() note?: string;
}
