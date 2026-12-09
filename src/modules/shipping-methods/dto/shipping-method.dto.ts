import {
  IsString,
  IsOptional,
  IsBoolean,
  IsInt,
  IsArray,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateShippingMethodDto {
  @ApiProperty() @IsString() label: string;
  @ApiPropertyOptional() @IsOptional() @IsString() slug?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;

  @ApiPropertyOptional({
    type: [String],
    description: 'شهرهایی که این روش در آن‌ها ارائه می‌شود؛ خالی یعنی همه‌ی شهرها',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  cities?: string[];

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() replacesGlobal?: boolean;
  @ApiPropertyOptional({
    default: true,
    description: 'آیا مشتری باید آدرس کامل، پلاک و کد پستی وارد کند',
  })
  @IsOptional()
  @IsBoolean()
  requiresAddress?: boolean;

  @ApiPropertyOptional({ default: 0 }) @IsOptional() @IsInt() order?: number;
}
