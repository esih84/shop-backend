import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ATTRIBUTION_PORT } from '../../common/contracts/attribution.contract';
import { AttributionController } from './attribution.controller';
import { AttributionService } from './attribution.service';
import { VisitsService } from './visits.service';
import { OrderAttributionsService } from './order-attributions.service';
import { ShortLinksService } from './short-links.service';
import { Visit } from './entities/visit.entity';
import { VisitDailyStat } from './entities/visit-daily-stat.entity';
import { OrderAttribution } from './entities/order-attribution.entity';
import { ShortLink } from './entities/short-link.entity';

/**
 * Where visitors and orders come from. Self-contained: it owns its four tables, imports no other
 * feature module, and is reached only through `ATTRIBUTION_PORT` and the order events — see
 * `common/contracts/attribution.contract.ts`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Visit, VisitDailyStat, OrderAttribution, ShortLink]),
  ],
  controllers: [AttributionController],
  providers: [
    AttributionService,
    VisitsService,
    OrderAttributionsService,
    ShortLinksService,
    { provide: ATTRIBUTION_PORT, useExisting: AttributionService },
  ],
  exports: [ATTRIBUTION_PORT],
})
export class AttributionModule {}
