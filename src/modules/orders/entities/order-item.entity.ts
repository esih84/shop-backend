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

  /**
   * Unit purchase (cost) price snapshotted at order time, so the profit of a past order
   * never moves when the product's cost is later corrected. Null when the product had no
   * recorded cost, and on every order placed before this column existed — those lines are
   * excluded from profit rather than guessed. `select: false` keeps it out of the customer
   * facing order responses; only the admin paths select it explicitly.
   */
  @Column({
    name: 'unit_purchase_price',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
    select: false,
  })
  unitPurchasePrice?: number | null;

  @Column({ name: 'total_price', type: 'decimal', precision: 12, scale: 2 })
  totalPrice: number;

  /**
   * Product's featured image — not a database column; only when reading order details
   * (findById) it is filled from the product_images table and returned in the JSON response.
   */
  productImage?: string;

  /**
   * Profit of this line — not database columns; attached only on the admin order paths
   * (see `OrdersService.attachProfit`). Null when the line has no cost snapshot.
   */
  unitProfit?: number | null;
  totalProfit?: number | null;
}
