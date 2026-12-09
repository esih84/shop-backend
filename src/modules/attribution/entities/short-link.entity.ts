import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * A short storefront link (`/l/<code>`) that redirects to a page with its UTM tags attached —
 * for SMS, where every character costs, and for printed QR codes.
 */
@Entity('short_links')
export class ShortLink {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('IDX_short_links_code', { unique: true })
  @Column({ type: 'varchar', length: 16 })
  code: string;

  /** Storefront path the link opens, always starting with a single "/". */
  @Column({ name: 'target_path', type: 'varchar', length: 500 })
  targetPath: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  source?: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  medium?: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  campaign?: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  content?: string | null;

  @Column({ type: 'int', default: 0 })
  clicks: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  /** The admin who made the link. A plain uuid: no foreign key out of this module. */
  @Column({ name: 'created_by_id', type: 'uuid', nullable: true })
  createdById?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
