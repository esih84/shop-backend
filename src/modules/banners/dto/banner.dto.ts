import {
  IsString,
  IsOptional,
  IsBoolean,
  IsInt,
  IsDate,
  IsIn,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import { toBoolean, toNumber } from "../../../common/transforms";
import { BANNER_POSITIONS, type BannerPosition } from "../banner-position";

export class CreateBannerDto {
  @ApiProperty() @IsString() title: string;
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: 'در صورت آپلود فایل تصویر، نیازی به ارسال این فیلد نیست',
  })
  @IsOptional()
  @IsString()
  imageUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() mobileImageUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() link?: string;
  @ApiPropertyOptional({
    description: "متن دکمه‌ی روی بنر؛ خالی باشد دکمه نمایش داده نمی‌شود",
  })
  @IsOptional()
  @IsString()
  buttonText?: string;
  @ApiPropertyOptional({ enum: BANNER_POSITIONS })
  @IsOptional()
  @IsIn(BANNER_POSITIONS)
  position?: BannerPosition;
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsInt() order?: number;
  /**
   * A multipart request (any save with a new image) sends "true"/"false" as text. It must be a
   * real boolean before it reaches TypeORM, which stores anything but `true` as false.
   */
  @ApiPropertyOptional() @IsOptional() @Transform(toBoolean) @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startDate?: Date;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endDate?: Date;
}

/**
 * A real class (not `Partial<CreateBannerDto>`, which compiles to plain `Object`) so the global
 * ValidationPipe validates and transforms an edit the same way as a create.
 */
export class UpdateBannerDto extends PartialType(CreateBannerDto) {}
