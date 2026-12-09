import { Entity, Column, ManyToOne, JoinColumn, PrimaryColumn } from 'typeorm';
import { Collection } from './collection.entity';
import { Product } from '../../products/entities/product.entity';

/**
 * One product in a collection, with its place in the admin's ordering.
 *
 * Maps the existing `collection_products` join table as an explicit entity: TypeORM cannot add
 * columns to an implicit @ManyToMany table, and the list is ordered (the `order` column comes
 * from migration 1788500000000).
 */
@Entity('collection_products')
export class CollectionProduct {
  @PrimaryColumn({ name: 'collection_id', type: 'uuid' })
  collectionId: string;

  @PrimaryColumn({ name: 'product_id', type: 'uuid' })
  productId: string;

  @ManyToOne(() => Collection, (c) => c.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'collection_id' })
  collection: Collection;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  /** Position in the curated list (smaller = shown first). Derived from the admin's ordering. */
  @Column({ type: 'int', default: 0 })
  order: number;
}
