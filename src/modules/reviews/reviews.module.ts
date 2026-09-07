import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';
import { Review } from './entities/review.entity';
import { ReviewVote } from './entities/review-vote.entity';
import { Product } from '../products/entities/product.entity';
import { OrderItem } from '../orders/entities/order-item.entity';

@Module({
  // Product is needed to reject reviews on a missing product, OrderItem to derive the
  // "verified purchase" badge. Only the repositories are pulled in — no module cycle.
  imports: [TypeOrmModule.forFeature([Review, ReviewVote, Product, OrderItem])],
  controllers: [ReviewsController],
  providers: [ReviewsService],
  exports: [ReviewsService],
})
export class ReviewsModule {}
