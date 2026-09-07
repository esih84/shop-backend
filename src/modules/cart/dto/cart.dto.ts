import { IsUUID, IsInt, Min, IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class AddCartItemDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiProperty({ default: 1 }) @IsInt() @Min(1) quantity: number;
}

export class UpdateCartItemDto {
  @ApiProperty() @IsInt() @Min(1) quantity: number;
}

/** Availability check input: the cart lines to check against live product data. */
export class ValidateCartDto {
  @ApiProperty({ type: [AddCartItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AddCartItemDto)
  items: AddCartItemDto[];
}

/** Bulk-merge input: the guest cart items to fold into the server cart in a single request. */
export class MergeCartDto {
  @ApiProperty({ type: [AddCartItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AddCartItemDto)
  items: AddCartItemDto[];
}
