import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { DataSource, EntityManager, In } from 'typeorm';
import { isUUID } from 'class-validator';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { OrderItem } from '../orders/entities/order-item.entity';
import { Product } from '../products/entities/product.entity';
import { User } from '../users/entities/user.entity';
import { ProductsService } from '../products/products.service';
import { AdjustmentDto, TransferDto } from './inventory.dto';
import { InventoryMovement, Warehouse, WarehouseInventory, servesCity } from './inventory.entities';
import { byNearness, holdInventoryMode, inventoryEnabled } from './inventory-mode';
import { findProvinceByCity } from '../locations/iran-locations';

type Line = {productId?:string; quantity:number};
function totals(lines: Line[]) {
  const sums = new Map<string,number>();
  for (const line of lines) {
    if (!line.productId || !Number.isSafeInteger(line.quantity) || line.quantity < 1) throw new BadRequestException('INVALID_ORDER_LINE');
    sums.set(line.productId,(sums.get(line.productId) ?? 0)+line.quantity);
  }
  return [...sums].sort(([a],[b]) => a.localeCompare(b));
}
function balance(row:WarehouseInventory) {
  return {productId:row.productId,warehouseId:row.warehouseId,onHand:row.onHand,reserved:row.reserved,available:row.available,version:row.version};
}
@Injectable()
export class InventoryService {
  constructor(private readonly db:DataSource,private readonly products:ProductsService) {}

  /**
   * Which active warehouses can send the whole cart, nearest to the destination first. For the
   * others it names the lines they are short of (names only, never counts). `recommendedId` is the
   * nearest one that can send everything, which checkout preselects.
   */
  async availability(lines:Line[],destination:{city?:string;province?:string}={}) {
    const quantities=totals(lines);
    if (!quantities.length) throw new BadRequestException('EMPTY_CART');
    // Checkout reads `enabled` to decide whether to ask for a warehouse at all; while it is off
    // the order is placed without one (and the backend would refuse one).
    if (!inventoryEnabled()) return {enabled:false,warehouses:[],recommendedId:null};
    const ids=quantities.map(([id])=>id);
    const [warehouses,rows,products]=await Promise.all([
      this.db.manager.find(Warehouse,{where:{active:true},order:{sortOrder:'ASC',id:'ASC'}}),
      this.db.manager.findBy(WarehouseInventory,{productId:In(ids)}),
      this.db.manager.find(Product,{where:{id:In(ids)},select:{id:true,name:true,isActive:true}})
    ]);
    const available=new Map(rows.map(r=>[r.warehouseId+':'+r.productId,r.available]));
    const byId=new Map(products.map(p=>[p.id,p]));
    const city=destination.city?.trim() || null;
    const province=destination.province?.trim() || (city ? findProvinceByCity(city) : undefined) || null;
    // A warehouse that does not ship to this city is left out altogether: the customer can
    // neither pick it nor be told to trim their cart for it.
    const result=byNearness(warehouses.filter(w=>servesCity(w,city)),city,province).map(({id,name,city,province})=>{
      const missing=quantities
        .filter(([p,n])=>!byId.get(p)?.isActive || (available.get(id+':'+p) ?? 0)<n)
        .map(([p])=>({productId:p,name:byId.get(p)?.name ?? ''}));
      const eligible=!missing.length;
      return {id,name,city,province,eligible,missing,reasonCode:eligible?null:'CANNOT_FULFILL_CART'};
    });
    return {enabled:true,warehouses:result,recommendedId:result.find(w=>w.eligible)?.id ?? null};
  }

  private async lockProduct(m:EntityManager,id:string) {
    const p=await m.findOne(Product,{where:{id},lock:{mode:'pessimistic_write'}});
    if (!p) throw new NotFoundException('PRODUCT_NOT_FOUND');
  }
  private async change(m:EntityManager, movement:Partial<InventoryMovement>, row:WarehouseInventory) {
    row.onHand+=movement.onHandDelta!;
    row.reserved+=movement.reservedDelta!;
    if (row.reserved<0 || row.onHand<row.reserved || row.onHand>2147483647) throw new ConflictException('INSUFFICIENT_AVAILABLE');
    row.version++;
    await m.save(row);
    const entry=await m.save(InventoryMovement,movement);
    if (inventoryEnabled()) {
      await m.query(`UPDATE products SET stock=(SELECT COALESCE(SUM(i.on_hand-i.reserved),0) FROM warehouse_inventory i JOIN warehouses w ON w.id=i.warehouse_id WHERE i.product_id=$1 AND w.active) WHERE id=$1`,[row.productId]);
    }
    return entry;
  }
  private async warehouse(m:EntityManager,id:string,active:boolean) {
    const w=await m.findOne(Warehouse,{where:{id},lock:{mode:'pessimistic_read'}});
    if (!w || (active && !w.active)) throw new ConflictException('WAREHOUSE_UNAVAILABLE');
    return w;
  }
  private async row(m:EntityManager,warehouseId:string,productId:string) {
    return await m.findOneBy(WarehouseInventory,{warehouseId,productId}) ??
      m.create(WarehouseInventory,{warehouseId,productId,onHand:0,reserved:0,version:0});
  }

