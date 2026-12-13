import {
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { OrderStatus } from '../entities/order.entity';
import {
  ORDER_CHANNELS,
  type OrderChannel,
} from '../../../common/contracts/attribution.contract';

/** Filters of the admin order list. */
export class ListAdminOrdersDto extends PaginationDto {
  @ApiPropertyOptional({ enum: OrderStatus })
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  /** ISO timestamp, inclusive; compared against the order's creation time. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from?: string;

  /** ISO timestamp, inclusive; compared against the order's creation time. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  /** Matches the order number, the customer's phone, or the recipient/customer name. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** Marketing channel; `unknown` lists the orders with none on record. */
  @ApiPropertyOptional({ enum: [...ORDER_CHANNELS, 'unknown'] })
  @IsOptional()
  @IsIn([...ORDER_CHANNELS, 'unknown'])
  channel?: OrderChannel | 'unknown';

  /** Orders shipping from this warehouse. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  warehouseId?: string;
}
