import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import type { RuleScope } from '../profit-rules.util';
import type { ProfitRangeType } from '../entities/profit-calculation.entity';

const SCOPES: RuleScope[] = ['all', 'orders', 'dates', 'order'];
const RANGE_TYPES: ProfitRangeType[] = ['orders', 'dates'];

export class CostRuleDto {
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  productId: string | null;

  @ApiProperty() @IsString() @MaxLength(500) productName: string;

  @ApiProperty() @IsNumber() @Min(0) unitCost: number;

  @ApiProperty({ enum: SCOPES }) @IsIn(SCOPES) scope: RuleScope;

  @ApiPropertyOptional()
  @ValidateIf((o: CostRuleDto) => o.scope === 'orders')
  @IsUUID()
  fromOrderId?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: CostRuleDto) => o.scope === 'orders')
  @IsUUID()
  toOrderId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() fromOrderNumber?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() toOrderNumber?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: CostRuleDto) => o.scope === 'dates')
  @IsISO8601()
  fromDate?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: CostRuleDto) => o.scope === 'dates')
  @IsISO8601()
  toDate?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: CostRuleDto) => o.scope === 'order')
  @IsUUID()
  orderId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() orderNumber?: string;
}

/** The range of paid orders a calculation covers. */
export class ProfitRangeDto {
  @ApiProperty({ enum: RANGE_TYPES }) @IsIn(RANGE_TYPES) rangeType: ProfitRangeType;

  @ApiPropertyOptional()
  @ValidateIf((o: ProfitRangeDto) => o.rangeType === 'orders')
  @IsUUID()
  fromOrderId?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: ProfitRangeDto) => o.rangeType === 'orders')
  @IsUUID()
  toOrderId?: string;

  /** ISO instant, inclusive, on the payment time. */
  @ApiPropertyOptional()
  @ValidateIf((o: ProfitRangeDto) => o.rangeType === 'dates')
  @IsISO8601()
  fromDate?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: ProfitRangeDto) => o.rangeType === 'dates')
  @IsISO8601()
  toDate?: string;
}

export class PreviewProfitDto {
  @ApiProperty({ type: ProfitRangeDto })
  @ValidateNested()
  @Type(() => ProfitRangeDto)
  range: ProfitRangeDto;

  @ApiProperty({ type: [CostRuleDto] })
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => CostRuleDto)
  rules: CostRuleDto[];
}

export class SaveProfitCalculationDto extends PreviewProfitDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) title?: string;
}

export class ListProfitCalculationsDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) limit?: number;
}
