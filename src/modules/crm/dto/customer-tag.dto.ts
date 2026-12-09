import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";
import { Transform } from "class-transformer";
import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { toBoolean, toNumber } from "../../../common/transforms";
import { CRM_COLORS } from "../entities/crm-colors";
// Type-only: a type named in a decorated signature cannot come from a value import while
// isolatedModules and emitDecoratorMetadata are both on.
import type { CrmColor } from "../entities/crm-colors";

const trimText = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().replace(/\s+/g, " ") : value;

/** Long enough for a real Persian label, short enough to stay a badge. */
export const MAX_TAG_NAME_LENGTH = 40;

export class CreateCustomerTagDto {
  // Trimmed before validation, otherwise @IsNotEmpty happily accepts "   " and the service
  // turns it into a tag whose name and normalized name are both empty.
  @ApiProperty({ description: "نام نمایشی تگ" })
  @Transform(trimText)
  @IsString()
  @IsNotEmpty({ message: "نام تگ نمی‌تواند خالی باشد" })
  @MaxLength(MAX_TAG_NAME_LENGTH)
  name: string;

  @ApiPropertyOptional({ enum: CRM_COLORS })
  @IsOptional()
  @IsIn(CRM_COLORS as unknown as string[])
  color?: CrmColor;

  @ApiPropertyOptional({ description: "توضیح کوتاه برای صفحه‌ی مدیریت تگ‌ها" })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string | null;

  @ApiPropertyOptional({ description: "ترتیب نمایش؛ کوچک‌تر جلوتر" })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional({ description: "تگ بایگانی‌شده در انتخابگر پیشنهاد نمی‌شود" })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCustomerTagDto extends PartialType(CreateCustomerTagDto) {}

export class ListCustomerTagsDto {
  @ApiPropertyOptional({ description: "جست‌وجو در نام تگ" })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: "تگ‌های بایگانی‌شده هم برگردند" })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeInactive?: boolean;
}
