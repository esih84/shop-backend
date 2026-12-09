import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";
import { Review } from "./entities/review.entity";
import { ReviewVote } from "./entities/review-vote.entity";
import {
  CreateReviewDto,
  ReviewQueryDto,
  ReviewSort,
  UpdateReviewDto,
} from "./dto/review.dto";
import { User } from "../users/entities/user.entity";
import { Product } from "../products/entities/product.entity";
import { OrderItem } from "../orders/entities/order-item.entity";
import { OrderStatus } from "../orders/entities/order.entity";
import { paginated } from "../../common/dto/paginated-result";
import { AuditLogService } from "../audit-log/audit-log.service";
import {
  toOwnReview,
  toPublicReview,
  type OwnReview,
  type ReviewVoteResult,
} from "./review-response";

/** Rating buckets, always present in a summary so the bar chart never has holes. */
export type RatingBreakdown = Record<1 | 2 | 3 | 4 | 5, number>;

export interface ReviewSummary {
  average: number;
  count: number;
  breakdown: RatingBreakdown;
  /** Percentage of reviewers who answered "I recommend it", or null if nobody answered. */
  recommendedPercentage: number | null;
}

/**
 * Order states that prove the customer actually received (or at least paid for) the product.
 * `awaitingpayment` and `cancelled`/`refunded` deliberately do not count.
 */
const PURCHASED_STATUSES = [
  OrderStatus.PAID,
  OrderStatus.PROCESSING,
  OrderStatus.PACKED,
  OrderStatus.SHIPPED,
  OrderStatus.DELIVERED,
];

/**
 * The only reviewer fields the storefront is allowed to see. Loading the whole `user` relation
 * would ship the phone number, RFM scores and lifetime spend to an unauthenticated visitor.
 */
const PUBLIC_AUTHOR_FIELDS = ["u.id", "u.firstName", "u.lastName"];

@Injectable()
export class ReviewsService {
  constructor(
    @InjectRepository(Review)
    private readonly reviewRepository: Repository<Review>,
    @InjectRepository(ReviewVote)
    private readonly voteRepository: Repository<ReviewVote>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(OrderItem)
    private readonly orderItemRepository: Repository<OrderItem>,
    private readonly dataSource: DataSource,
    private readonly auditLog: AuditLogService,
  ) {}

  /**
   * Creates the user's review, or edits it if they already reviewed this product.
   * One review per (product, user) is enforced by a unique constraint; going through this
   * branch means the user never sees a duplicate-key error.
   */
  async create(user: User, dto: CreateReviewDto): Promise<OwnReview> {
    const product = await this.productRepository.findOne({
      where: { id: dto.productId },
      select: { id: true },
    });
    if (!product) throw new NotFoundException("محصول یافت نشد");

    const existing = await this.reviewRepository.findOne({
      where: { productId: dto.productId, userId: user.id },
    });
    if (existing) {
      return this.update(existing.id, user.id, {
        rating: dto.rating,
        comment: dto.comment,
        isRecommended: dto.isRecommended,
      });
    }

    const review = this.reviewRepository.create({
      productId: dto.productId,
      userId: user.id,
      rating: dto.rating,
      comment: dto.comment,
      isRecommended: dto.isRecommended ?? null,
    });
    const saved = await this.reviewRepository.save(review);
    // The author is the caller, so the name does not need a second round trip.
    saved.user = user;
    return toOwnReview(saved);
  }

  /** Edits a review. Only the author may edit; admins can hide or delete but not rewrite. */
  async update(
    id: string,
    userId: string,
    dto: UpdateReviewDto,
  ): Promise<OwnReview> {
    const review = await this.reviewRepository
      .createQueryBuilder("r")
      .leftJoin("r.user", "u")
      .addSelect(PUBLIC_AUTHOR_FIELDS)
      .where("r.id = :id", { id })
      .getOne();
    if (!review) throw new NotFoundException("دیدگاه یافت نشد");
    if (review.userId !== userId) throw new ForbiddenException();

    if (dto.rating !== undefined) review.rating = dto.rating;
    if (dto.comment !== undefined) review.comment = dto.comment;
    if (dto.isRecommended !== undefined)
      review.isRecommended = dto.isRecommended;

    return toOwnReview(await this.reviewRepository.save(review));
  }

