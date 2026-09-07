import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * Shared date range for every analytics endpoint.
 *
 * The dashboard sends absolute ISO instants (`Date.toISOString()`) so the range
 * boundaries do not depend on the server's timezone. Both ends are optional —
 * omitting them means "all time".
 */
export class AnalyticsRangeDto {
  @ApiPropertyOptional({
    description: 'Start of the range (ISO 8601). Omit for all time.',
    example: '2026-07-25T20:30:00.000Z',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({
    description: 'End of the range (ISO 8601). Omit for all time.',
    example: '2026-08-24T20:29:59.999Z',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

/**
 * The range plus a row cap. A separate class because the global ValidationPipe runs with
 * `forbidNonWhitelisted`, so an extra query param on `AnalyticsRangeDto` would be rejected.
 */
export class TopProfitProductsDto extends AnalyticsRangeDto {
  @ApiPropertyOptional({
    description: 'How many products to return (1-50).',
    default: 10,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
