import {
  IsString,
  IsInt,
  IsNumber,
  IsOptional,
  Min,
  Max,
  IsIn,
  IsBoolean,
  IsUUID,
  MaxLength,
  MinLength,
  NotEquals,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { REWARD_KINDS, type RewardKind } from '../entities/loyalty-reward.entity';

export class CreateLoyaltyTierDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsString() slug: string;
  @ApiProperty() @IsInt() @Min(0) minPoints: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() minSpent?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() discountPercentage?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() freeShippingThreshold?: number;
  @ApiPropertyOptional() @IsOptional() benefits?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsInt() order?: number;
}

export class CreateRewardDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) title: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) icon?: string | null;

  @ApiProperty({ enum: REWARD_KINDS }) @IsIn(REWARD_KINDS) kind: RewardKind;

  @ApiPropertyOptional({ description: 'Toman, or percent for percent_coupon' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  value?: number;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) maxDiscount?: number | null;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minPurchase?: number;

  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) costPoints: number;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minPriorOrders?: number;

  @ApiPropertyOptional() @IsOptional() @IsUUID() minTierId?: string | null;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) perUserLimit?: number | null;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) cooldownDays?: number | null;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650) validDays?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() sortOrder?: number;
}

export class UpdateRewardDto extends PartialType(CreateRewardDto) {}

export class AdjustPointsDto {
  @ApiProperty({ description: 'Positive adds, negative takes away' })
  @Type(() => Number)
  @IsInt()
  @NotEquals(0)
  @Min(-1_000_000)
  @Max(1_000_000)
  points: number;

  @ApiProperty() @IsString() @MinLength(3) @MaxLength(200) reason: string;
}

export class ListMembersDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) search?: string;

  @ApiPropertyOptional({ enum: ['recent', 'points', 'lifetime'] })
  @IsOptional()
  @IsIn(['recent', 'points', 'lifetime'])
  sort?: 'recent' | 'points' | 'lifetime';

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