  async findByProduct(productId: string, query: ReviewQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const qb = this.reviewRepository
      .createQueryBuilder("r")
      .leftJoin("r.user", "u")
      .addSelect(PUBLIC_AUTHOR_FIELDS)
      .where("r.productId = :productId AND r.isApproved = true", { productId })
      .skip((page - 1) * limit)
      .take(limit);

    for (const [column, direction] of this.orderFor(query.sort ?? "newest")) {
      qb.addOrderBy(column, direction);
    }

    const [reviews, total] = await qb.getManyAndCount();
    await this.markVerifiedPurchases(productId, reviews);
    return paginated(reviews.map(toPublicReview), total, page, limit);
  }

  /** List of all reviews (admin) */
  async findAllForAdmin(page = 1, limit = 50) {
    const [reviews, total] = await this.reviewRepository.findAndCount({
      relations: { user: true, product: true },
      order: { createdAt: "DESC" },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(reviews, total, page, limit);
  }

  /**
   * The current user's own review for a product — returned even when an admin hid it, so the
   * form can offer to edit it instead of silently creating a second one.
   */
  async findMineForProduct(
    productId: string,
    userId: string,
  ): Promise<OwnReview | null> {
    const review = await this.reviewRepository
      .createQueryBuilder("r")
      .leftJoin("r.user", "u")
      .addSelect(PUBLIC_AUTHOR_FIELDS)
      .where("r.productId = :productId AND r.userId = :userId", {
        productId,
        userId,
      })
      .getOne();
    if (!review) return null;

    await this.markVerifiedPurchases(productId, [review]);
    return toOwnReview(review);
  }

  /** The current user's votes on a product's reviews, as `{ [reviewId]: isHelpful }`. */
  async findMyVotes(
    productId: string,
    userId: string,
  ): Promise<Record<string, boolean>> {
    const votes = await this.voteRepository
      .createQueryBuilder("v")
      .innerJoin("reviews", "r", "r.id = v.review_id")
      .where("v.user_id = :userId AND r.product_id = :productId", {
        userId,
        productId,
      })
      .select("v.reviewId", "review_id")
      .addSelect("v.isHelpful", "is_helpful")
      .getRawMany<{ review_id: string; is_helpful: boolean }>();

    return Object.fromEntries(votes.map((v) => [v.review_id, v.is_helpful]));
  }

  async getSummary(productId: string): Promise<ReviewSummary> {
    const rows = await this.reviewRepository
      .createQueryBuilder("r")
      .select("r.rating", "rating")
      .addSelect("COUNT(*)", "count")
      .where("r.productId = :productId AND r.isApproved = true", { productId })
      .groupBy("r.rating")
      .getRawMany<{ rating: number; count: string }>();

    const breakdown: RatingBreakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let count = 0;
    let sum = 0;
    for (const row of rows) {
      const rating = Number(row.rating) as 1 | 2 | 3 | 4 | 5;
      const n = parseInt(row.count, 10) || 0;
      if (rating >= 1 && rating <= 5) breakdown[rating] = n;
      count += n;
      sum += rating * n;
    }

    const recommendationRows = await this.reviewRepository
      .createQueryBuilder("r")
      .select("r.isRecommended", "is_recommended")
      .addSelect("COUNT(*)", "count")
      .where(
        "r.productId = :productId AND r.isApproved = true AND r.isRecommended IS NOT NULL",
        { productId },
      )
      .groupBy("r.isRecommended")
      .getRawMany<{ is_recommended: boolean; count: string }>();

    let answered = 0;
    let recommended = 0;
    for (const row of recommendationRows) {
      const n = parseInt(row.count, 10) || 0;
      answered += n;
      if (row.is_recommended) recommended += n;
    }

    return {
      average: count > 0 ? sum / count : 0,
      count,
      breakdown,
      recommendedPercentage:
        answered > 0 ? Math.round((recommended / answered) * 100) : null,
    };
  }

  /**
   * Toggles a helpful/not-helpful vote and keeps the denormalised counters in step.
   * Voting the same way twice clears the vote; voting the other way flips it.
   */
  async vote(
    reviewId: string,
    userId: string,
    isHelpful: boolean,
  ): Promise<ReviewVoteResult> {
    return this.dataSource.transaction(async (manager) => {
      const review = await manager.findOne(Review, { where: { id: reviewId } });
      if (!review) throw new NotFoundException("دیدگاه یافت نشد");

      const existing = await manager.findOne(ReviewVote, {
        where: { reviewId, userId },
      });

      if (existing && existing.isHelpful === isHelpful) {
        await manager.remove(existing);
        this.applyVoteDelta(review, isHelpful, -1);
      } else if (existing) {
        this.applyVoteDelta(review, existing.isHelpful, -1);
        existing.isHelpful = isHelpful;
        await manager.save(existing);
        this.applyVoteDelta(review, isHelpful, 1);
      } else {
        await manager.save(
          manager.create(ReviewVote, { reviewId, userId, isHelpful }),
        );
        this.applyVoteDelta(review, isHelpful, 1);
      }

      const saved = await manager.save(review);
      // Only the counters the caller needs to reconcile its optimistic update.
      return {
        id: saved.id,
        helpfulCount: saved.helpfulCount,
        notHelpfulCount: saved.notHelpfulCount,
      };
    });
  }

  /** Shows or hides a review (admin). Replaces the old one-way `approve`. */
  async setVisibility(id: string, isApproved: boolean): Promise<Review> {
    const review = await this.reviewRepository.findOne({ where: { id } });
    if (!review) throw new NotFoundException("دیدگاه یافت نشد");
    review.isApproved = isApproved;
    return this.reviewRepository.save(review);
  }

  async remove(id: string, userId: string, isAdmin: boolean): Promise<void> {
    const review = await this.reviewRepository.findOne({ where: { id } });
    if (!review) throw new NotFoundException("دیدگاه یافت نشد");
    if (!isAdmin && review.userId !== userId) throw new ForbiddenException();
    await this.reviewRepository.remove(review);
    // DELETE /reviews/:id is shared with the review's author, so the generic admin log does not
    // cover it; an admin removing someone else's review is logged here.
    if (isAdmin && review.userId !== userId) {
      this.auditLog.record({
        action: "review.delete",
        entityType: "review",
        entityId: id,
        entityLabel: review.comment?.slice(0, 80) || null,
        meta: {
          productId: review.productId,
          authorId: review.userId,
          rating: review.rating,
        },
      });
    }
  }

  /** Sort columns for the QueryBuilder, always ending with a deterministic tiebreak. */
  private orderFor(sort: ReviewSort): [string, "ASC" | "DESC"][] {
    switch (sort) {
      case "helpful":
        return [
          ["r.helpfulCount", "DESC"],
          ["r.createdAt", "DESC"],
        ];
      case "highest":
        return [
          ["r.rating", "DESC"],
          ["r.createdAt", "DESC"],
        ];
      case "lowest":
        return [
          ["r.rating", "ASC"],
          ["r.createdAt", "DESC"],
        ];
      default:
        return [["r.createdAt", "DESC"]];
    }
  }

  private applyVoteDelta(review: Review, isHelpful: boolean, delta: number) {
    if (isHelpful) {
      review.helpfulCount = Math.max(0, review.helpfulCount + delta);
    } else {
      review.notHelpfulCount = Math.max(0, review.notHelpfulCount + delta);
    }
  }

  /**
   * Flags reviewers who actually bought this product, in one query for the whole page.
   * Derived rather than stored so it can never drift from the order history.
   */
  private async markVerifiedPurchases(productId: string, reviews: Review[]) {
    if (reviews.length === 0) return;

    const authorIds = [...new Set(reviews.map((r) => r.userId))];
    const buyers = await this.orderItemRepository
      .createQueryBuilder("oi")
      .innerJoin("oi.order", "o")
      .where("oi.productId = :productId", { productId })
      .andWhere("o.userId IN (:...authorIds)", { authorIds })
      .andWhere("o.status IN (:...statuses)", { statuses: PURCHASED_STATUSES })
      .select("DISTINCT o.user_id", "user_id")
      .getRawMany<{ user_id: string }>();

    const buyerIds = new Set(buyers.map((b) => b.user_id));
    for (const review of reviews) {
      review.isVerifiedPurchase = buyerIds.has(review.userId);
    }
  }
}
