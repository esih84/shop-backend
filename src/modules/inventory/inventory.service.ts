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
import { InventoryMovement, Warehouse, WarehouseInventory } from './inventory.entities';
import { inventoryEnabled } from './inventory-mode';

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

  async availability(lines:Line[]) {
    const quantities=totals(lines);
    if (!quantities.length) throw new BadRequestException('EMPTY_CART');
    const ids=quantities.map(([id])=>id);
    const [warehouses,rows,active]=await Promise.all([
      this.db.manager.find(Warehouse,{where:{active:true},order:{sortOrder:'ASC',id:'ASC'}}),
      this.db.manager.findBy(WarehouseInventory,{productId:In(ids)}),
      this.db.manager.countBy(Product,{id:In(ids),isActive:true})
    ]);
    const available=new Map(rows.map(r=>[r.warehouseId+':'+r.productId,r.available]));
    return {warehouses:warehouses.map(({id,name,city})=>{
      const eligible=active===ids.length && quantities.every(([p,n])=>(available.get(id+':'+p) ?? 0)>=n);
      return {id,name,city,eligible,reasonCode:eligible?null:'CANNOT_FULFILL_CART'};
    })};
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
    if (!inventoryEnabled()) {
      if (warehouseId) throw new ConflictException('WAREHOUSE_CHECKOUT_DISABLED');
      return;
    }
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
  async apply(user:User,w:string,dto:AdjustmentDto|TransferDto,key:string) {
    if (!isUUID(key)) throw new BadRequestException('IDEMPOTENCY_KEY_REQUIRED');
    const transfer='destinationWarehouseId' in dto;
    if (transfer && dto.destinationWarehouseId===w) throw new BadRequestException('IDENTICAL_WAREHOUSES');
    const signature=createHash('sha256').update(JSON.stringify([w,...Object.entries(dto).sort(([a],[b])=>a.localeCompare(b))])).digest('hex');
    const result=await this.db.transaction(async m=>{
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
    if (inventoryEnabled()) await this.products.invalidateProductsById([dto.productId]);
    return result;
  }
}
