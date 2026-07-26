import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

/** Slugs of the built-in (system) reasons the code references directly. */
export const CANCELLATION_REASON_SLUGS = {
  NON_PAYMENT: 'non-payment',
  PRODUCT_UNAVAILABLE: 'product-unavailable',
} as const;

@Entity('cancellation_reasons')
export class CancellationReason {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Persian display label shown in the dashboard and order detail. */
  @Column()
  label: string;

  /** Stable machine key. Set for system reasons; auto-generated for admin-created ones. */
  @Index({ unique: true })
  @Column({ nullable: true })
  slug?: string;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  /** Built-in reasons cannot be deleted (the cancel flow references them by slug). */
  @Column({ name: 'is_system', default: false })
  isSystem: boolean;

  @Column({ type: 'int', default: 0 })
  order: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
