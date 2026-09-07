import { Review } from './entities/review.entity';

/**
 * What the storefront is allowed to see about a review.
 *
 * The entity carries fields a public visitor has no business reading — `userId`, the whole
 * `user` relation (phone, RFM scores, lifetime spend), `isApproved`, `updatedAt`. Rather than
 * trusting every future query to remember that, every public endpoint goes through
 * `toPublicReview` and nothing else leaves the module.
 */
export interface PublicReview {
  id: string;
  rating: number;
  comment?: string;
  /** "I recommend it" / "I don't"; null when the reviewer skipped the question. */
  isRecommended: boolean | null;
  helpfulCount: number;
  notHelpfulCount: number;
  isVerifiedPurchase: boolean;
  /** Display name only — no id, so reviewers cannot be correlated across products. */
  authorName: string;
  createdAt: Date;
}

/** The author's own review also tells them whether an admin has hidden it. */
export interface OwnReview extends PublicReview {
  isApproved: boolean;
}

/** All a vote returns: the fresh counters for the review that was voted on. */
export interface ReviewVoteResult {
  id: string;
  helpfulCount: number;
  notHelpfulCount: number;
}

/** Falls back to a neutral label when the profile has no name yet. */
function authorName(review: Review): string {
  const full = `${review.user?.firstName ?? ''} ${
    review.user?.lastName ?? ''
  }`.trim();
  return full || 'کاربر پت‌شاپ';
}

export function toPublicReview(review: Review): PublicReview {
  return {
    id: review.id,
    rating: review.rating,
    comment: review.comment,
    isRecommended: review.isRecommended ?? null,
    helpfulCount: review.helpfulCount,
    notHelpfulCount: review.notHelpfulCount,
    isVerifiedPurchase: review.isVerifiedPurchase ?? false,
    authorName: authorName(review),
    createdAt: review.createdAt,
  };
}

export function toOwnReview(review: Review): OwnReview {
  return { ...toPublicReview(review), isApproved: review.isApproved };
}
