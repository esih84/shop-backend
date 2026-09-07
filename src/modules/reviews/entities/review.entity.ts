import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
  Unique,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';
import { User } from '../../users/entities/user.entity';

/**
 * A product review. One per (product, user) — a second submission edits the first.
 *
 * Reviews are published immediately; `isApproved` is a visibility flag an admin can turn OFF
 * to hide an abusive review, not a gate a new review has to pass first.
 */
@Entity('reviews')
@Unique('UQ_reviews_product_user', ['productId', 'userId'])
export class Review {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'product_id' })
  productId: string;

  @ManyToOne(() => Product, (p) => p.reviews, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Index()
  @Column({ name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'int' })
  rating: number;

  @Column({ type: 'text', nullable: true })
  comment?: string;

  /** Whether the review is publicly visible. Defaults to true; admins flip it to hide a review. */
  @Column({ name: 'is_approved', default: true })
  isApproved: boolean;

  /** "I recommend / don't recommend this product". Null when the reviewer skipped the question. */
  @Column({ name: 'is_recommended', type: 'boolean', nullable: true })
  isRecommended?: boolean | null;

  /** Denormalised vote counters, kept in sync with `review_votes` inside a transaction. */
  @Column({ name: 'helpful_count', type: 'int', default: 0 })
  helpfulCount: number;

  @Column({ name: 'not_helpful_count', type: 'int', default: 0 })
  notHelpfulCount: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  /**
   * Not a database column: computed per request from the reviewer's paid orders so it can never
   * go stale. Same pattern as `OrderItem.productImage`.
   */
  isVerifiedPurchase?: boolean;
}
