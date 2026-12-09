import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import { PointTransaction } from './entities/point-transaction.entity';
import { PointsLedger } from './points-ledger';

/** See `crm-recompute.service.ts`: @Cron options are read before ConfigModule loads .env. */
const CRON_TIMEZONE = 'Asia/Tehran';
const BATCH_USERS = 200;

/**
 * Nightly expiry of points past their date. Runs whether or not the club is switched on:
 * points already handed out keep their terms.
 */
@Injectable()
export class LoyaltyExpiryService {
  private readonly logger = new Logger(LoyaltyExpiryService.name);
  private running = false;

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(PointTransaction) private readonly rows: Repository<PointTransaction>,
    private readonly ledger: PointsLedger,
  ) {}

  @Cron('30 2 * * *', { name: 'expire_loyalty_points', timeZone: CRON_TIMEZONE })
  async expireNightly(): Promise<void> {
    if (this.running) return;
    this.running = true;
    let users = 0;
    try {
      // Each pass empties the lots it handles, so the same query moves on to the next users.
      for (;;) {
        const now = new Date();
        const due = await this.rows
          .createQueryBuilder('t')
          .select('DISTINCT t.user_id', 'userId')
          .where('t.remaining > 0')
          .andWhere('t.expires_at <= :now', { now })
          .limit(BATCH_USERS)
          .getRawMany<{ userId: string }>();
        if (!due.length) break;
        for (const { userId } of due) {
          try {
            await this.expireUser(userId, now);
            users++;
          } catch (e) {
            this.logger.warn(`expiring points of ${userId} failed: ${e}`);
          }
        }
        if (due.length < BATCH_USERS) break;
      }
      if (users) this.logger.log(`Expired points of ${users} customer(s)`);
    } finally {
      this.running = false;
    }
  }

  private async expireUser(userId: string, now: Date): Promise<void> {
    await this.dataSource.transaction(async (m) => {
      const account = await this.ledger.lockAccount(m, userId);
      const lots = await m.find(PointTransaction, {
        where: { userId, remaining: MoreThan(0), expiresAt: LessThanOrEqual(now) },
        order: { expiresAt: 'ASC' },
      });
      for (const lot of lots) await this.ledger.expire(m, account, lot);
      await this.ledger.finalize(m, account);
    });
  }
}
