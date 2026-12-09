import { IsDateString, IsOptional, IsString, IsUUID } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationDto } from '../../../common/dto/pagination.dto';

/** Filters of the admin activity log list. */
export class ListActivityLogsDto extends PaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  actorId?: string;

  @ApiPropertyOptional({ example: 'order.status_change' })
  @IsOptional()
  @IsString()
  action?: string;

  @ApiPropertyOptional({ example: 'order' })
  @IsOptional()
  @IsString()
  entityType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  entityId?: string;

  /** ISO timestamp, inclusive. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from?: string;

  /** ISO timestamp, inclusive. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  /** Matches the target label (order number, product name...) or the admin's name/phone. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;
}
