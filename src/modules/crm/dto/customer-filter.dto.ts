import {
  IsOptional,
  IsString,
  IsNumber,
  IsInt,
  IsIn,
  IsEnum,
  IsArray,
  IsUUID,
  ArrayMaxSize,
  Min,
  Max,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { parseCsv, toNumber } from '../../../common/transforms';
import { Role } from '../../../common/decorators/roles.decorator';

/**
 * Filter customers by RFM fields. Used both for the dashboard customer list and for
 * targeting recipients of a promotional campaign.
 */
export class CustomerFilterDto {
  // Not validated against a fixed list any more: segments are rows in rfm_segments, so the
  // valid keys are not known at compile time. An unknown key simply matches nobody.
  @ApiPropertyOptional({ description: 'کلید سطح مشتری' })
  @IsOptional() @IsString() segment?: string;

  /** Channel that brought the customer in (`users.acquisition_channel`); `unknown` for none. */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(32) acquisitionChannel?: string;

  @ApiPropertyOptional({ description: 'حداقل مبلغ کل خرید' })
  @IsOptional() @Transform(toNumber) @IsNumber() minSpent?: number;

  @ApiPropertyOptional({ description: 'حداکثر مبلغ کل خرید' })
  @IsOptional() @Transform(toNumber) @IsNumber() maxSpent?: number;

  @ApiPropertyOptional({ description: 'حداقل تعداد سفارش' })
  @IsOptional() @Transform(toNumber) @IsNumber() minOrders?: number;

  @ApiPropertyOptional({ description: 'آخرین خرید در N روز اخیر' })
  @IsOptional() @Transform(toNumber) @IsNumber() lastPurchaseWithinDays?: number;

  @ApiPropertyOptional({ description: 'آخرین خرید قدیمی‌تر از N روز' })
  @IsOptional() @Transform(toNumber) @IsNumber() lastPurchaseOlderThanDays?: number;

  // ---- RFM quantile scores (1..5, filled by the batch recomputation) ----
  // Each dimension takes a min/max pair so both an exact score (min = max) and the ranges
  // that matter for campaigns ("R ≤ 2 and M ≥ 4" = high spenders who are slipping away) can
  // be expressed. Customers with no score yet (never bought) never match these filters.

  @ApiPropertyOptional({ description: 'حداقل امتیاز تازگی خرید (R) — بین ۱ تا ۵' })
  @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(5) minR?: number;

  @ApiPropertyOptional({ description: 'حداکثر امتیاز تازگی خرید (R) — بین ۱ تا ۵' })
  @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(5) maxR?: number;

  @ApiPropertyOptional({ description: 'حداقل امتیاز تعداد خرید (F) — بین ۱ تا ۵' })
  @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(5) minF?: number;

  @ApiPropertyOptional({ description: 'حداکثر امتیاز تعداد خرید (F) — بین ۱ تا ۵' })
  @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(5) maxF?: number;

  @ApiPropertyOptional({ description: 'حداقل امتیاز مبلغ خرید (M) — بین ۱ تا ۵' })
  @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(5) minM?: number;

  @ApiPropertyOptional({ description: 'حداکثر امتیاز مبلغ خرید (M) — بین ۱ تا ۵' })
  @IsOptional() @Transform(toNumber) @IsInt() @Min(1) @Max(5) maxM?: number;

  @ApiPropertyOptional({ description: 'نوع حیوان خانگی (dog/cat/bird/other)' })
  @IsOptional() @IsString() petType?: string;

  // Tags narrow like every other filter here: a customer must carry ALL of the ids, not any of
  // them. Filtering by id and not by name means renaming a tag never breaks a campaign's saved
  // filter, which is stored as jsonb on sms_campaigns.
  @ApiPropertyOptional({
    description: 'شناسه‌ی تگ‌های مشتری (CSV) — مشتری باید همه‌ی آن‌ها را داشته باشد',
  })
  @IsOptional()
  @Transform(parseCsv)
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('4', { each: true })
  tagIds?: string[];

  @ApiPropertyOptional({ description: 'جست‌وجو در نام/موبایل' })
  @IsOptional() @IsString() search?: string;

  // Admins live in the same table as customers, so the dashboard list needs a way to
  // separate them. Campaigns never send this, and an absent value filters nothing.
  @ApiPropertyOptional({ enum: Role, description: 'نقش کاربر (user/admin)' })
  @IsOptional() @IsEnum(Role) role?: Role;

  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsNumber() page?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsNumber() limit?: number;
}
