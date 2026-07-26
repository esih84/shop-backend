import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, SelectQueryBuilder } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Pet } from '../pets/entities/pet.entity';
import { paginated } from '../../common/dto/paginated-result';
import { CustomerFilterDto } from './dto/customer-filter.dto';
import { RfmSettingsService } from './rfm-settings.service';
import {
  computeSegment,
  SEGMENTS,
  SEGMENT_CASE_SQL,
  segmentCaseParams,
} from './rfm';

export interface RecipientUser {
  id: string;
  phone: string;
  firstName?: string;
  lastName?: string;
  petName?: string;
}

@Injectable()
export class CrmService {
  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Pet)
    private readonly petRepo: Repository<Pet>,
    private readonly dataSource: DataSource,
    private readonly settingsService: RfmSettingsService,
  ) {}

  /**
   * Record a successful purchase on the user's profile (raw Recency/Frequency/Monetary).
   * Called from payment.verify after a successful payment. The rule-based segment is also
   * updated immediately.
   */
  async recordPurchase(
    userId: string,
    amount: number,
    when: Date = new Date(),
  ): Promise<void> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) return;
    user.orderCount = (user.orderCount ?? 0) + 1;
    user.totalSpent = Number(user.totalSpent ?? 0) + Number(amount);
    user.lastOrderAmount = Number(amount);
    user.lastPurchaseAt = when;
    if (!user.firstPurchaseAt) user.firstPurchaseAt = when;
    user.rfmSegment = computeSegment(
      {
        orderCount: user.orderCount,
        totalSpent: user.totalSpent,
        lastPurchaseAt: user.lastPurchaseAt,
      },
      when,
      await this.settingsService.getThresholds(),
    );
    await this.userRepo.save(user);
  }

  /** Builds the customers query based on the RFM filter (shared by list and campaign). */
  private buildQuery(filter: CustomerFilterDto): SelectQueryBuilder<User> {
    const qb = this.userRepo.createQueryBuilder('u');

    if (filter.segment) qb.andWhere('u.rfmSegment = :seg', { seg: filter.segment });
    if (filter.minSpent !== undefined)
      qb.andWhere('u.totalSpent >= :minSpent', { minSpent: filter.minSpent });
    if (filter.maxSpent !== undefined)
      qb.andWhere('u.totalSpent <= :maxSpent', { maxSpent: filter.maxSpent });
    if (filter.minOrders !== undefined)
      qb.andWhere('u.orderCount >= :minOrders', { minOrders: filter.minOrders });
    if (filter.lastPurchaseWithinDays !== undefined)
      qb.andWhere(
        "u.lastPurchaseAt >= NOW() - (:wd || ' days')::interval",
        { wd: filter.lastPurchaseWithinDays },
      );
    if (filter.lastPurchaseOlderThanDays !== undefined)
      qb.andWhere(
        "(u.lastPurchaseAt IS NULL OR u.lastPurchaseAt < NOW() - (:od || ' days')::interval)",
        { od: filter.lastPurchaseOlderThanDays },
      );
    if (filter.petType)
      qb.andWhere(
        'EXISTS (SELECT 1 FROM pets p WHERE p.user_id = u.id AND p.type = :pt)',
        { pt: filter.petType },
      );
    if (filter.search)
      qb.andWhere(
        '(u.firstName ILIKE :s OR u.lastName ILIKE :s OR u.phone ILIKE :s)',
        { s: `%${filter.search}%` },
      );
    return qb;
  }

  /** Paginated list of customers with RFM fields for the dashboard. */
  async getCustomers(filter: CustomerFilterDto) {
    const page = filter.page ?? 1;
    const limit = Math.min(filter.limit ?? 20, 100);
    const qb = this.buildQuery(filter)
      .orderBy('u.lastPurchaseAt', 'DESC', 'NULLS LAST')
      .skip((page - 1) * limit)
      .take(limit);
    const [items, total] = await qb.getManyAndCount();
    return paginated(items, total, page, limit);
  }

  /** Number of customers in each segment (for the dashboard overview). */
  async getSegmentCounts(): Promise<Record<string, number>> {
    const rows = await this.userRepo
      .createQueryBuilder('u')
      .select('u.rfmSegment', 'segment')
      .addSelect('COUNT(*)', 'count')
      .groupBy('u.rfmSegment')
      .getRawMany<{ segment: string | null; count: string }>();
    const result: Record<string, number> = {};
    for (const seg of SEGMENTS) result[seg] = 0;
    for (const r of rows) {
      const key = r.segment ?? 'prospect';
      result[key] = (result[key] ?? 0) + Number(r.count);
    }
    return result;
  }

  /** Campaign recipients (active users, not opted out, with pet name for personalization). */
  async resolveRecipients(filter: CustomerFilterDto): Promise<RecipientUser[]> {
    const qb = this.buildQuery(filter)
      .andWhere('u.isActive = true')
      .andWhere('u.smsOptOut = false')
      .andWhere("u.phone IS NOT NULL AND u.phone <> ''");
    const users = await qb.getMany();
    if (!users.length) return [];

    // Each user's first pet, used to replace {pet}
    const ids = users.map((u) => u.id);
    const pets = await this.petRepo
      .createQueryBuilder('p')
      .where('p.userId IN (:...ids)', { ids })
      .orderBy('p.createdAt', 'ASC')
      .getMany();
    const petByUser = new Map<string, string>();
    for (const p of pets) if (!petByUser.has(p.userId)) petByUser.set(p.userId, p.name);

    return users.map((u) => ({
      id: u.id,
      phone: u.phone,
      firstName: u.firstName,
      lastName: u.lastName,
      petName: petByUser.get(u.id),
    }));
  }

  /**
   * Batch recomputation of the RFM quantile scores and the segment label for every user.
   * Recency ages on its own, so a customer's segment goes stale between purchases; the
   * nightly job (CrmRecomputeService) and the panel's "recompute" button both land here.
   *
   * Done entirely in SQL — two statements, no row ever loaded into Node. The quantiles come
   * from `ntile(5)` over the whole buyer population and the label from SEGMENT_CASE_SQL,
   * the SQL twin of computeSegment().
   *
   * The `IS DISTINCT FROM` guard is what keeps the job cheap on a database that has already
   * been segmented: on a typical night only the handful of customers who actually crossed a
   * threshold get written, so Postgres produces almost no dead tuples, WAL, or index churn
   * even though every buyer is scored. `updated` therefore counts rows that *changed*, not
   * rows that were examined.
   */
  async recomputeAll(): Promise<{ updated: number }> {
    const thresholds = await this.settingsService.getThresholds();

    const buyerRows = (await this.dataSource.query(
      `
      WITH scored AS (
        SELECT
          u.id,
          ntile(5) OVER (ORDER BY u.last_purchase_at ASC NULLS FIRST, u.id) AS r,
          ntile(5) OVER (ORDER BY u.order_count ASC, u.id)                  AS f,
          ntile(5) OVER (ORDER BY u.total_spent ASC, u.id)                  AS m,
          ${SEGMENT_CASE_SQL} AS segment
        FROM users u
        WHERE u.order_count > 0
      ), updated AS (
        UPDATE users u
        SET rfm_r = s.r::smallint,
            rfm_f = s.f::smallint,
            rfm_m = s.m::smallint,
            rfm_segment = s.segment
        FROM scored s
        WHERE u.id = s.id
          AND (u.rfm_r       IS DISTINCT FROM s.r::smallint
            OR u.rfm_f       IS DISTINCT FROM s.f::smallint
            OR u.rfm_m       IS DISTINCT FROM s.m::smallint
            OR u.rfm_segment IS DISTINCT FROM s.segment)
        RETURNING 1
      )
      SELECT COUNT(*)::int AS updated FROM updated
      `,
      segmentCaseParams(thresholds),
    )) as Array<{ updated: number }>;

    // Registered users who never bought → prospect, with no quantile scores to speak of.
    const prospectRows = (await this.dataSource.query(`
      WITH updated AS (
        UPDATE users
        SET rfm_segment = 'prospect', rfm_r = NULL, rfm_f = NULL, rfm_m = NULL
        WHERE (order_count = 0 OR order_count IS NULL)
          AND (rfm_segment IS DISTINCT FROM 'prospect'
            OR rfm_r IS NOT NULL OR rfm_f IS NOT NULL OR rfm_m IS NOT NULL)
        RETURNING 1
      )
      SELECT COUNT(*)::int AS updated FROM updated
    `)) as Array<{ updated: number }>;

    return {
      updated: Number(buyerRows[0]?.updated ?? 0) + Number(prospectRows[0]?.updated ?? 0),
    };
  }
}
