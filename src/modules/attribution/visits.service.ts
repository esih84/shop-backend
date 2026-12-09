import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Visit } from './entities/visit.entity';
import { RecordVisitDto } from './dto/attribution.dto';
import {
  deviceOf,
  hostMatches,
  isBot,
  normalizeHost,
  resolveChannel,
} from './channel-resolver';
import { internalHosts, tehranDay } from './attribution-settings';

const FLUSH_INTERVAL_MS = 3000;
const FLUSH_BATCH_SIZE = 200;
/** Hard cap so a database outage can't grow the buffer without bound. */
const MAX_BUFFER = 10000;

/**
 * Records storefront visits without making the request wait on the database: visits are queued
 * in memory and written every few seconds with one multi-row INSERT, together with the matching
 * daily counters, in one transaction. A crash loses at most the last few seconds of visits —
 * acceptable for analytics, and the price of a visit costing the storefront nothing.
 */
@Injectable()
export class VisitsService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(VisitsService.name);
  private readonly internal: string[];
  private buffer: Visit[] = [];
  private timer?: NodeJS.Timeout;
  private flushing?: Promise<void>;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    this.internal = internalHosts(config.get<string>('app.frontendUrl'));
  }

  onModuleInit() {
    this.timer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
    // The timer must never keep the process alive on its own.
    this.timer.unref();
  }

  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  /** Queues a visit. Never awaits the database and never throws. */
  record(dto: RecordVisitDto, userAgent?: string): void {
    try {
      if (isBot(userAgent)) return;
      const referrerHost = normalizeHost(dto.referrerHost);
      const visit = new Visit();
      visit.id = randomUUID();
      visit.visitorId = dto.visitorId;
      visit.userId = null;
      visit.channel = resolveChannel(
        {
          source: dto.source,
          medium: dto.medium,
          hasGclid: dto.hasGclid,
          referrerHost,
          userAgent,
        },
        this.internal,
      );
      visit.source = dto.source ?? null;
      visit.medium = dto.medium ?? null;
      visit.campaign = dto.campaign ?? null;
      visit.content = dto.content ?? null;
      visit.hasGclid = !!dto.hasGclid;
      // An internal referrer (the shop, the gateway) says nothing about where the visitor came from.
      visit.referrerHost =
        referrerHost && !this.internal.some((h) => hostMatches(referrerHost, h))
          ? referrerHost
          : null;
      visit.landingPath = dto.landingPath?.split('?')[0] ?? null;
      visit.device = deviceOf(userAgent);
      visit.startedAt = new Date();

      this.buffer.push(visit);
      if (this.buffer.length > MAX_BUFFER) {
        this.buffer.splice(0, this.buffer.length - MAX_BUFFER);
      }
      if (this.buffer.length >= FLUSH_BATCH_SIZE) void this.flush();
    } catch (e) {
      this.logger.warn(`visit record failed: ${e}`);
    }
  }

  /** Writes the queued visits and their counters. Concurrent calls share one flush. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (!this.buffer.length) return Promise.resolve();
    const batch = this.buffer;
    this.buffer = [];
    this.flushing = this.write(batch)
      .catch((e) =>
        this.logger.warn(`visit flush failed (${batch.length} visits dropped): ${e}`),
      )
      .finally(() => {
        this.flushing = undefined;
      });
    return this.flushing;
  }

  private async write(batch: Visit[]): Promise<void> {
    // Counters are summed in memory first: one row per (day, channel, campaign), not per visit.
    const counters = new Map<string, { day: string; channel: string; campaign: string; visits: number }>();
    for (const v of batch) {
      const day = tehranDay(v.startedAt);
      const campaign = v.campaign ?? '';
      const key = `${day}|${v.channel}|${campaign}`;
      const row = counters.get(key) ?? { day, channel: v.channel, campaign, visits: 0 };
      row.visits += 1;
      counters.set(key, row);
    }

    const rows = [...counters.values()];
    const params: unknown[] = [];
    const tuples = rows.map((r, i) => {
      params.push(r.day, r.channel, r.campaign, r.visits);
      const n = i * 4;
      return `($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4})`;
    });

    await this.dataSource.transaction(async (manager) => {
      await manager.insert(Visit, batch);
      // Added to, never overwritten: two flushes of the same day both count.
      await manager.query(
        `INSERT INTO "visit_daily_stats" ("day", "channel", "campaign", "visits")
         VALUES ${tuples.join(', ')}
         ON CONFLICT ("day", "channel", "campaign")
         DO UPDATE SET "visits" = "visit_daily_stats"."visits" + EXCLUDED."visits"`,
        params,
      );
    });
  }
}
