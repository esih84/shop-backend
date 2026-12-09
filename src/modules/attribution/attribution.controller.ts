import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { VisitsService } from './visits.service';
import { OrderAttributionsService } from './order-attributions.service';
import { ShortLinksService } from './short-links.service';
import {
  AttributionRangeDto,
  CreateShortLinkDto,
  ListShortLinksDto,
  RecordVisitDto,
  UpdateShortLinkDto,
} from './dto/attribution.dto';

@ApiTags('attribution')
@Controller('attribution')
export class AttributionController {
  constructor(
    private readonly visits: VisitsService,
    private readonly orderAttributions: OrderAttributionsService,
    private readonly shortLinks: ShortLinksService,
  ) {}

  /**
   * Called by the storefront once per visit. Answers at once — the write is buffered. The limit
   * is generous on purpose: mobile carriers put many customers behind one address.
   */
  @Public()
  @Post('visits')
  @HttpCode(204)
  @Throttle({ default: { ttl: 60000, limit: 120 } })
  @ApiOperation({ summary: 'Record a storefront visit (public, buffered)' })
  recordVisit(
    @Body() dto: RecordVisitDto,
    @Headers('user-agent') userAgent?: string,
  ): void {
    this.visits.record(dto, userAgent);
  }

  /**
   * Target of a short link, for the storefront's `/l/<code>` redirect. Counts the click. Not
   * rate-limited: it is called by the storefront server, so every click of an SMS campaign
   * arrives from the same address.
   */
  @Public()
  @Get('links/:code/resolve')
  @SkipThrottle()
  resolveShortLink(@Param('code') code: string) {
    return this.shortLinks.resolve(code);
  }

  @ApiBearerAuth('access-token')
  @Roles(Role.ADMIN)
  @Get('report')
  @ApiOperation({ summary: 'Visits, orders, revenue and conversion per channel and campaign' })
  getReport(@Query() query: AttributionRangeDto) {
    return this.orderAttributions.getReport(query.from, query.to);
  }

  @ApiBearerAuth('access-token')
  @Roles(Role.ADMIN)
  @Get('campaigns')
  @ApiOperation({ summary: 'Campaign names seen lately, for the link builder' })
  getCampaigns() {
    return this.orderAttributions.recentCampaigns();
  }

  @ApiBearerAuth('access-token')
  @Roles(Role.ADMIN)
  @Get('orders/:orderId')
  @ApiOperation({ summary: 'Where one order came from, with its visits' })
  getOrderAttribution(@Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.orderAttributions.getForOrder(orderId);
  }

  @ApiBearerAuth('access-token')
  @Roles(Role.ADMIN)
  @Get('links')
  listShortLinks(@Query() query: ListShortLinksDto) {
    return this.shortLinks.list(query);
  }

  @ApiBearerAuth('access-token')
  @Roles(Role.ADMIN)
  @Post('links')
  createShortLink(
    @CurrentUser() admin: { id: string },
    @Body() dto: CreateShortLinkDto,
  ) {
    return this.shortLinks.create(dto, admin.id);
  }

  @ApiBearerAuth('access-token')
  @Roles(Role.ADMIN)
  @Patch('links/:id')
  updateShortLink(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateShortLinkDto,
  ) {
    return this.shortLinks.setActive(id, dto.isActive);
  }

  @ApiBearerAuth('access-token')
  @Roles(Role.ADMIN)
  @Delete('links/:id')
  @HttpCode(204)
  removeShortLink(@Param('id', ParseUUIDPipe) id: string) {
    return this.shortLinks.remove(id);
  }
}
