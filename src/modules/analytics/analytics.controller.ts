import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AnalyticsService } from './analytics.service';
import {
  AnalyticsRangeDto,
  TopProfitProductsDto,
} from './dto/analytics-range.dto';
import { Roles, Role } from '../../common/decorators/roles.decorator';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

@ApiTags('analytics')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('top-products')
  getTopProducts(@Query('limit') limit = 10) {
    return this.analyticsService.getTopProducts(limit);
  }

  @Get('sales')
  getSalesSummary(@Query() query: AnalyticsRangeDto) {
    const from = query.from ?? new Date(Date.now() - THIRTY_DAYS_MS);
    const to = query.to ?? new Date();
    return this.analyticsService.getSalesSummary(from, to);
  }

  @Get('summary')
  @ApiOperation({
    summary: 'Revenue, order and customer totals for a period (all time when no range is given)',
  })
  getSummary(@Query() query: AnalyticsRangeDto) {
    return this.analyticsService.getSummary(query.from, query.to);
  }

  @Get('top-profit-products')
  @ApiOperation({
    summary:
      'Most profitable products of a period, over the fully-costed paid orders only',
  })
  getTopProfitProducts(@Query() query: TopProfitProductsDto) {
    return this.analyticsService.getTopProfitProducts(
      query.from,
      query.to,
      query.limit ?? 10,
    );
  }

  @Get('timeseries')
  @ApiOperation({
    summary: 'The same totals broken down per Tehran day, zero-filled across the range',
  })
  getTimeseries(@Query() query: AnalyticsRangeDto) {
    const from = query.from ?? new Date(Date.now() - THIRTY_DAYS_MS);
    const to = query.to ?? new Date();
    return this.analyticsService.getTimeseries(from, to);
  }
}
