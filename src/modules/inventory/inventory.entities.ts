import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn, CreateDateColumn } from 'typeorm';

@Entity('warehouses')
export class Warehouse {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() name: string;
  @Column() city: string;
  @Column() province: string;
  @Column({default: true}) active: boolean;
  @Column({name:'sort_order', default: 0}) sortOrder: number;
  /** Cities this warehouse ships to; empty means every city (see servesCity). */
  @Column({name:'service_cities',type:'jsonb',default:()=>"'[]'::jsonb"}) serviceCities: string[];
}

/** Whether a warehouse ships to a city. An unknown city (no address yet) is not ruled out. */
export function servesCity(w:{serviceCities?:string[]|null},city?:string|null) {
  const cities=w.serviceCities ?? [];
  return !cities.length || !city || cities.includes(city);
}

@Entity('warehouse_inventory')
export class WarehouseInventory {
  @PrimaryColumn('uuid',{name:'warehouse_id'}) warehouseId: string;
  @PrimaryColumn('uuid',{name:'product_id'}) productId: string;
  @Column({name:'on_hand',default:0}) onHand: number;
  @Column({default:0}) reserved: number;
  @Column({default:0}) version: number;
  get available() { return this.onHand - this.reserved; }
}

@Entity('inventory_movements')
export class InventoryMovement {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid',{name:'warehouse_id'}) warehouseId: string;
  @Column('uuid',{name:'product_id'}) productId: string;
  @Column('uuid',{name:'operation_id'}) operationId: string;
  @Column('uuid',{name:'order_id', nullable:true}) orderId?: string;
  @Column('uuid',{name:'actor_id',nullable:true}) actorId?: string;
  @Column() type: string;
  @Column({name:'on_hand_delta'}) onHandDelta: number;
  @Column({name:'reserved_delta'}) reservedDelta: number;
  @Column({nullable:true}) reason?: string;
  @Column({nullable:true}) fingerprint?: string;
  @Column('jsonb',{nullable:true}) result?: Record<string,unknown>;
  @CreateDateColumn({name:'created_at',type:'timestamptz'}) createdAt: Date;
}

@Entity('user_permission_grants')
export class UserPermissionGrant {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid',{name:'user_id'}) userId: string;
  @Column() permission: string;
  @Column('uuid',{name:'warehouse_id',nullable:true}) warehouseId: string | null;
}
