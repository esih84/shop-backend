import { BadRequestException, Body, Controller, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuditLogService } from '../audit-log/audit-log.service';
import { getCities } from '../locations/iran-locations';
import { DataSource, In, MoreThan } from 'typeorm';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Role, Roles } from '../../common/decorators/roles.decorator';
import { User } from '../users/entities/user.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { AccessService, permissions, RequirePermission } from './access.service';
import { Warehouse, WarehouseInventory, UserPermissionGrant, InventoryMovement } from './inventory.entities';
import { AdjustmentDto, AvailabilityDto, GrantsDto, PageDto, TransferDto, WarehouseDto, UpdateWarehouseDto } from './inventory.dto';
import { InventoryService } from './inventory.service';
import { inventoryEnabled } from './inventory-mode';
/** A warehouse's city must be one the address pickers offer, or nearness matching never finds it. */
function assertLocation(province?:string,city?:string) {
  if (province===undefined && city===undefined) return;
  if (!province || !city || !getCities(province).includes(city)) throw new BadRequestException('INVALID_WAREHOUSE_LOCATION');
}
function page<T>(items:T[],n:number,cursor:(item:T)=>string) {
  const hasMore=items.length>n;
  const visible=items.slice(0,n);
  return {items:visible,nextCursor:hasMore?cursor(visible[visible.length-1]):null};
}
@Controller()
export class InventoryController {
  constructor(private readonly db:DataSource,private readonly service:InventoryService,private readonly access:AccessService,private readonly audit:AuditLogService) {}
  // Public and unauthenticated, so it is rate limited per client to keep it from being used to
  // probe stock in bulk. It answers yes/no per warehouse, never counts.
  @Public() @UseGuards(ThrottlerGuard) @Throttle({default:{ttl:60000,limit:30}})
  @Post('inventory/availability')
  availability(@Body() dto:AvailabilityDto) { return this.service.availability(dto.items,{city:dto.city,province:dto.province}); }

  @Roles(Role.ADMIN,Role.STAFF) @Get('warehouses')
  async warehouses(@CurrentUser() user:User) {
    const grants=await this.db.manager.findBy(UserPermissionGrant,{userId:user.id});
    const global=user.role===Role.ADMIN || grants.some(g=>g.permission==='orders.read' && !g.warehouseId);
    const ids=grants.flatMap(g=>g.warehouseId?[g.warehouseId]:[]);
    const rows=await this.db.manager.find(Warehouse,{where:global?{}:{id:In(ids)},order:{sortOrder:'ASC',id:'ASC'}});
    return {items:rows.map(w=>({...w,permissions:user.role===Role.ADMIN?permissions:grants.filter(g=>g.warehouseId===w.id || (!g.warehouseId && g.permission==='orders.read')).map(g=>g.permission)})),nextCursor:null};
  }
  @Roles(Role.ADMIN) @Post('warehouses')
  async create(@Body() dto:WarehouseDto) {
    assertLocation(dto.province,dto.city);
    const row=await this.db.manager.save(Warehouse,dto);
    this.audit.record({action:'warehouse.create',entityType:'warehouse',entityId:row.id,entityLabel:row.name});
    return row;
  }
  @Roles(Role.ADMIN) @Patch('warehouses/:w')
  async update(@Param('w',ParseUUIDPipe) w:string,@Body() dto:UpdateWarehouseDto) {
    return this.db.transaction(async m=>{
      const row=await m.findOne(Warehouse,{where:{id:w},lock:{mode:'pessimistic_write'}});
      if(!row) throw new NotFoundException();
      if(dto.province!==undefined || dto.city!==undefined) assertLocation(dto.province ?? row.province,dto.city ?? row.city);
      if(inventoryEnabled() && dto.active!==undefined && dto.active!==row.active && await m.existsBy(WarehouseInventory,{warehouseId:w,onHand:MoreThan(0)})) throw new BadRequestException('TRANSFER_STOCK_BEFORE_CHANGING_ACTIVITY');
      const saved=await m.save(Object.assign(row,dto));
      this.audit.record({action:'warehouse.update',entityType:'warehouse',entityId:w,entityLabel:saved.name,meta:{...dto}});
      return saved;
    });
  }
  @Roles(Role.ADMIN) @Get('users/:id/permissions')
  grants(@Param('id',ParseUUIDPipe) userId:string) {return this.db.manager.findBy(UserPermissionGrant,{userId});}
  @Roles(Role.ADMIN,Role.STAFF) @Get('inventory/my-permissions')
  myGrants(@CurrentUser() user:User) {return this.grants(user.id);}
  @Roles(Role.ADMIN) @Put('users/:id/permissions')
  async setGrants(@Param('id',ParseUUIDPipe) id:string,@Body() dto:GrantsDto) {
    const rows=await this.access.replace(id,dto.grants);
    this.audit.record({action:'user.permissions',entityType:'user',entityId:id,meta:{grants:rows.map(g=>({permission:g.permission,warehouseId:g.warehouseId}))}});
    return rows;
  }

