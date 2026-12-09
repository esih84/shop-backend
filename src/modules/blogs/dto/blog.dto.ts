import {
  IsString,
  IsOptional,
  IsBoolean,
  IsUrl,
  IsNotEmpty,
  MaxLength,
  IsDateString,
  IsUUID,
  IsArray,
  ArrayMaxSize,
  ValidateIf,
  IsInt,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
} from '@nestjs/swagger';
import { PaginationDto } from '../../../common/dto/pagination.dto';

/** Validates a URL only when one was given: an empty string clears the field. */
const isFilled = (_: unknown, value: unknown) =>
  value !== '' && value !== null && value !== undefined;

export class CreateBlogDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) title: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) slug: string;
  @ApiProperty() @IsString() content: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500)
  excerpt?: string;

  @ApiPropertyOptional() @IsOptional() @IsString()
  featuredImage?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200)
  featuredImageAlt?: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  isPublished?: boolean;

  @ApiPropertyOptional({
    description: 'ISO date; a future value schedules the post',
  })
  @IsOptional()
  @IsDateString()
  publishedAt?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description: 'Tag names; unknown ones are created',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  tags?: string[];

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120)
  metaTitle?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(320)
  metaDescription?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100)
  focusKeyword?: string;

  @ApiPropertyOptional()
  @ValidateIf(isFilled)
  @IsUrl({ require_protocol: true }, { message: 'آدرس canonical معتبر نیست' })
  canonicalUrl?: string;

  @ApiPropertyOptional() @IsOptional() @IsString()
  ogImage?: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  noindex?: boolean;
}

export class UpdateBlogDto extends PartialType(CreateBlogDto) {}

export class BlogListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Blog category slug' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'Tag slug' })
  @IsOptional()
  @IsString()
  tag?: string;
}

export class CreateBlogCategoryDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(100) name: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(100) slug: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  order?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class UpdateBlogCategoryDto extends PartialType(CreateBlogCategoryDto) {}
