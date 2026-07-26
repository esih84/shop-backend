import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import {
  CancellationReason,
  CANCELLATION_REASON_SLUGS,
} from './entities/cancellation-reason.entity';
import { CreateCancellationReasonDto } from './dto/cancellation-reason.dto';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { paginated } from '../../common/dto/paginated-result';

interface ReasonStatItem {
  id: string;
  label: string;
  count: number;
  percentage: number;
}

export interface ReasonStats {
  total: number;
  unknownCount: number;
  unknownPercentage: number;
  items: ReasonStatItem[];
}

@Injectable()
export class CancellationReasonsService {
  /** Cached id of the built-in non-payment reason (used on every auto-cancel). */
  private nonPaymentReasonId?: string;

  constructor(
    @InjectRepository(CancellationReason)
    private readonly reasonRepo: Repository<CancellationReason>,
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
  ) {}

  private async ensureSystemReason(
    slug: string,
    label: string,
    order: number,
  ): Promise<CancellationReason> {
    const existing = await this.reasonRepo.findOne({ where: { slug } });
    if (existing) return existing;
    return this.reasonRepo.save(
      this.reasonRepo.create({
        slug,
        label,
        order,
        isSystem: true,
        isActive: true,
      }),
    );
  }

  /** Resolves (and caches) the id of the non-payment reason for auto-cancellation. */
  async getNonPaymentReasonId(): Promise<string> {
    if (this.nonPaymentReasonId) return this.nonPaymentReasonId;
    const reason = await this.ensureSystemReason(
      CANCELLATION_REASON_SLUGS.NON_PAYMENT,
      'عدم پرداخت',
      0,
    );
    this.nonPaymentReasonId = reason.id;
    return reason.id;
  }

  async create(dto: CreateCancellationReasonDto): Promise<CancellationReason> {
    // slugify Persian labels yields an empty string, so fall back to a random key.
    const reason = this.reasonRepo.create({
      ...dto,
      slug: dto.slug?.trim() || `reason-${randomUUID().slice(0, 8)}`,
    });
    return this.reasonRepo.save(reason);
  }

  async findAll(page = 1, limit = 20) {
    const [rows, total] = await this.reasonRepo.findAndCount({
      order: { order: 'ASC', createdAt: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(rows, total, page, limit);
  }

  /** Active reasons for the order cancel dropdown. */
  findActive(): Promise<CancellationReason[]> {
    return this.reasonRepo.find({
      where: { isActive: true },
      order: { order: 'ASC', createdAt: 'ASC' },
    });
  }

  async update(
    id: string,
    dto: Partial<CreateCancellationReasonDto>,
  ): Promise<CancellationReason> {
    const reason = await this.reasonRepo.findOne({ where: { id } });
    if (!reason) throw new NotFoundException('دلیل لغو یافت نشد');
    if (reason.isSystem) {
      // System reasons keep their slug (the cancel flow references it by slug).
      const { slug: _slug, ...rest } = dto;
      Object.assign(reason, rest);
    } else {
      Object.assign(reason, dto);
    }
    return this.reasonRepo.save(reason);
  }

  async remove(id: string): Promise<void> {
    const reason = await this.reasonRepo.findOne({ where: { id } });
    if (!reason) throw new NotFoundException('دلیل لغو یافت نشد');
    if (reason.isSystem) {
      throw new BadRequestException('دلایل سیستمی قابل حذف نیستند');
    }
    await this.reasonRepo.delete(id);
  }

  /**
   * Distribution of cancelled orders by reason within a date window (based on cancelledAt).
   * Returns every relevant reason with its count and percentage, plus an "unknown" bucket for
   * cancelled orders that have no reason attached.
   */
  async getStats(from: Date, to: Date): Promise<ReasonStats> {
    const rows = await this.orderRepo
      .createQueryBuilder('o')
      .select('o.cancellationReasonId', 'reasonId')
      .addSelect('COUNT(*)', 'count')
      .where('o.status = :status', { status: OrderStatus.CANCELLED })
      .andWhere('o.cancelledAt BETWEEN :from AND :to', { from, to })
      .groupBy('o.cancellationReasonId')
      .getRawMany<{ reasonId: string | null; count: string }>();

    const countByReason = new Map<string, number>();
    let unknownCount = 0;
    let total = 0;
    for (const r of rows) {
      const c = Number(r.count);
      total += c;
      if (r.reasonId) countByReason.set(r.reasonId, c);
      else unknownCount += c;
    }

    const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

    const reasons = await this.reasonRepo.find({
      order: { order: 'ASC', createdAt: 'ASC' },
    });
    // Show all active reasons (zeros included) plus any inactive reason that was actually used.
    const items = reasons
      .filter((r) => r.isActive || countByReason.has(r.id))
      .map((r) => {
        const count = countByReason.get(r.id) ?? 0;
        return { id: r.id, label: r.label, count, percentage: pct(count) };
      });

    return {
      total,
      unknownCount,
      unknownPercentage: pct(unknownCount),
      items,
    };
  }
}
