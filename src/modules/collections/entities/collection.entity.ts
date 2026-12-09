import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { CollectionProduct } from './collection-product.entity';

/**
 * An admin-curated product list. With `showOnHome` it becomes one strip on the storefront home
 * page (like the offers strip), and every active collection has its own page at
 * `/collections/<slug>`.
 */
@Entity('collections')
@Index('uq_collections_related_default', ['isRelatedDefault'], { unique: true, where: 'is_related_default = true' })
export class Collection {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Index()
  @Column({ unique: true })
  slug: string;

  /** Small line above the title on the home strip (e.g. «انتخاب هفته»). Empty = no line. */
  @Column({ type: 'varchar', nullable: true })
  subtitle?: string | null;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({ name: 'image_url', nullable: true })
  imageUrl?: string;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  /** Shown as a strip on the home page (only while it is also active). */
  @Column({ name: 'show_on_home', default: false })
  showOnHome: boolean;

  @Column({ name: 'is_related_default', default: false })
  isRelatedDefault: boolean;

  /** Order among the home strips (smaller = higher on the page). */
  @Column({ name: 'home_order', type: 'int', default: 0 })
  homeOrder: number;

  /** Text of the strip's "see all" link. Empty = the site-wide «مشاهده همه». */
  @Column({ name: 'view_all_label', type: 'varchar', nullable: true })
  viewAllLabel?: string | null;

  @OneToMany(() => CollectionProduct, (item) => item.collection)
  items: CollectionProduct[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
