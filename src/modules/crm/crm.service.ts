import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, SelectQueryBuilder } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Pet } from '../pets/entities/pet.entity';
import { paginated } from '../../common/dto/paginated-result';
import { CustomerFilterDto } from './dto/customer-filter.dto';
import { RfmSegmentsService } from './rfm-segments.service';
import {
  CustomerTagsService,
  CustomerTagSummary,
} from './customer-tags.service';

/** A customer row as the dashboard list receives it: the entity plus its tags. */
export type TaggedCustomer = User & { tags: CustomerTagSummary[] };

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
    private readonly segmentsService: RfmSegmentsService,
    private readonly tagsService: CustomerTagsService,
  ) {}

  /**
   * Record a successful purchase on the user's profile (raw Recency/Frequency/Monetary).
   * Called from payment.verify after a successful payment.
   *
   * The segment is deliberately NOT updated here. Segments are now defined as ranges over
   * the R/F/M quintile scores, and a quintile is a customer's rank within the whole customer
   * base — it cannot be derived from one customer's own numbers. recomputeAll() is the single
   * writer of rfm_segment; this method only refreshes the raw inputs it scores.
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
    await this.userRepo.save(user);
  }

  /**
   * Moves the customer's lifetime spend by money that changed hands after the purchase was
   * recorded — an edit's refund (negative) or its extra payment (positive). Not a new purchase:
   * the order count and purchase dates stay as they are.
   */
  async adjustTotalSpent(userId: string, delta: number): Promise<void> {
    if (!delta) return;
    await this.userRepo
      .createQueryBuilder()
      .update(User)
      .set({ totalSpent: () => `GREATEST(0, COALESCE(total_spent, 0) + :delta)` })
      .where('id = :userId', { userId })
      .setParameters({ delta })
      .execute();
  }

  /** Builds the customers query based on the RFM filter (shared by list and campaign). */
  private buildQuery(filter: CustomerFilterDto): SelectQueryBuilder<User> {
    const qb = this.userRepo.createQueryBuilder('u');

    if (filter.segment) qb.andWhere('u.rfmSegment = :seg', { seg: filter.segment });
    if (filter.acquisitionChannel === 'unknown') {
      qb.andWhere('u.acquisitionChannel IS NULL');
    } else if (filter.acquisitionChannel) {
      qb.andWhere('u.acquisitionChannel = :acq', { acq: filter.acquisitionChannel });
    }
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
    // RFM score filters. `u.rfmR >= :x` is already NULL-safe in SQL — an unscored customer
    // yields NULL, which is not true, so they drop out. That is the wanted behaviour: a
    // customer who never bought has no score to compare against.
    const scoreColumns = { R: 'u.rfmR', F: 'u.rfmF', M: 'u.rfmM' } as const;
    for (const [dim, column] of Object.entries(scoreColumns)) {
      const min = filter[`min${dim}` as 'minR' | 'minF' | 'minM'];
      const max = filter[`max${dim}` as 'maxR' | 'maxF' | 'maxM'];
      if (min !== undefined)
        qb.andWhere(`${column} >= :min${dim}`, { [`min${dim}`]: min });
      if (max !== undefined)
        qb.andWhere(`${column} <= :max${dim}`, { [`max${dim}`]: max });
    }

    if (filter.petType)
      qb.andWhere(
        'EXISTS (SELECT 1 FROM pets p WHERE p.user_id = u.id AND p.type = :pt)',
        { pt: filter.petType },
      );
    // One EXISTS per tag, so the clauses compose as AND: the customer must carry all of the
    // selected tags. Same shape as the petType filter above.
    (filter.tagIds ?? []).forEach((tagId, i) => {
      qb.andWhere(
        `EXISTS (SELECT 1 FROM customer_tag_links l
                  WHERE l.user_id = u.id AND l.tag_id = :tag${i})`,
        { [`tag${i}`]: tagId },
      );
    });
    if (filter.search)
      qb.andWhere(
        '(u.firstName ILIKE :s OR u.lastName ILIKE :s OR u.phone ILIKE :s)',
        { s: `%${filter.search}%` },
      );
    if (filter.role) qb.andWhere('u.role = :role', { role: filter.role });
    return qb;
  }

  /**
   * Paginated list of customers with RFM fields and hand-applied tags, for the dashboard.
   *
   * Tags are fetched in a second query rather than joined in. A leftJoinAndSelect on a
   * one-to-many forces TypeORM into its DISTINCT-subquery mode to keep skip/take honest, which
   * is both slower and easy to break with the next ORDER BY change. Two plain queries stay
   * predictable, and — more importantly — the tags land on a plain object here instead of on
   * the User entity, so no other query can serialize them by accident.
   */
  async getCustomers(filter: CustomerFilterDto) {
    const page = filter.page ?? 1;
    const limit = Math.min(filter.limit ?? 20, 100);
    const qb = this.buildQuery(filter)
      .orderBy('u.lastPurchaseAt', 'DESC', 'NULLS LAST')
      .skip((page - 1) * limit)
      .take(limit);
    const [items, total] = await qb.getManyAndCount();

    const tagsByUser = await this.tagsService.mapByUsers(items.map((u) => u.id));
    const data: TaggedCustomer[] = items.map((user) => ({
      ...user,
      tags: tagsByUser.get(user.id) ?? [],
    }));
    return paginated(data, total, page, limit);
  }

  /**
   * Number of customers in each segment (for the dashboard overview). Every defined segment
   * appears even at zero, so an empty one is visibly empty rather than missing.
   *
   * Customers matching no rule are counted under `unclassified`. That bucket is surfaced on
   * purpose: it is the only signal that the operator's rules leave part of the customer base
   * uncovered.
   */
  async getSegmentCounts(): Promise<Record<string, number>> {
    const segments = await this.segmentsService.findAll();
    const rows = await this.userRepo
      .createQueryBuilder('u')
      .select('u.rfmSegment', 'segment')
      .addSelect('COUNT(*)', 'count')
      .groupBy('u.rfmSegment')
      .getRawMany<{ segment: string | null; count: string }>();

    const result: Record<string, number> = { unclassified: 0 };
    for (const seg of segments) result[seg.key] = 0;
    for (const r of rows) {
      const key = r.segment ?? 'unclassified';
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
   * from `ntile(5)` over the whole buyer population, and the label from a LATERAL lookup
   * against the rfm_segments table: each buyer takes the first active segment whose bounds
   * they satisfy, in priority order. Segments are data, so adding a level needs no code.
   *
   * A buyer matching no segment keeps a NULL label (hence LEFT JOIN, not JOIN) and shows up
   * as "unclassified" in the counts — a gap in the operator's rules stays visible instead of
   * being quietly folded into some default.
   *
   * The `IS DISTINCT FROM` guard is what keeps the job cheap on a database that has already
   * been segmented: on a typical night only the handful of customers who actually crossed a
   * boundary get written, so Postgres produces almost no dead tuples, WAL, or index churn
   * even though every buyer is scored. `updated` therefore counts rows that *changed*, not
   * rows that were examined.
   */
  async recomputeAll(): Promise<{ updated: number }> {
    const buyerRows = (await this.dataSource.query(`
      WITH scored AS (
        SELECT
          u.id, u.total_spent, u.order_count, u.last_purchase_at,
          ntile(5) OVER (ORDER BY u.last_purchase_at ASC NULLS FIRST, u.id) AS r,
          ntile(5) OVER (ORDER BY u.order_count ASC, u.id)                  AS f,
          ntile(5) OVER (ORDER BY u.total_spent ASC, u.id)                  AS m
        FROM users u
        WHERE u.order_count > 0
      ), matched AS (
        SELECT s.id, s.r, s.f, s.m, g.key AS segment
        FROM scored s
        LEFT JOIN LATERAL (
          SELECT g.key
          FROM rfm_segments g
          WHERE g.is_active AND g.system_role IS NULL
            AND (g.min_r IS NULL OR s.r >= g.min_r)
            AND (g.max_r IS NULL OR s.r <= g.max_r)
            AND (g.min_f IS NULL OR s.f >= g.min_f)
            AND (g.max_f IS NULL OR s.f <= g.max_f)
            AND (g.min_m IS NULL OR s.m >= g.min_m)
            AND (g.max_m IS NULL OR s.m <= g.max_m)
            AND (g.min_spent  IS NULL OR s.total_spent >= g.min_spent)
            AND (g.min_orders IS NULL OR s.order_count >= g.min_orders)
            AND (g.max_days_since_purchase IS NULL
                 OR FLOOR(EXTRACT(EPOCH FROM (NOW() - s.last_purchase_at)) / 86400)
                    <= g.max_days_since_purchase)
          -- key breaks ties between equal priorities; without it the winner among them would
          -- vary between runs and the guard below would rewrite rows that did not change.
          ORDER BY g.priority ASC, g.key ASC
          LIMIT 1
        ) g ON true
      ), updated AS (
        UPDATE users u
        SET rfm_r = m.r::smallint,
            rfm_f = m.f::smallint,
            rfm_m = m.m::smallint,
            rfm_segment = m.segment
        FROM matched m
        WHERE u.id = m.id
          AND (u.rfm_r       IS DISTINCT FROM m.r::smallint
            OR u.rfm_f       IS DISTINCT FROM m.f::smallint
            OR u.rfm_m       IS DISTINCT FROM m.m::smallint
            OR u.rfm_segment IS DISTINCT FROM m.segment)
        RETURNING 1
      )
      SELECT COUNT(*)::int AS updated FROM updated
    `)) as Array<{ updated: number }>;

    // Registered users who never bought. No purchases means no rank, so no range rule could
    // match them; they get the segment flagged `no_purchase` handed to them directly.
    const noPurchaseKey = await this.segmentsService.getNoPurchaseKey();
    const nonBuyerRows = (await this.dataSource.query(
      `
      WITH updated AS (
        UPDATE users
        SET rfm_segment = $1, rfm_r = NULL, rfm_f = NULL, rfm_m = NULL
        WHERE (order_count = 0 OR order_count IS NULL)
          AND (rfm_segment IS DISTINCT FROM $1::varchar
            OR rfm_r IS NOT NULL OR rfm_f IS NOT NULL OR rfm_m IS NOT NULL)
        RETURNING 1
      )
      SELECT COUNT(*)::int AS updated FROM updated
      `,
      [noPurchaseKey],
    )) as Array<{ updated: number }>;

    return {
      updated:
        Number(buyerRows[0]?.updated ?? 0) + Number(nonBuyerRows[0]?.updated ?? 0),
    };
  }
}
