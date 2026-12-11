import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity('shipping_methods')
export class ShippingMethod {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Persian display label shown at checkout and on the order. */
  @Column()
  label: string;

  /** Stable machine key; this is what gets stored on the order. */
  @Index({ unique: true })
  @Column()
  slug: string;

  /** Short line under the label at checkout, e.g. «پس‌کرایه (هزینه هنگام تحویل)». */
  @Column({ nullable: true })
  description?: string;

  /** Whether the method is offered at checkout at all. */
  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  /**
   * Cities this method is offered in. An empty array means the method is
   * global (offered everywhere).
   */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  cities: string[];

  /**
   * When the selected city matches one of `cities`, hide the global methods.
   * This is what makes the Mashhad courier replace tipax/post rather than
   * being listed alongside them.
   */
  @Column({ name: 'replaces_global', default: false })
  replacesGlobal: boolean;

  /**
   * Warehouses this method can ship from. Empty means any. Only checked while warehouse inventory
   * is on: a Tehran courier is scoped to the Tehran warehouse, so a Tehran customer whose cart
   * ships from Mashhad is offered post/freight instead of a courier that cannot reach the stock.
   */
  @Column({ name: 'origin_warehouse_ids', type: 'jsonb', default: () => "'[]'::jsonb" })
  originWarehouseIds: string[];

  /**
   * Whether the customer must give a street address, plaque and postal code. Off for methods
   * where the customer collects the parcel themselves (e.g. a freight terminal), so only the
   * recipient name and province/city are asked for.
   */
  @Column({ name: 'requires_address', default: true })
  requiresAddress: boolean;

  @Column({ type: 'int', default: 0 })
  order: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
