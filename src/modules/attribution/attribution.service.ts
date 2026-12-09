import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  AttributionPort,
  EMPTY_ATTRIBUTION,
  OrderAttributionResult,
  isOrderChannel,
} from '../../common/contracts/attribution.contract';
import { Visit } from './entities/visit.entity';
import { LOOKBACK_DAYS } from './attribution-settings';

/** More visits than this in the window adds nothing to the answer. */
const MAX_VISITS_READ = 200;

/**
 * Credits an order to a channel from the customer's own visits — last non-direct visit of the
 * lookback window, the industry's default model. The browser only names its visitor id; which
 * channel that means is decided here, from what the server recorded.
 */
@Injectable()
export class AttributionService implements AttributionPort {
  private readonly logger = new Logger(AttributionService.name);

  constructor(
    @InjectRepository(Visit) private readonly visits: Repository<Visit>,
  ) {}

  async resolveForOrder(input: {
    visitorId?: string;
    userId: string;
  }): Promise<OrderAttributionResult> {
    const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

    // The visitor's visits on this device, plus any earlier device already tied to the account.
    const qb = this.visits
      .createQueryBuilder('v')
      .select(['v.id', 'v.channel', 'v.campaign', 'v.startedAt'])
      .where('v.startedAt >= :since', { since })
      .orderBy('v.startedAt', 'ASC')
      .limit(MAX_VISITS_READ);
    if (input.visitorId) {
      qb.andWhere('(v.visitorId = :visitorId OR v.userId = :userId)', input);
    } else {
      qb.andWhere('v.userId = :userId', { userId: input.userId });
    }
    const rows = await qb.getMany();

    if (input.visitorId) this.linkVisitorToUser(input.visitorId, input.userId);

    if (!rows.length) return EMPTY_ATTRIBUTION;

    const first = rows[0];
    const credited =
      [...rows].reverse().find((v) => v.channel !== 'direct') ?? rows[rows.length - 1];

    return {
      channel: isOrderChannel(credited.channel) ? credited.channel : null,
      firstChannel: isOrderChannel(first.channel) ? first.channel : null,
      campaign: credited.campaign ?? null,
      creditedVisitId: credited.id,
      firstVisitId: first.id,
    };
  }

  /**
   * Ties this device's anonymous visits to the account, so a later order from another device
   * still finds them. Background work: the checkout must not wait on it.
   */
  private linkVisitorToUser(visitorId: string, userId: string): void {
    void this.visits
      .createQueryBuilder()
      .update(Visit)
      .set({ userId })
      .where('visitorId = :visitorId AND userId IS NULL', { visitorId })
      .execute()
      .catch((e) => this.logger.warn(`linking visits to user failed: ${e}`));
  }
}