  async orderChange(m:EntityManager,order:Order,type:'reserve'|'release'|'ship',actorId?:string,operationId:string=randomUUID()) {
    const w=await this.warehouse(m,order.warehouseId!,type==='reserve');
    if (type==='reserve' && !servesCity(w,order.shippingAddress?.city)) throw new ConflictException('WAREHOUSE_OUT_OF_AREA');
    const lines=await m.findBy(OrderItem,{orderId:order.id});
    for (const [productId,n] of totals(lines)) {
      await this.lockProduct(m,productId);
      const row=await this.row(m,w.id,productId);
      await this.change(m,{warehouseId:w.id,productId,orderId:order.id,type,actorId,operationId,
        onHandDelta:type==='ship'?-n:0,reservedDelta:type==='reserve'?n:-n},row);
    }
    return w;
  }
  async reserve(m:EntityManager,order:Order,warehouseId?:string|null) {
    // A warehouse sent while it is off (a checkout opened before the switch) is simply not used.
    if (!inventoryEnabled()) return;
    if (!warehouseId) throw new BadRequestException('WAREHOUSE_REQUIRED');
    order.warehouseId=warehouseId;
    const w=await this.orderChange(m,order,'reserve');
    order.warehouseLabel=w.name;
    order.warehouseCity=w.city;
    await m.update(Order,order.id,{warehouseId,warehouseLabel:w.name,warehouseCity:w.city});
  }

  /**
   * Moves an order's warehouse reservation by what an edit changed: a positive delta reserves
   * more, a negative one gives back. One `order_adjust` movement per product and edit
   * (`operationId` = the revision), so `reserved` always equals the order's current lines and a
   * later ship or release of those lines balances out exactly.
   */
  async adjustOrder(m:EntityManager,order:Order,deltas:{productId:string;delta:number}[],actorId:string,operationId:string) {
    const w=await this.warehouse(m,order.warehouseId!,deltas.some(d=>d.delta>0));
    const moves=deltas.filter(d=>d.delta!==0).sort((a,b)=>a.productId.localeCompare(b.productId));
    for (const {productId,delta} of moves) {
      await this.lockProduct(m,productId);
      const row=await this.row(m,w.id,productId);
      await this.change(m,{warehouseId:w.id,productId,orderId:order.id,type:'order_adjust',actorId,operationId,
        onHandDelta:0,reservedDelta:delta},row);
    }
  }

  async checkShipmentReplay(m:EntityManager,order:Order,actorId:string,shipment:{warehouseId:string;key:string;trackingCode?:string}) {
    if(!isUUID(shipment.key)) throw new BadRequestException('IDEMPOTENCY_KEY_REQUIRED');
    await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[actorId+':'+shipment.key]);
    const prior=await m.findOneBy(InventoryMovement,{actorId,operationId:shipment.key});
    if(!prior) return false;
    if(prior.orderId!==order.id || prior.type!=='ship' || (order.trackingCode??'')!==(shipment.trackingCode??'')) throw new ConflictException('IDEMPOTENCY_CONFLICT');
    return true;
  }
  /** Product pages cache the warehouse list; a renamed, (de)activated or re-scoped warehouse clears them. */
  async invalidateAllProducts() {
    const rows:{id:string}[]=await this.db.query('SELECT id FROM products');
    await this.products.invalidateProductsById(rows.map(r=>r.id));
  }

  async apply(user:User,w:string,dto:AdjustmentDto|TransferDto,key:string) {
    if (!isUUID(key)) throw new BadRequestException('IDEMPOTENCY_KEY_REQUIRED');
    const transfer='destinationWarehouseId' in dto;
    if (transfer && dto.destinationWarehouseId===w) throw new BadRequestException('IDENTICAL_WAREHOUSES');
    const signature=createHash('sha256').update(JSON.stringify([w,...Object.entries(dto).sort(([a],[b])=>a.localeCompare(b))])).digest('hex');
    const result=await this.db.transaction(async m=>{
      // While off the warehouses stay empty: switching on fills one of them from the site's stock.
      if (!(await holdInventoryMode(m))) throw new ConflictException('WAREHOUSE_INVENTORY_OFF');
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[user.id+':'+key]);
      const prior=await m.findOneBy(InventoryMovement,{actorId:user.id,operationId:key,fingerprint:signature});
      if (prior) return prior.result;
      if (await m.existsBy(InventoryMovement,{actorId:user.id,operationId:key})) throw new ConflictException('IDEMPOTENCY_CONFLICT');
      await this.lockProduct(m,dto.productId);
      const targets=transfer?[w,dto.destinationWarehouseId].sort():[w];
      for (const id of targets) await this.warehouse(m,id,false);
      const row=await this.row(m,w,dto.productId);
      if (!transfer && dto.mode==='set' && dto.expectedVersion!==row.version) throw new ConflictException('VERSION_CONFLICT');
      const delta=transfer?-dto.quantity:dto.mode==='set'?dto.quantity-row.onHand:dto.quantity;
      const base={productId:dto.productId,actorId:user.id,operationId:key,reason:dto.reason,reservedDelta:0};
      const entry=await this.change(m,{...base,type:transfer?'transfer_out':'adjust',warehouseId:w,onHandDelta:delta,fingerprint:signature},row);
      let destination:ReturnType<typeof balance>|undefined;
      if (transfer) {
        const to=await this.row(m,dto.destinationWarehouseId,dto.productId);
        await this.change(m,{...base,type:'transfer_in',warehouseId:to.warehouseId,onHandDelta:dto.quantity},to);
        destination=balance(to);
      }
      const result={operationId:key,...balance(row),destination};
      await m.update(InventoryMovement,entry.id,{result});
      return result;
    });
    await this.products.invalidateProductsById([dto.productId]);
    return result;
  }
}
