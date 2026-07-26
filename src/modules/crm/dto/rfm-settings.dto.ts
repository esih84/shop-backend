import { IsInt, IsNumber, IsOptional, Min } from "class-validator";
import { Transform } from "class-transformer";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { toNumber } from "../../../common/transforms";

/**
 * Partial update of the RFM thresholds. Every field is optional so the panel can send
 * only what changed; the cross-field rule (atRiskDays < lostDays) is checked on the
 * merged row in RfmSettingsService, not here.
 */
export class UpdateRfmSettingsDto {
  @ApiPropertyOptional({ description: "حداقل مبلغ کل خرید برای سگمنت قهرمان (تومان)" })
  @IsOptional()
  @Transform(toNumber)
  @IsNumber()
  @Min(0)
  championMinSpent?: number;

  @ApiPropertyOptional({ description: "تعداد روز بی‌خریدی تا «در معرض ریزش»" })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  atRiskDays?: number;

  @ApiPropertyOptional({ description: "تعداد روز بی‌خریدی تا «از دست‌رفته»" })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  lostDays?: number;

  @ApiPropertyOptional({ description: "حداقل تعداد سفارش برای سگمنت وفادار" })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  loyalMinOrders?: number;
}
