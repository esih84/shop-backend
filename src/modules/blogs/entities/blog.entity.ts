import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  ManyToMany,
  JoinColumn,
  JoinTable,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
import { BlogCategory } from "./blog-category.entity";
import { BlogTag } from "./blog-tag.entity";

/**
 * A blog article. `content` is only the body fragment — title, hero image and
 * excerpt are rendered by the storefront page around it, and the SEO head is built
 * from the meta fields below (each one falls back to title/excerpt/featuredImage
 * when left empty).
 *
 * Publishing has no separate status column: a post is public when `isPublished`
 * is true AND `publishedAt` has passed. A future `publishedAt` is therefore a
 * scheduled post, and it goes live on its own without any cron job.
 */
@Entity("blogs")
export class Blog {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column()
  title: string;

  @Index()
  @Column({ unique: true })
  slug: string;

  @Column({ type: "text" })
  content: string;

  @Column({ type: "text", nullable: true })
  excerpt?: string | null;

  @Column({ name: "author_id", nullable: true })
  authorId?: string;

  @ManyToOne(() => User, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "author_id" })
  author?: User;

  @Column({ name: "featured_image", type: "varchar", nullable: true })
  featuredImage?: string | null;

  @Column({ name: "featured_image_alt", type: "varchar", nullable: true })
  featuredImageAlt?: string | null;

  @Column({ name: "published_at", nullable: true })
  publishedAt?: Date;

  @Column({ name: "is_published", default: false })
  isPublished: boolean;

  @Column({ name: "category_id", type: "uuid", nullable: true })
  categoryId?: string | null;

  @ManyToOne(() => BlogCategory, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({
    name: "category_id",
    foreignKeyConstraintName: "FK_blogs_category",
  })
  category?: BlogCategory | null;

  @ManyToMany(() => BlogTag)
  @JoinTable({
    name: "blog_tag_links",
    joinColumn: {
      name: "blog_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "FK_blog_tag_links_blog",
    },
    inverseJoinColumn: {
      name: "tag_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "FK_blog_tag_links_tag",
    },
  })
  tags?: BlogTag[];

  // --- SEO overrides (empty = derived from the fields above) ---

  @Column({ name: "meta_title", type: "varchar", nullable: true })
  metaTitle?: string | null;

  @Column({ name: "meta_description", type: "text", nullable: true })
  metaDescription?: string | null;

  /** Only drives the panel's SEO checklist; never rendered on the storefront. */
  @Column({ name: "focus_keyword", type: "varchar", nullable: true })
  focusKeyword?: string | null;

  @Column({ name: "canonical_url", type: "varchar", nullable: true })
  canonicalUrl?: string | null;

  @Column({ name: "og_image", type: "varchar", nullable: true })
  ogImage?: string | null;

  /** Keeps the post reachable but asks search engines not to index it. */
  @Column({ default: false })
  noindex: boolean;

  /** Minutes, computed from the body on every save. */
  @Column({ name: "reading_time", default: 0 })
  readingTime: number;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
