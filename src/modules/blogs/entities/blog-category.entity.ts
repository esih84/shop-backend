import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";

/**
 * Blog-only category, kept apart from product categories: articles are grouped
 * by topic (training, nutrition, health), which rarely maps onto the catalogue tree.
 * Flat on purpose — one level is enough for a blog and keeps the storefront filter simple.
 */
@Entity("blog_categories")
export class BlogCategory {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column()
  name: string;

  @Index()
  @Column({ unique: true })
  slug: string;

  @Column({ type: "text", nullable: true })
  description?: string;

  @Column({ default: 0 })
  order: number;

  @Column({ name: "is_active", default: true })
  isActive: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
