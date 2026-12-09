import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from "typeorm";

@Entity("banners")
export class Banner {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column()
  title: string;

  @Column({ type: "text", nullable: true })
  description?: string;

  /**
   * Optional: a banner without a picture is drawn from its texts by storefronts that can
   * (the Jesima campaign board) and skipped by those that only show pictures.
   */
  @Column({ name: "image_url", type: "varchar", nullable: true })
  imageUrl: string | null;

  @Column({ name: "mobile_image_url", nullable: true })
  mobileImageUrl?: string;

  @Column({ nullable: true })
  link?: string;

  /** Button text on the banner; if empty, the button is not shown */
  @Column({ name: "button_text", nullable: true })
  buttonText?: string;

  @Column({ default: "home_main" })
  position: string;

  @Column({ default: 0 })
  order: number;

  @Column({ name: "is_active", default: true })
  isActive: boolean;

  @Column({ name: "start_date", nullable: true })
  startDate?: Date;

  @Column({ name: "end_date", nullable: true })
  endDate?: Date;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
