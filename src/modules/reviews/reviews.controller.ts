import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { ReviewsService } from './reviews.service';
import {
  CreateReviewDto,
  ReviewQueryDto,
  SetReviewVisibilityDto,
  UpdateReviewDto,
  VoteReviewDto,
} from './dto/review.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { User } from '../users/entities/user.entity';

@ApiTags('reviews')
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Create a review (edits the existing one for the same product)',
  })
  create(@CurrentUser() user: User, @Body() dto: CreateReviewDto) {
    return this.reviewsService.create(user, dto);
  }

  @Get('admin/all')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List all reviews (admin)' })
  findAllAdmin(@Query('page') page = 1, @Query('limit') limit = 50) {
    return this.reviewsService.findAllForAdmin(Number(page), Number(limit));
  }

  // Static "product/..." segments must stay above the ":id" routes below.
  @Get('product/:productId')
  @Public()
  @ApiOperation({ summary: 'Get visible reviews for a product' })
  findByProduct(
    @Param('productId') productId: string,
    @Query() query: ReviewQueryDto,
  ) {
    return this.reviewsService.findByProduct(productId, query);
  }

  @Get('product/:productId/summary')
  @Public()
  @ApiOperation({ summary: 'Rating summary for a product' })
  getSummary(@Param('productId') productId: string) {
    return this.reviewsService.getSummary(productId);
  }

  @Get('product/:productId/mine')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: "The current user's own review for a product" })
  findMine(@Param('productId') productId: string, @CurrentUser() user: User) {
    return this.reviewsService.findMineForProduct(productId, user.id);
  }

  @Get('product/:productId/my-votes')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      "The current user's helpful votes on a product's reviews, as { reviewId: isHelpful }",
  })
  findMyVotes(@Param('productId') productId: string, @CurrentUser() user: User) {
    return this.reviewsService.findMyVotes(productId, user.id);
  }

  @Put(':id')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Edit your own review' })
  update(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() dto: UpdateReviewDto,
  ) {
    return this.reviewsService.update(id, user.id, dto);
  }

  @Post(':id/vote')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Vote a review helpful/not helpful (voting again clears the vote)',
  })
  vote(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() dto: VoteReviewDto,
  ) {
    return this.reviewsService.vote(id, user.id, dto.isHelpful);
  }

  @Put(':id/visibility')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Show or hide a review (admin)' })
  setVisibility(
    @Param('id') id: string,
    @Body() dto: SetReviewVisibilityDto,
  ) {
    return this.reviewsService.setVisibility(id, dto.isApproved);
  }

  @Delete(':id')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Delete a review' })
  remove(@Param('id') id: string, @CurrentUser() user: User) {
    return this.reviewsService.remove(id, user.id, user.role === Role.ADMIN);
  }
}
