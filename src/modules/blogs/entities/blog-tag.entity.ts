import { Entity, PrimaryGeneratedColumn, Column, Index } from "typeorm";

/**
 * Free-form article tag. Tags are created on the fly from the editor (by name),
 * so the slug is the identity: the same name typed twice resolves to one row.
 */
@Entity("blog_tags")
export class BlogTag {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column()
  name: string;

  @Index()
  @Column({ unique: true })
  slug: string;
}
