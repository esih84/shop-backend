import { BadRequestException, Body, Controller, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuditLogService } from '../audit-log/audit-log.service';
import { PROVINCES, getCities } from '../locations/iran-locations';
import { DataSource, In, MoreThan } from 'typeorm';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Role, Roles } from '../../common/decorators/roles.decorator';
import { User } from '../users/entities/user.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { AccessService, permissions, RequirePermission } from './access.service';
import { Warehouse, WarehouseInventory, UserPermissionGrant } from './inventory.entities';
import { AdjustmentDto, AvailabilityDto, GrantsDto, InventoryListDto, MovementListDto, PageDto, ToShipListDto, TransferDto, WarehouseDto, UpdateWarehouseDto } from './inventory.dto';
import { InventoryService } from './inventory.service';
import { inventoryEnabled, LOW_STOCK_THRESHOLD } from './inventory-mode';

const ALL_CITIES = new Set(PROVINCES.flatMap(p => p.cities));
/** Paid orders that have not left the warehouse yet. */
const TO_SHIP = [OrderStatus.PAID, OrderStatus.PROCESSING, OrderStatus.PACKED];

/** A warehouse's city must be one the address pickers offer, or nearness matching never finds it. */
function assertLocation(province?:string,city?:string) {
  if (province===undefined && city===undefined) return;
  if (!province || !city || !getCities(province).includes(city)) throw new BadRequestException('INVALID_WAREHOUSE_LOCATION');
}
/** Delivery cities, de-duplicated; each must be spelled as in the location list or it never matches an address. */
function cleanServiceCities(cities?:string[]) {
  if (cities===undefined) return undefined;
  const unique=[...new Set(cities.map(c=>c.trim()).filter(Boolean))];
  if (unique.some(c=>!ALL_CITIES.has(c))) throw new BadRequestException('INVALID_SERVICE_CITY');
  return unique;
}
function page<T>(items:T[],n:number,cursor:(item:T)=>string) {
  const hasMore=items.length>n;
  const visible=items.slice(0,n);
  return {items:visible,nextCursor:hasMore?cursor(visible[visible.length-1]):null};
}
function paged<T>(items:T[],total:number,pageNo:number,limit:number) {
  return {data:items,total,page:pageNo,limit,totalPages:Math.max(1,Math.ceil(total/limit))};
}

@Controller()
export class InventoryController {
  constructor(private readonly db:DataSource,private readonly service:InventoryService,private readonly access:AccessService,private readonly audit:AuditLogService) {}

  // Public and unauthenticated, so it is rate limited per client to keep it from being used to
  // probe stock in bulk. It answers yes/no per warehouse, never counts.
  @Public() @UseGuards(ThrottlerGuard) @Throttle({default:{ttl:60000,limit:30}})
  @Post('inventory/availability')
  availability(@Body() dto:AvailabilityDto) { return this.service.availability(dto.items,{city:dto.city,province:dto.province}); }

  /** Whether the shop runs with warehouses, and which one the opening balance would fill. */
  @Roles(Role.ADMIN) @Get('inventory/status')
  async status() {
    const [first]=await this.db.manager.find(Warehouse,{where:{active:true},order:{sortOrder:'ASC',id:'ASC'},take:1});
    return {enabled:inventoryEnabled(),defaultWarehouseId:first?.id ?? null,lowStockThreshold:LOW_STOCK_THRESHOLD};
  }

