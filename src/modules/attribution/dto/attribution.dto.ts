import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

/**
 * UTM values are normalised for reporting: "Instagram" and "instagram" are one row, and so are
 * "Yalda 1405" and "yalda-1405".
 */
const lowerTrim = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value.trim().toLowerCase().replace(/\s+/g, '-') || undefined
    : value;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

/** A storefront path: one leading slash, never "//" (which a browser reads as another host). */
const STOREFRONT_PATH = /^\/(?!\/)[^\s]*$/;

/** What the storefront saw when a visit started. The channel itself is worked out server-side. */
export class RecordVisitDto {
  @ApiProperty({ description: 'Anonymous visitor id from the storefront cookie' })
  @IsUUID()
  visitorId: string;

  @ApiPropertyOptional() @IsOptional() @Transform(lowerTrim) @IsString() @MaxLength(100)
  source?: string;

  @ApiPropertyOptional() @IsOptional() @Transform(lowerTrim) @IsString() @MaxLength(100)
  medium?: string;

  @ApiPropertyOptional() @IsOptional() @Transform(lowerTrim) @IsString() @MaxLength(100)
  campaign?: string;

  @ApiPropertyOptional() @IsOptional() @Transform(lowerTrim) @IsString() @MaxLength(100)
  content?: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  hasGclid?: boolean;

  @ApiPropertyOptional({ example: 'torob.com' })
  @IsOptional() @Transform(lowerTrim) @IsString() @MaxLength(255)
  referrerHost?: string;

  @ApiPropertyOptional({ example: '/product/royal-canin-kitten' })
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500)
  landingPath?: string;
}

/** Absolute ISO instants, as the dashboard's other reports send them. */
export class AttributionRangeDto {
  @ApiPropertyOptional({ example: '2026-09-17T20:30:00.000Z' })
  @IsOptional() @Type(() => Date) @IsDate()
  from?: Date;

  @ApiPropertyOptional({ example: '2026-10-17T20:29:59.999Z' })
  @IsOptional() @Type(() => Date) @IsDate()
  to?: Date;
}

export class CreateShortLinkDto {
  @ApiProperty({ example: '/product/royal-canin-kitten' })
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(500)
  @Matches(STOREFRONT_PATH, { message: 'مسیر مقصد باید با / شروع شود' })
  targetPath: string;

  @ApiPropertyOptional() @IsOptional() @Transform(lowerTrim) @IsString() @MaxLength(100)
  source?: string;

  @ApiPropertyOptional() @IsOptional() @Transform(lowerTrim) @IsString() @MaxLength(100)
  medium?: string;

  @ApiPropertyOptional() @IsOptional() @Transform(lowerTrim) @IsString() @MaxLength(100)
  campaign?: string;

  @ApiPropertyOptional() @IsOptional() @Transform(lowerTrim) @IsString() @MaxLength(100)
  content?: string;
}

export class UpdateShortLinkDto {
  @ApiProperty() @IsBoolean()
  isActive: boolean;
}

export class ListShortLinksDto extends PaginationDto {}
