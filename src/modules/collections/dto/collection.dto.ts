import {
  IsString,
  IsOptional,
  IsBoolean,
  IsArray,
  IsUUID,
  IsInt,
  Min,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCollectionDto {
  @ApiProperty() @IsString() @MaxLength(120) name: string;

  @ApiProperty() @IsString() @MaxLength(160) slug: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) subtitle?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() imageUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showOnHome?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isRelatedDefault?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) homeOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) viewAllLabel?: string;

  /** The array order is the display order. */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  productIds?: string[];
}
