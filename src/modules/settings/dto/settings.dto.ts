import { IsObject, IsOptional, IsArray, IsString } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { SettingValue } from "../settings.definitions";

export class UpdateSettingsDto {
  @ApiProperty({
    description:
      "نقشه‌ی «کلید: مقدار». فقط کلیدهای تعریف‌شده در فهرست تنظیمات پذیرفته می‌شوند.",
    example: { "home.productsTitle": "محصولات ویژه" },
  })
  @IsObject()
  values: Record<string, SettingValue>;
}

export class ResetSettingsDto {
  @ApiPropertyOptional({
    type: [String],
    description:
      "کلیدهایی که باید به مقدار پیش‌فرض برگردند؛ خالی یعنی همه‌ی تنظیمات.",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  keys?: string[];
}
