import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Order } from './order.entity';

@Entity('order_items')
export class OrderItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'order_id' })
  orderId: string;

  @ManyToOne(() => Order, (o) => o.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ name: 'product_id', nullable: true })
  productId?: string;

  @Column({ name: 'product_name' })
  productName: string;

  @Column({ type: 'int', default: 1 })
  quantity: number;

  @Column({ name: 'unit_price', type: 'decimal', precision: 12, scale: 2 })
  unitPrice: number;

  /**
   * Unit base price (without product discount) at the moment of order placement — snapshotted so
   * the order detail can show the previous price struck through. If there is no discount
   * it equals unitPrice. Nullable for old orders.
   */
  @Column({
    name: 'original_unit_price',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  originalUnitPrice?: number;

  @Column({ name: 'total_price', type: 'decimal', precision: 12, scale: 2 })
  totalPrice: number;

  /**
   * Product's featured image — not a database column; only when reading order details
   * (findById) it is filled from the product_images table and returned in the JSON response.
   */
  productImage?: string;
}
