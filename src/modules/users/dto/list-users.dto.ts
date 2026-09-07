import { IsOptional, IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationDto } from '../../../common/dto/pagination.dto';

/** Query of the admin customer list. */
export class ListUsersDto extends PaginationDto {
  /** Free-text match on phone number or name — how the manual-order form finds a customer. */
  @ApiPropertyOptional({ example: '0912' })
  @IsOptional()
  @IsString()
  search?: string;
}
