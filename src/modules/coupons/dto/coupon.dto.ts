import {
  IsString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsBoolean,
  IsInt,
  IsDate,
  IsArray,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { CouponType, CouponScope } from '../entities/coupon.entity';

export class CreateCouponDto {
  @ApiProperty() @IsString() code: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiProperty({ enum: CouponType }) @IsEnum(CouponType) type: CouponType;
  @ApiPropertyOptional({ enum: CouponScope, default: CouponScope.CART })
  @IsOptional()
  @IsEnum(CouponScope)
  scope?: CouponScope;
  @ApiProperty() @IsNumber() value: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() maxDiscount?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() minPurchase?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() usageLimit?: number;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @IsInt() perUserLimit?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Date) @IsDate() startDate?: Date;
  @ApiPropertyOptional() @IsOptional() @Type(() => Date) @IsDate() endDate?: Date;
  @ApiPropertyOptional({ type: [String], description: 'محصولات مشمول (وقتی scope=product)' })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  productIds?: string[];
  @ApiPropertyOptional({ type: [String], description: 'دسته‌بندی‌های مشمول (وقتی scope=category)' })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  categoryIds?: string[];
}

/** Coupon apply input — code only; the amount is read from the real server-side cart. */
export class ApplyCouponDto {
  @ApiProperty() @IsString() code: string;
}

/** A guest cart line sent for pre-login coupon validation (prices are provisional / display-only). */
export class CouponLineDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiProperty() @IsNumber() unitPrice: number;
  @ApiProperty() @IsInt() quantity: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasProductDiscount?: boolean;
}

/** Public coupon validation input — code plus optional guest cart lines to compute a provisional discount. */
export class ValidateCouponDto {
  @ApiProperty() @IsString() code: string;
  @ApiPropertyOptional({ type: [CouponLineDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CouponLineDto)
  lines?: CouponLineDto[];
}
