import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * One arrival on the storefront: a new session, or a new campaign/referrer mid-session.
 *
 * Owned by the attribution module and linked to nothing else by foreign key — `user_id` is a
 * plain uuid — so the table can move with the module into its own service. The id is minted in
 * the application, which lets the write be buffered without the request waiting on it.
 */
@Entity('visits')
@Index('IDX_visits_visitor_started', ['visitorId', 'startedAt'])
export class Visit {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ name: 'visitor_id', type: 'uuid' })
  visitorId: string;

  /** Filled when the visitor places an order, so their other devices' visits can be found. */
  @Index('IDX_visits_user_id')
  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId?: string | null;

  @Column({ type: 'varchar', length: 32 })
  channel: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  source?: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  medium?: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  campaign?: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  content?: string | null;

  @Column({ name: 'has_gclid', type: 'boolean', default: false })
  hasGclid: boolean;

  /** Host only ("torob.com"), never the full referring URL. */
  @Column({ name: 'referrer_host', type: 'varchar', length: 255, nullable: true })
  referrerHost?: string | null;

  @Column({ name: 'landing_path', type: 'varchar', length: 500, nullable: true })
  landingPath?: string | null;

  @Column({ type: 'varchar', length: 16, nullable: true })
  device?: string | null;

  @Index('IDX_visits_started_at')
  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt: Date;
}