  @Roles(Role.ADMIN,Role.STAFF) @Get('warehouses')
  async warehouses(@CurrentUser() user:User) {
    const grants=await this.db.manager.findBy(UserPermissionGrant,{userId:user.id});
    const global=user.role===Role.ADMIN || grants.some(g=>g.permission==='orders.read' && !g.warehouseId);
    const ids=grants.flatMap(g=>g.warehouseId?[g.warehouseId]:[]);
    const rows=await this.db.manager.find(Warehouse,{where:global?{}:{id:In(ids)},order:{sortOrder:'ASC',id:'ASC'}});
    // One grouped query per figure instead of one per warehouse.
    const stats:{id:string;products:number;on_hand:number;reserved:number;to_ship:number}[]=rows.length?await this.db.query(
      `SELECT w.id,
              COALESCE(i.products,0)::int AS products, COALESCE(i.on_hand,0)::int AS on_hand,
              COALESCE(i.reserved,0)::int AS reserved, COALESCE(o.to_ship,0)::int AS to_ship
         FROM warehouses w
         LEFT JOIN (SELECT warehouse_id, COUNT(*) FILTER (WHERE on_hand > 0) AS products,
                           SUM(on_hand) AS on_hand, SUM(reserved) AS reserved
                      FROM warehouse_inventory GROUP BY warehouse_id) i ON i.warehouse_id = w.id
         LEFT JOIN (SELECT warehouse_id, COUNT(*) AS to_ship FROM orders
                     WHERE shipped_at IS NULL AND status::text = ANY($2::text[]) GROUP BY warehouse_id) o ON o.warehouse_id = w.id
        WHERE w.id = ANY($1::uuid[])`,
      [rows.map(r=>r.id),TO_SHIP]):[];
    const byId=new Map(stats.map(s=>[s.id,s]));
    return {items:rows.map(w=>{
      const s=byId.get(w.id);
      return {...w,products:s?.products ?? 0,onHand:s?.on_hand ?? 0,reserved:s?.reserved ?? 0,toShip:s?.to_ship ?? 0,
        permissions:user.role===Role.ADMIN?permissions:grants.filter(g=>g.warehouseId===w.id || (!g.warehouseId && g.permission==='orders.read')).map(g=>g.permission)};
    }),nextCursor:null};
  }
  @Roles(Role.ADMIN) @Post('warehouses')
  async create(@Body() dto:WarehouseDto) {
    assertLocation(dto.province,dto.city);
    const row=await this.db.manager.save(Warehouse,{...dto,serviceCities:cleanServiceCities(dto.serviceCities) ?? []});
    this.audit.record({action:'warehouse.create',entityType:'warehouse',entityId:row.id,entityLabel:row.name});
    if (inventoryEnabled()) void this.service.invalidateAllProducts();
    return row;
  }
  @Roles(Role.ADMIN) @Patch('warehouses/:w')
  async update(@Param('w',ParseUUIDPipe) w:string,@Body() dto:UpdateWarehouseDto) {
    const saved=await this.db.transaction(async m=>{
      const row=await m.findOne(Warehouse,{where:{id:w},lock:{mode:'pessimistic_write'}});
      if(!row) throw new NotFoundException();
      if(dto.province!==undefined || dto.city!==undefined) assertLocation(dto.province ?? row.province,dto.city ?? row.city);
      if(inventoryEnabled() && dto.active!==undefined && dto.active!==row.active && await m.existsBy(WarehouseInventory,{warehouseId:w,onHand:MoreThan(0)})) throw new BadRequestException('TRANSFER_STOCK_BEFORE_CHANGING_ACTIVITY');
      const serviceCities=cleanServiceCities(dto.serviceCities);
      const next=await m.save(Object.assign(row,dto,serviceCities?{serviceCities}:{}));
      this.audit.record({action:'warehouse.update',entityType:'warehouse',entityId:w,entityLabel:next.name,meta:{...dto}});
      return next;
    });
    // Product pages show warehouse names, cities and delivery areas.
    if (inventoryEnabled()) void this.service.invalidateAllProducts();
    return saved;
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

  /**
   * Every product with its stock in this warehouse, including products the warehouse has never
   * held (zero), so stock can be entered for them. Searchable by name/SKU, filterable by level.
   */
  @RequirePermission('inventory.read') @Get('warehouses/:w/inventory')
  async inventory(@Param('w',ParseUUIDPipe) w:string,@Query() q:InventoryListDto) {
    const params:unknown[]=[w];
    const where:string[]=[];
    const term=q.q?.trim();
    if (term) { params.push(`%${term}%`); where.push(`(p.name ILIKE $${params.length} OR p.sku ILIKE $${params.length})`); }
    const available='(COALESCE(i.on_hand,0) - COALESCE(i.reserved,0))';
    if (q.level==='low') where.push(`${available} BETWEEN 1 AND ${LOW_STOCK_THRESHOLD}`);
    if (q.level==='out') where.push(`${available} <= 0`);
    const from=`FROM products p LEFT JOIN warehouse_inventory i ON i.product_id = p.id AND i.warehouse_id = $1
      ${where.length?'WHERE '+where.join(' AND '):''}`;
    const [rows,[{total}]]=await Promise.all([
      this.db.query(
        `SELECT p.id AS "productId", p.name, p.sku, p.is_active AS "isActive",
                COALESCE(i.on_hand,0)::int AS "onHand", COALESCE(i.reserved,0)::int AS reserved,
                ${available}::int AS available, COALESCE(i.version,0)::int AS version
           ${from}
          ORDER BY (COALESCE(i.on_hand,0) > 0) DESC, p.name, p.id
          LIMIT ${q.limit} OFFSET ${(q.page-1)*q.limit}`,params),
      this.db.query(`SELECT COUNT(*)::int AS total ${from}`,params),
    ]);
    return paged(rows,total,q.page,q.limit);
  }

  /** One product in every warehouse, for the product form. */
  @RequirePermission('products.read') @Get('inventory/products/:productId')
  async productStock(@Param('productId',ParseUUIDPipe) productId:string) {
    return this.db.query(
      `SELECT w.id AS "warehouseId", w.name, w.city, w.active,
              COALESCE(i.on_hand,0)::int AS "onHand", COALESCE(i.reserved,0)::int AS reserved,
              (COALESCE(i.on_hand,0) - COALESCE(i.reserved,0))::int AS available, COALESCE(i.version,0)::int AS version
         FROM warehouses w LEFT JOIN warehouse_inventory i ON i.warehouse_id = w.id AND i.product_id = $1
        ORDER BY w.sort_order, w.id`,[productId]);
  }

  /** The warehouse's ledger, newest first, with the product, order and person behind each line. */
  @RequirePermission('inventory.read') @Get('warehouses/:w/movements')
  async movements(@Param('w',ParseUUIDPipe) w:string,@Query() q:MovementListDto) {
    const params:unknown[]=[w];
    if (q.productId) params.push(q.productId);
    const filter=`m.warehouse_id = $1${q.productId?' AND m.product_id = $2':''}`;
    const [rows,[{total}]]=await Promise.all([
      this.db.query(
        `SELECT m.id, m.type, m.on_hand_delta AS "onHandDelta", m.reserved_delta AS "reservedDelta", m.reason,
                m.created_at AS "createdAt", m.order_id AS "orderId", o.order_number AS "orderNumber",
                p.name AS "productName", NULLIF(concat_ws(' ', u.first_name, u.last_name), '') AS "actorName"
           FROM inventory_movements m
           JOIN products p ON p.id = m.product_id
           LEFT JOIN orders o ON o.id = m.order_id
           LEFT JOIN users u ON u.id = m.actor_id
          WHERE ${filter}
          ORDER BY m.created_at DESC, m.id DESC
          LIMIT ${q.limit} OFFSET ${(q.page-1)*q.limit}`,params),
      this.db.query(`SELECT COUNT(*)::int AS total FROM inventory_movements m WHERE ${filter}`,params),
    ]);
    return paged(rows,total,q.page,q.limit);
  }

  /** Paid orders of this warehouse that still have to be sent, oldest payment first. */
  @RequirePermission('fulfillment.read') @Get('warehouses/:w/to-ship')
  async toShip(@Param('w',ParseUUIDPipe) w:string,@Query() q:ToShipListDto) {
    const filter='o.warehouse_id = $1 AND o.shipped_at IS NULL AND o.status::text = ANY($2::text[])';
    const [rows,[{total}]]=await Promise.all([
      this.db.query(
        `SELECT o.id AS "orderId", o.order_number AS "orderNumber", o.status, o.paid_at AS "paidAt",
                o.shipping_method_label AS "shippingMethodLabel",
                NULLIF(concat_ws(' ', o.shipping_address->>'firstName', o.shipping_address->>'lastName'), '') AS "recipient",
                o.shipping_address->>'city' AS city,
                (SELECT json_agg(json_build_object('name', oi.product_name, 'quantity', oi.quantity) ORDER BY oi.product_name)
                   FROM order_items oi WHERE oi.order_id = o.id) AS items
           FROM orders o
          WHERE ${filter}
          ORDER BY o.paid_at NULLS LAST, o.id
          LIMIT ${q.limit} OFFSET ${(q.page-1)*q.limit}`,[w,TO_SHIP]),
      this.db.query(`SELECT COUNT(*)::int AS total FROM orders o WHERE ${filter}`,[w,TO_SHIP]),
    ]);
    return paged(rows,total,q.page,q.limit);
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
