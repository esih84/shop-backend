import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentMethod } from '../../payment/entities/payment.entity';
import { RevisionSettlement } from '../entities/order-revision.entity';

/** One line of the order as it should be after the edit. */
export class EditOrderLineDto {
  @ApiProperty() @IsUUID() productId: string;

  @ApiProperty({ example: 1 }) @IsInt() @Min(1) quantity: number;

  /**
   * Hand-set unit price in Toman for a product new to the order (catalogue price when omitted).
   * Ignored for a product the order already has, which keeps its snapshot price.
   */
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) unitPrice?: number;

  /** The removed product this line stands in for, shown to the customer as a swap. */
  @ApiPropertyOptional() @IsOptional() @IsUUID() replacesProductId?: string;
}

/** The requested lines, shared by the preview and the edit itself. */
export class PreviewOrderEditDto {
  /** The full set of lines after the edit; a product left out is removed from the order. */
  @ApiProperty({ type: [EditOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1, { message: 'سفارش باید دست‌کم یک قلم داشته باشد' })
  @ValidateNested({ each: true })
  @Type(() => EditOrderLineDto)
  items: EditOrderLineDto[];

  /** Replaces the order's discount (coupon + points included); the current one when omitted. */
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) discountAmount?: number;
}

export class EditOrderItemsDto extends PreviewOrderEditDto {
  @ApiProperty({ enum: RevisionSettlement })
  @IsEnum(RevisionSettlement)
  settlement: RevisionSettlement;

  /** How the difference arrived, for `offline_payment`. */
  @ApiPropertyOptional({ enum: PaymentMethod })
  @ValidateIf((dto: EditOrderItemsDto) => dto.settlement === RevisionSettlement.OFFLINE_PAYMENT)
  @IsEnum(PaymentMethod, { message: 'روش دریافت مابه‌التفاوت را انتخاب کنید' })
  paymentMethod?: PaymentMethod;

  /** Why the order changed, shown to the customer on their order page. */
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'دلیل ویرایش را برای مشتری بنویسید' })
  @MaxLength(500)
  customerReason: string;

  /** Admin-only note (who agreed to what on the phone, ...). */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) internalNote?: string;

  /**
   * `updatedAt` of the order the admin was looking at. A different value means someone else
   * changed the order meanwhile, and the edit is refused rather than applied on top of it.
   */
  @ApiProperty() @IsISO8601() expectedUpdatedAt: string;
}
