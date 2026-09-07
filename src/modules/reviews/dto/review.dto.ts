import {
  IsInt,
  IsOptional,
  IsString,
  IsBoolean,
  IsIn,
  Min,
  Max,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { toBoolean } from '../../../common/transforms';

/** Longest review body accepted. Long enough for a detailed opinion, short enough to render. */
export const MAX_REVIEW_LENGTH = 2000;

export const REVIEW_SORTS = ['newest', 'helpful', 'highest', 'lowest'] as const;
export type ReviewSort = (typeof REVIEW_SORTS)[number];

export class CreateReviewDto {
  @ApiProperty() @IsString() productId: string;
  @ApiProperty() @IsInt() @Min(1) @Max(5) rating: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_REVIEW_LENGTH)
  comment?: string;

  @ApiPropertyOptional({
    description: 'Whether the reviewer recommends the product',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isRecommended?: boolean;
}

export class UpdateReviewDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(5) rating?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_REVIEW_LENGTH)
  comment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isRecommended?: boolean;
}

export class ReviewQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: REVIEW_SORTS, default: 'newest' })
  @IsOptional()
  @IsIn(REVIEW_SORTS)
  sort?: ReviewSort = 'newest';
}

export class VoteReviewDto {
  @ApiProperty({ description: 'true = helpful, false = not helpful' })
  @Transform(toBoolean)
  @IsBoolean()
  isHelpful: boolean;
}

export class SetReviewVisibilityDto {
  @ApiProperty({ description: 'false hides the review from the storefront' })
  @Transform(toBoolean)
  @IsBoolean()
  isApproved: boolean;
}
