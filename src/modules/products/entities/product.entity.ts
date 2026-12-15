import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  ManyToMany,
  JoinTable,
  OneToMany,
  JoinColumn,
  Index,
} from 'typeorm';
import { Category } from '../../categories/entities/category.entity';
import { Brand } from '../../brands/entities/brand.entity';
import { ProductImage } from './product-image.entity';
import { ProductAttribute } from './product-attribute.entity';
import { Discount } from './discount.entity';
import { ProductRelatedProduct } from './product-related-product.entity';
import { Review } from '../../reviews/entities/review.entity';

@Entity('products')
export class Product {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  name: string;

  @Index()
  @Column({ unique: true })
  slug: string;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  @Column({
    name: 'base_price',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: 0,
  })
  basePrice: number;

  /**
   * Purchase (cost) price — what the shop paid for one unit. Optional: most of the
   * existing catalogue has no recorded cost, and "unknown" must stay distinguishable
   * from "free". `select: false` is the safety net: the public product endpoints return
   * raw entities, so leaving this out of every default read is what keeps it off the
   * storefront. Admin reads opt back in with an explicit `addSelect`.
   */
  @Column({
    name: 'purchase_price',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
    select: false,
  })
  purchasePrice?: number | null;

  @Column({ type: 'int', default: 0 })
  stock: number;

  @Index()
  @Column({ type: 'varchar', unique: true, nullable: true })
  sku?: string | null;

  @Index()
  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  /** Manual display order (larger number = higher). For pinning specific products. */
  @Index()
  @Column({ name: 'display_order', type: 'int', default: 0 })
  displayOrder: number;

  @Index()
  @Column({ name: 'category_id', nullable: true })
  categoryId?: string;

  @ManyToOne(() => Category, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'category_id' })
  category?: Category;

  /** Product brand (each product has at most one brand). */
  @Index()
  @Column({ name: 'brand_id', type: 'uuid', nullable: true })
  brandId?: string | null;

  @ManyToOne(() => Brand, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'brand_id' })
  brand?: Brand;

  /**
   * Product categories (multi-valued). A product can belong to multiple categories.
   * The `category`/`categoryId` above is still the "primary" category (for breadcrumb/compatibility)
   * and is usually the first member of this set.
   */
  @ManyToMany(() => Category, { cascade: false })
  @JoinTable({
    name: 'product_categories',
    joinColumn: { name: 'product_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'category_id', referencedColumnName: 'id' },
  })
  categories: Category[];

  @OneToMany(() => ProductImage, (i) => i.product, { cascade: true })
  images: ProductImage[];

  @OneToMany(() => ProductAttribute, (a) => a.product, { cascade: true })
  attributes: ProductAttribute[];

  @OneToMany(() => Discount, (d) => d.product, { cascade: true })
  discounts: Discount[];

  @OneToMany(() => Review, (r) => r.product)
  reviews: Review[];

  /**
   * Curated related products ("خرید رو کامل‌تر کن"), ordered by `order`. Not cascaded — the
   * service replaces the whole set explicitly (see `syncRelatedProducts`).
   */
  @OneToMany(() => ProductRelatedProduct, (r) => r.product)
  relatedLinks: ProductRelatedProduct[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  /**
   * Not a column: filled on the public product page while warehouse inventory is on, with every
   * active warehouse and a stock level (never the exact count, except "only N left").
   */
  warehouses?: ProductWarehouseStock[];
}

export interface ProductWarehouseStock {
  id: string;
  name: string;
  city: string;
  province: string;
  /** Cities it ships to; empty = every city. */
  serviceCities: string[];
  level: 'in_stock' | 'low' | 'out';
  count?: number;
}