  @RequirePermission('inventory.read') @Get('warehouses/:w/inventory')
  async inventory(@Param('w',ParseUUIDPipe) w:string,@Query() q:PageDto) {
    const rows=await this.db.manager.find(WarehouseInventory,{where:{warehouseId:w,...(q.cursor?{productId:MoreThan(q.cursor)}:{}),...(q.productId?{productId:q.productId}:{})},order:{productId:'ASC'},take:q.limit+1});
    return page(rows.map(r=>({...r,available:r.available})),q.limit,r=>r.productId);
  }
  @RequirePermission('inventory.read') @Get('warehouses/:w/movements')
  async movements(@Param('w',ParseUUIDPipe) w:string,@Query() q:PageDto) {
    const rows=await this.db.manager.find(InventoryMovement,{select:{id:true,operationId:true,orderId:true,actorId:true,type:true,productId:true,warehouseId:true,onHandDelta:true,reservedDelta:true,reason:true,createdAt:true},where:{warehouseId:w,...(q.productId?{productId:q.productId}:{}),...(q.cursor?{id:MoreThan(q.cursor)}:{})},order:{id:'ASC'},take:q.limit+1});
    return page(rows,q.limit,r=>r.id);
  }
  @RequirePermission('inventory.adjust') @Post('warehouses/:w/adjustments')
  adjust(@CurrentUser() u:User,@Param('w',ParseUUIDPipe) w:string,@Body() dto:AdjustmentDto,@Headers('idempotency-key') key:string) {return this.service.apply(u,w,dto,key);}
  @RequirePermission('inventory.transfer') @Post('warehouses/:w/transfers')
  async transfer(@CurrentUser() u:User,@Param('w',ParseUUIDPipe) w:string,@Body() dto:TransferDto,@Headers('idempotency-key') key:string) {
    await this.access.require(u,'inventory.transfer',dto.destinationWarehouseId);
    return this.service.apply(u,w,dto,key);
  }
  @RequirePermission('fulfillment.read') @Get('warehouses/:w/orders')
  async orders(@Param('w',ParseUUIDPipe) w:string,@Query() q:PageDto) {
    if(q.status && !Object.values(OrderStatus).includes(q.status as OrderStatus)) throw new BadRequestException('INVALID_ORDER_STATUS');
    const rows=await this.db.manager.find(Order,{where:{warehouseId:w,...(q.status?{status:q.status as OrderStatus}:{}),...(q.cursor?{id:MoreThan(q.cursor)}:{})},relations:{items:true},order:{id:'ASC'},take:q.limit+1});
    return page(rows.map(o=>({orderId:o.id,orderNumber:o.orderNumber,status:o.status,warehouseId:w,shippingAddress:o.shippingAddress,items:o.items.map(i=>({productId:i.productId,name:i.productName,quantity:i.quantity}))})),q.limit,r=>r.orderId);
  }
}
