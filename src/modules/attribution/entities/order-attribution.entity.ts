import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * The attribution module's own copy of each order, built from the order events. The channel
 * reports read this table, never `orders`, so they keep working once the module is a separate
 * service. Every write is an upsert keyed by `order_id`, which makes replaying an event harmless.
 */
@Entity('order_attributions')
export class OrderAttribution {
  @PrimaryColumn({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Index('IDX_order_attributions_channel')
  @Column({ type: 'varchar', length: 32, nullable: true })
  channel?: string | null;

  @Column({ name: 'first_channel', type: 'varchar', length: 32, nullable: true })
  firstChannel?: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  campaign?: string | null;

  @Column({ name: 'credited_visit_id', type: 'uuid', nullable: true })
  creditedVisitId?: string | null;

  @Column({ name: 'first_visit_id', type: 'uuid', nullable: true })
  firstVisitId?: string | null;

  /** Final amount of the order (Toman), as on `orders.final_amount`. */
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 })
  amount: number;

  @Column({ name: 'is_first_purchase', type: 'boolean', default: false })
  isFirstPurchase: boolean;

  @Index('IDX_order_attributions_created_at')
  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Index('IDX_order_attributions_paid_at')
  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt?: Date | null;

  /** Set while the order is cancelled or refunded; such orders count as no revenue. */
  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true })
  voidedAt?: Date | null;
}
