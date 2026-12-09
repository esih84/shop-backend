import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToMany,
  JoinTable,
  Index,
} from "typeorm";
import { User } from "../../users/entities/user.entity";
// Type-only: a type named in a decorated signature cannot come from a value import while
// isolatedModules and emitDecoratorMetadata are both on.
import type { CrmColor } from "./crm-colors";

/**
 * A label an admin sticks on a customer by hand — «عمده‌فروش», «بدقول», «پرورش‌دهنده».
 *
 * The complement of an RFM segment: a segment is computed from the customer's own numbers and
 * cannot be overridden, while a tag carries knowledge only a human has.
 *
 * The many-to-many is declared HERE and not on `User` on purpose. `User` has no relation
 * decorators at all, and OrdersService.findById — shared by the admin route and the customer's
 * own `GET /orders/:id` — serializes the whole user object with no DTO. Owning the relation from
 * the tag side makes `relations: { user: { tags: true } }` impossible to write, so an internal
 * label can never reach the storefront by accident.
 */
@Entity("customer_tags")
export class CustomerTag {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  /** Persian display label, exactly as the admin typed it. */
  @Column()
  name: string;

  /**
   * `normalizePersian(name)` — the identity used for uniqueness. Without it «بد قول», «بدقول»
   * and «بدقول » would become three separate tags that look identical in the panel.
   */
  @Index({ unique: true })
  @Column({ name: "normalized_name" })
  normalizedName: string;

  @Column({ default: "gray" })
  color: CrmColor;

  /** Short explanation shown on the management page. */
  @Column({ type: "varchar", nullable: true })
  description?: string | null;

  /** Display order of the badges; lower comes first. */
  @Column({ name: "sort_order", type: "int", default: 0 })
  sortOrder: number;

  /**
   * An archived tag stops being offered in the picker but stays on the customers who already
   * carry it — history is not rewritten just because the label fell out of use.
   */
  @Column({ name: "is_active", default: true })
  isActive: boolean;

  @ManyToMany(() => User)
  @JoinTable({
    name: "customer_tag_links",
    joinColumn: {
      name: "tag_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "FK_customer_tag_links_tag",
    },
    inverseJoinColumn: {
      name: "user_id",
      referencedColumnName: "id",
      foreignKeyConstraintName: "FK_customer_tag_links_user",
    },
  })
  users?: User[];

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
