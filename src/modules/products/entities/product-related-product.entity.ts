import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
  Unique,
} from 'typeorm';
import { Product } from './product.entity';

/**
 * A curated "buy together" link, picked by the admin for a specific product.
 *
 * Directional on purpose: A -> B does not imply B -> A, so the admin fully controls what is
 * suggested on each product. Modelled as an explicit entity rather than an implicit @ManyToMany
 * join table because the list is ordered and TypeORM cannot add columns to an implicit one.
 */
@Entity('product_related_products')
@Unique(['productId', 'relatedProductId'])
export class ProductRelatedProduct {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'product_id' })
  productId: string;

  @ManyToOne(() => Product, (p) => p.relatedLinks, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Index()
  @Column({ name: 'related_product_id' })
  relatedProductId: string;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'related_product_id' })
  relatedProduct: Product;

  /** Position in the curated list (smaller = shown first). Derived from the admin's ordering. */
  @Column({ type: 'int', default: 0 })
  order: number;
}
