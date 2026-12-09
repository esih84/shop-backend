import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/** A field-level change: the value before and after the admin's edit. */
export interface AuditFieldChange {
  from?: unknown;
  to?: unknown;
  /** Set instead of from/to for long or secret fields whose value is not stored. */
  changed?: true;
}

export type AuditChanges = Record<string, AuditFieldChange>;

/**
 * One action an admin performed in the dashboard.
 *
 * The actor is snapshotted (name/phone) and `actor_id` carries no foreign key on purpose: the
 * log must stay readable after the account is removed, and an insert-only table with no FK
 * checks keeps the background batch write cheap.
 */
@Entity('admin_activity_logs')
@Index('IDX_admin_activity_logs_created_at', ['createdAt'])
@Index('IDX_admin_activity_logs_entity', ['entityType', 'entityId'])
@Index('IDX_admin_activity_logs_actor', ['actorId'])
@Index('IDX_admin_activity_logs_action', ['action'])
export class AdminActivityLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId: string | null;

  @Column({ name: 'actor_name', type: 'varchar', nullable: true })
  actorName: string | null;

  @Column({ name: 'actor_phone', type: 'varchar', nullable: true })
  actorPhone: string | null;

  /** e.g. `order.status_change`, `product.update`, or `coupons.update` for generic entries. */
  @Column({ type: 'varchar', length: 64 })
  action: string;

  @Column({ name: 'entity_type', type: 'varchar', length: 40 })
  entityType: string;

  @Column({ name: 'entity_id', type: 'varchar', nullable: true })
  entityId: string | null;

  /** Human-readable target: order number, product name, coupon code... */
  @Column({ name: 'entity_label', type: 'varchar', nullable: true })
  entityLabel: string | null;

  @Column({ type: 'jsonb', nullable: true })
  changes: AuditChanges | null;

  @Column({ type: 'jsonb', nullable: true })
  meta: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 8, nullable: true })
  method: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  path: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 255, nullable: true })
  userAgent: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
