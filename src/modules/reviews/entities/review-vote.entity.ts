import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
  Unique,
  CreateDateColumn,
} from 'typeorm';
import { Review } from './review.entity';
import { User } from '../../users/entities/user.entity';

/**
 * "Was this review helpful?" — one vote per user per review. Voting the same way twice removes
 * the vote, voting the other way flips it (see ReviewsService.vote).
 *
 * Every constraint is named explicitly so the hand-written migration and the entity metadata
 * agree and `migration:check` stays clean.
 */
@Entity('review_votes')
@Unique('UQ_review_votes_review_user', ['reviewId', 'userId'])
export class ReviewVote {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_review_votes',
  })
  id: string;

  @Index('IDX_review_votes_review_id')
  @Column({ name: 'review_id' })
  reviewId: string;

  @ManyToOne(() => Review, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'review_id',
    foreignKeyConstraintName: 'FK_review_votes_review',
  })
  review: Review;

  @Index('IDX_review_votes_user_id')
  @Column({ name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'FK_review_votes_user',
  })
  user: User;

  @Column({ name: 'is_helpful' })
  isHelpful: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
