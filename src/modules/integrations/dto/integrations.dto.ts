import { IsArray, IsBoolean, IsObject, IsOptional, IsString } from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { IntegrationValue } from "../integrations.definitions";

export class UpdateIntegrationDto {
  @ApiPropertyOptional({ description: "روشن/خاموش بودن سرویس" })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description:
      "نقشه‌ی «فیلد: مقدار». فقط فیلدهای تعریف‌شده برای همین سرویس پذیرفته می‌شوند.",
    example: { projectId: "k3x9abcd1e" },
  })
  @IsOptional()
  @IsObject()
  config?: Record<string, IntegrationValue>;

  @ApiPropertyOptional({
    description:
      "فیلدهایی که باید خالی شوند — فیلد محرمانه دوباره از .env خوانده می‌شود و فایل حذف می‌شود",
    example: ["apiKey"],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  clear?: string[];
}
