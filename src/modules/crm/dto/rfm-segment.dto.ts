import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from "class-validator";
import { Transform } from "class-transformer";
import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { toBoolean, toNumber } from "../../../common/transforms";
import { SEGMENT_COLORS } from "../entities/rfm-segment.entity";
// Type-only: a type named in a decorated signature cannot come from a value import while
// isolatedModules and emitDecoratorMetadata are both on.
import type { SegmentColor } from "../entities/rfm-segment.entity";

/**
 * A score bound is optional everywhere and `null` is meaningful — it clears the bound back
 * to "unbounded". That is why these are typed `number | null` rather than plain optional
 * numbers: an update has to be able to remove a bound, not just change it.
 */
const ScoreBound = () =>
  Transform(({ value }: { value: unknown }) =>
    value === null || value === "" ? null : toNumber({ value }),
  );

export class CreateRfmSegmentDto {
  @ApiProperty({ description: "کلید ماشینی پایدار (حروف کوچک انگلیسی، عدد و _)" })
  @IsString()
  @IsNotEmpty()
  @Matches(/^[a-z0-9_]+$/, {
    message: "کلید فقط می‌تواند شامل حروف کوچک انگلیسی، عدد و _ باشد",
  })
  key: string;

  @ApiProperty({ description: "نام نمایشی فارسی" })
  @IsString()
  @IsNotEmpty()
  label: string;

  @ApiPropertyOptional({ description: "توضیح کوتاه برای کارت داشبورد" })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: SEGMENT_COLORS })
  @IsOptional()
  @IsIn(SEGMENT_COLORS as unknown as string[])
  color?: SegmentColor;

  @ApiPropertyOptional({ description: "ترتیب ارزیابی؛ کوچک‌تر زودتر بررسی می‌شود" })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  priority?: number;

  @ApiPropertyOptional({ description: "حداقل امتیاز تازگی خرید (R)" })
  @IsOptional() @ScoreBound() @IsInt() @Min(1) @Max(5) minR?: number | null;

  @ApiPropertyOptional({ description: "حداکثر امتیاز تازگی خرید (R)" })
  @IsOptional() @ScoreBound() @IsInt() @Min(1) @Max(5) maxR?: number | null;

  @ApiPropertyOptional({ description: "حداقل امتیاز تعداد خرید (F)" })
  @IsOptional() @ScoreBound() @IsInt() @Min(1) @Max(5) minF?: number | null;

  @ApiPropertyOptional({ description: "حداکثر امتیاز تعداد خرید (F)" })
  @IsOptional() @ScoreBound() @IsInt() @Min(1) @Max(5) maxF?: number | null;

  @ApiPropertyOptional({ description: "حداقل امتیاز مبلغ خرید (M)" })
  @IsOptional() @ScoreBound() @IsInt() @Min(1) @Max(5) minM?: number | null;

  @ApiPropertyOptional({ description: "حداکثر امتیاز مبلغ خرید (M)" })
  @IsOptional() @ScoreBound() @IsInt() @Min(1) @Max(5) maxM?: number | null;

  @ApiPropertyOptional({ description: "شرط مطلق: حداقل مبلغ کل خرید (تومان)" })
  @IsOptional() @ScoreBound() @IsNumber() @Min(0) minSpent?: number | null;

  @ApiPropertyOptional({ description: "شرط مطلق: حداقل تعداد سفارش" })
  @IsOptional() @ScoreBound() @IsInt() @Min(1) minOrders?: number | null;

  @ApiPropertyOptional({ description: "شرط مطلق: حداکثر روز از آخرین خرید" })
  @IsOptional()
  @ScoreBound()
  @IsInt()
  @Min(1)
  maxDaysSincePurchase?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateRfmSegmentDto extends PartialType(CreateRfmSegmentDto) {}

export class ReorderSegmentsDto {
  @ApiProperty({
    description: "شناسه‌ی سطوح به ترتیب دلخواه؛ اولویت‌ها بر همین اساس بازنویسی می‌شوند",
    type: [String],
  })
  @IsArray()
  @IsUUID("4", { each: true })
  ids: string[];
}
