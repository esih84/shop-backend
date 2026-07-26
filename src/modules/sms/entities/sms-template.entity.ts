import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { OrderStatus } from '../../orders/entities/order.entity';

/** The event that triggers this SMS template. */
export enum SmsEvent {
  /** After a successful order payment. */
  PURCHASE_PAID = 'purchase_paid',
  /** After an order status change (orderStatus specifies which status). */
  ORDER_STATUS = 'order_status',
  /** Base template for a promotional campaign. */
  PROMOTIONAL = 'promotional',
}

@Entity('sms_templates')
export class SmsTemplate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  /** SMS body with placeholders: {name} {pet} {orderNumber} {status} {amount} */
  @Column({ type: 'text' })
  body: string;

  @Index()
  @Column({ type: 'enum', enum: SmsEvent })
  event: SmsEvent;

  /** For event=order_status: which status triggers this SMS (empty = all statuses). */
  @Column({
    name: 'order_status',
    type: 'enum',
    enum: OrderStatus,
    nullable: true,
  })
  orderStatus?: OrderStatus;

  @Index()
  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
