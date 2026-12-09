import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThanOrEqual, Repository } from 'typeorm';
import { WalletReason, WalletReasonDirection } from './entities/wallet-reason.entity';
import { WalletTransaction } from './entities/wallet-transaction.entity';

export interface WalletReasonInput {
  label: string;
  direction: WalletReasonDirection;
  isActive?: boolean;
  order?: number;
}

export interface WalletReasonStat {
  reasonId: string;
  label: string;
  /** Toman added with this reason in the window. */
  credited: number;
  /** Toman taken off with this reason in the window (positive). */
  debited: number;
  count: number;
}

@Injectable()
export class WalletReasonsService {
  constructor(
    @InjectRepository(WalletReason) private readonly reasonRepo: Repository<WalletReason>,
    @InjectRepository(WalletTransaction) private readonly txRepo: Repository<WalletTransaction>,
  ) {}

  /** Every reason, active first, in panel order; `usage` tells the panel which can be deleted. */
  async findAll() {
    const reasons = await this.reasonRepo.find({ order: { order: 'ASC', createdAt: 'ASC' } });
    const used = await this.txRepo
      .createQueryBuilder('t')
      .select('t.reasonId', 'reasonId')
      .addSelect('COUNT(*)', 'count')
      .where('t.reasonId IS NOT NULL')
      .groupBy('t.reasonId')
      .getRawMany<{ reasonId: string; count: string }>();
    const usage = new Map(used.map((u) => [u.reasonId, Number(u.count)]));
    return reasons.map((r) => ({ ...r, usage: usage.get(r.id) ?? 0 }));
  }

  create(input: WalletReasonInput) {
    return this.reasonRepo.save(
      this.reasonRepo.create({
        label: input.label.trim(),
        direction: input.direction,
        isActive: input.isActive ?? true,
        order: input.order ?? 0,
      }),
    );
  }

  async update(id: string, input: Partial<WalletReasonInput>) {
    const reason = await this.reasonRepo.findOne({ where: { id } });
    if (!reason) throw new NotFoundException('نوع تراکنش یافت نشد');
    if (input.label !== undefined) reason.label = input.label.trim();
    if (input.direction !== undefined) reason.direction = input.direction;
    if (input.isActive !== undefined) reason.isActive = input.isActive;
    if (input.order !== undefined) reason.order = input.order;
    return this.reasonRepo.save(reason);
  }

  /** Only an unused reason can go; a used one is switched off so the history keeps its name. */
  async remove(id: string): Promise<void> {
    const reason = await this.reasonRepo.findOne({ where: { id } });
    if (!reason) throw new NotFoundException('نوع تراکنش یافت نشد');
    const used = await this.txRepo.exists({ where: { reasonId: id } });
    if (used) {
      throw new BadRequestException(
        'این نوع در تراکنش‌ها استفاده شده و حذف نمی‌شود؛ به‌جای حذف غیرفعالش کنید',
      );
    }
    await this.reasonRepo.delete(id);
  }

  /** Manual movements of the last `days` days, per reason, largest credit first. */
  async stats(days = 30): Promise<{ days: number; items: WalletReasonStat[] }> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const rows = await this.txRepo
      .createQueryBuilder('t')
      .innerJoin('t.reason', 'r')
      .select('r.id', 'reasonId')
      .addSelect('r.label', 'label')
      .addSelect('COALESCE(SUM(t.amount) FILTER (WHERE t.amount > 0), 0)', 'credited')
      .addSelect('COALESCE(-SUM(t.amount) FILTER (WHERE t.amount < 0), 0)', 'debited')
      .addSelect('COUNT(*)', 'count')
      .where({ createdAt: MoreThanOrEqual(since) })
      .groupBy('r.id')
      .addGroupBy('r.label')
      .getRawMany<{ reasonId: string; label: string; credited: string; debited: string; count: string }>();
    const items = rows
      .map((r) => ({
        reasonId: r.reasonId,
        label: r.label,
        credited: Math.round(Number(r.credited)),
        debited: Math.round(Number(r.debited)),
        count: Number(r.count),
      }))
      .sort((a, b) => b.credited + b.debited - (a.credited + a.debited));
    return { days, items };
  }
}
