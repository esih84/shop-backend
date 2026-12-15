import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PartialType, PickType } from '@nestjs/swagger';
import { AddCartItemDto } from '../cart/dto/cart.dto';
import { permissions, type Permission } from './access.service';
export class WarehouseDto {
  @IsString() @IsNotEmpty() @MaxLength(100) name:string;
  @IsString() @IsNotEmpty() @MaxLength(100) city:string;
  @IsString() @IsNotEmpty() @MaxLength(100) province:string;
  @IsOptional() @IsInt() sortOrder?:number;
  @IsOptional() @IsBoolean() active?:boolean;
  /** Cities it ships to; empty or absent = every city. Checked against the location list. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsString({each:true}) @MaxLength(100,{each:true}) serviceCities?:string[];
}
export class UpdateWarehouseDto extends PartialType(WarehouseDto) {}
export class NewWarehouseDto extends PickType(WarehouseDto,['name','province','city'] as const) {}
/** Switching on: the warehouse that receives all stock, or a new one when there is none yet. */
export class EnableInventoryDto {
  @IsOptional() @IsUUID() warehouseId?:string;
  @IsOptional() @ValidateNested() @Type(()=>NewWarehouseDto) warehouse?:NewWarehouseDto;
}
/** Switching off: the one warehouse whose stock stays the site's stock. */
export class DisableInventoryDto { @IsUUID() warehouseId:string; }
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

export class InventoryListDto {
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) page=1;
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) @Max(100) limit=50;
  /** Product name or SKU. */
  @IsOptional() @IsString() @MaxLength(100) q?:string;
  @IsOptional() @IsIn(['all','low','out']) level:'all'|'low'|'out'='all';
}
export class MovementListDto {
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) page=1;
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) @Max(100) limit=50;
  @IsOptional() @IsUUID() productId?:string;
}
export class ToShipListDto {
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) page=1;
  @IsOptional() @Type(()=>Number) @IsInt() @Min(1) @Max(100) limit=50;
}
