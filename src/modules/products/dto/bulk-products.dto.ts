import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsUUID,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CreateDiscountDto } from './product.dto';

/** Upper bound of one bulk call — also the cap of the id list "select all" hands back. */
export const BULK_MAX_PRODUCTS = 2000;

export enum BulkProductAction {
  SET_STOCK = 'set_stock',
  SET_ACTIVE = 'set_active',
  ADD_CATEGORY = 'add_category',
  SET_BRAND = 'set_brand',
  SET_DISCOUNT = 'set_discount',
  CLEAR_DISCOUNT = 'clear_discount',
  DELETE = 'delete',
}

/**
 * One action applied to many products at once. The payload is validated per action — the global
 * ValidationPipe is `forbidNonWhitelisted`, so every accepted field has to be declared here.
 */
export class BulkProductsDto {
  @ApiProperty({ type: [String], description: 'شناسه‌ی محصول‌های انتخاب‌شده' })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(BULK_MAX_PRODUCTS)
  @IsUUID('all', { each: true })
  ids: string[];

  @ApiProperty({ enum: BulkProductAction })
  @IsEnum(BulkProductAction)
  action: BulkProductAction;

  @ApiPropertyOptional({ description: 'موجودی جدید — برای action=set_stock' })
  @ValidateIf((o: BulkProductsDto) => o.action === BulkProductAction.SET_STOCK)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  stock?: number;

  @ApiPropertyOptional({ description: 'فعال/غیرفعال — برای action=set_active' })
  @ValidateIf((o: BulkProductsDto) => o.action === BulkProductAction.SET_ACTIVE)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'دسته‌بندی — برای action=add_category' })
  @ValidateIf(
    (o: BulkProductsDto) => o.action === BulkProductAction.ADD_CATEGORY,
  )
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'برند — برای action=set_brand' })
  @ValidateIf((o: BulkProductsDto) => o.action === BulkProductAction.SET_BRAND)
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional({
    type: CreateDiscountDto,
    description: 'تخفیف — برای action=set_discount',
  })
  @ValidateIf(
    (o: BulkProductsDto) => o.action === BulkProductAction.SET_DISCOUNT,
  )
  @ValidateNested()
  @Type(() => CreateDiscountDto)
  discount?: CreateDiscountDto;
}

/** Outcome of a bulk call: what was asked, what actually changed, and why the rest did not. */
export interface BulkProductsResult {
  requested: number;
  affected: number;
  skipped: { id: string; reason: string }[];
}
