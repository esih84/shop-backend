import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PartialType } from '@nestjs/swagger';
import { AddCartItemDto } from '../cart/dto/cart.dto';
import { permissions, type Permission } from './access.service';
export class WarehouseDto {
  @IsString() @IsNotEmpty() @MaxLength(100) name:string;
  @IsString() @IsNotEmpty() @MaxLength(100) city:string;
  @IsString() @IsNotEmpty() @MaxLength(100) province:string;
  @IsOptional() @IsInt() sortOrder?:number;
  @IsOptional() @IsBoolean() active?:boolean;
}
export class UpdateWarehouseDto extends PartialType(WarehouseDto) {}
export class AvailabilityDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(250) @ValidateNested({each:true}) @Type(()=>AddCartItemDto) items:AddCartItemDto[];
  /** Delivery city and province; only used to order the warehouses, nearest first. */
  @IsOptional() @IsString() @MaxLength(100) city?:string;
  @IsOptional() @IsString() @MaxLength(100) province?:string;
}
export class SelectWarehouseDto { @IsUUID() warehouseId:string; }
export class GrantDto {
  @IsIn([...permissions]) permission:Permission;
  @IsOptional() @IsUUID() warehouseId?:string;
}
export class GrantsDto {
  @IsArray() @ArrayMaxSize(1000) @ValidateNested({each:true}) @Type(()=>GrantDto) grants:GrantDto[];
}
export class AdjustmentDto {
  @IsUUID() productId:string;
  @IsIn(['set','delta']) mode:'set'|'delta';
  @IsInt() @Min(-2147483647) @Max(2147483647) quantity:number;
  @IsString() @IsNotEmpty() @MaxLength(300) reason:string;
  @IsOptional() @IsInt() @Min(0) expectedVersion?:number;
}
export class TransferDto {
  @IsUUID() destinationWarehouseId:string;
  @IsUUID() productId:string;
  @IsInt() @Min(1) @Max(2147483647) quantity:number;
  @IsString() @IsNotEmpty() @MaxLength(300) reason:string;
}
export class ShipDto { @IsOptional() @IsString() @MaxLength(120) trackingCode?:string; }
export class PageDto {
  @IsOptional() @IsUUID() cursor?:string;
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) @Max(100) limit=50;
  @IsOptional() @IsUUID() productId?:string;
  @IsOptional() @IsString() status?:string;
}
