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
  /** The payment link of an order an admin placed for the customer. */
  PAYMENT_LINK = 'payment_link',
  /** The shop changed the lines of the customer's order. */
  ORDER_EDITED = 'order_edited',
}

/** Order/user field that can be mapped onto a Kavenegar Lookup token slot. */
export enum TokenField {
  FIRST_NAME = 'firstName',
  FULL_NAME = 'fullName',
  PET_NAME = 'petName',
  ORDER_NUMBER = 'orderNumber',
  AMOUNT = 'amount',
  STATUS_LABEL = 'statusLabel',
  /**
   * Code of the order's payment link. Only the code — a Lookup token cannot carry a URL, so the
   * `petmeal.ir/p/` part lives in the approved Kavenegar template text.
   */
  PAYMENT_CODE = 'paymentCode',
}

/** Which field feeds each Kavenegar Lookup token slot (empty slots are not sent). */
export interface TokenMap {
  token?: TokenField;
  token2?: TokenField;
  token3?: TokenField;
  token10?: TokenField;
  token20?: TokenField;
}

@Entity('sms_templates')
export class SmsTemplate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ nullable: true })
  name?: string;

  /**
   * Legacy free-text body (still used by promotional templates and for the log preview).
   * Transactional templates now send via Kavenegar Lookup and use `tokenMap` instead.
   */
  @Column({ type: 'text', nullable: true })
  body?: string;

  /** For Lookup templates: which order/user field feeds each token slot. */
  @Column({ name: 'token_map', type: 'jsonb', nullable: true })
  tokenMap?: TokenMap;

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
