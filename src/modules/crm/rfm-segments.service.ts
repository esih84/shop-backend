import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { RfmSegment } from "./entities/rfm-segment.entity";
import {
  CreateRfmSegmentDto,
  ReorderSegmentsDto,
  UpdateRfmSegmentDto,
} from "./dto/rfm-segment.dto";

/** Gap between consecutive priorities, so a segment can be slipped between two others. */
const PRIORITY_STEP = 10;

@Injectable()
export class RfmSegmentsService {
  constructor(
    @InjectRepository(RfmSegment)
    private readonly segmentRepo: Repository<RfmSegment>,
  ) {}

  /** Every segment, in the order the matching engine evaluates them. */
  findAll(): Promise<RfmSegment[]> {
    return this.segmentRepo.find({ order: { priority: "ASC", key: "ASC" } });
  }

  async findOne(id: string): Promise<RfmSegment> {
    const segment = await this.segmentRepo.findOne({ where: { id } });
    if (!segment) throw new NotFoundException("سطح مشتری یافت نشد");
    return segment;
  }

  /**
   * Key of the segment handed to customers with no purchases. They have no R/F/M scores, so
   * no range rule can match them; the recomputation assigns this key directly.
   */
  async getNoPurchaseKey(): Promise<string | null> {
    const row = await this.segmentRepo.findOne({
      where: { systemRole: "no_purchase" },
    });
    return row?.key ?? null;
  }

  async create(dto: CreateRfmSegmentDto): Promise<RfmSegment> {
    this.assertCoherentBounds(dto);

    const duplicate = await this.segmentRepo.findOne({
      where: { key: dto.key },
    });
    if (duplicate) {
      throw new BadRequestException(`سطحی با کلید «${dto.key}» از قبل وجود دارد`);
    }

    return this.segmentRepo.save(
      this.segmentRepo.create({
        ...dto,
        priority: dto.priority ?? (await this.nextPriority()),
      }),
    );
  }

  async update(id: string, dto: UpdateRfmSegmentDto): Promise<RfmSegment> {
    const segment = await this.findOne(id);

    // The key is what users.rfm_segment stores, and for a system row it is also what the
    // recomputation looks up. Renaming it would orphan every customer already carrying it.
    if (dto.key !== undefined && dto.key !== segment.key && segment.systemRole) {
      throw new BadRequestException("کلید سطوح سیستمی قابل تغییر نیست");
    }
    if (dto.key !== undefined && dto.key !== segment.key) {
      const duplicate = await this.segmentRepo.findOne({
        where: { key: dto.key },
      });
      if (duplicate) {
        throw new BadRequestException(
          `سطحی با کلید «${dto.key}» از قبل وجود دارد`,
        );
      }
    }

    const merged = this.segmentRepo.merge(segment, dto);
    this.assertCoherentBounds(merged);
    return this.segmentRepo.save(merged);
  }

  async remove(id: string): Promise<void> {
    const segment = await this.findOne(id);
    if (segment.systemRole) {
      throw new BadRequestException(
        "سطوح سیستمی قابل حذف نیستند؛ می‌توانید فقط نام و رنگ آن‌ها را تغییر دهید",
      );
    }
    await this.segmentRepo.delete(id);
  }

  /** Rewrites priorities to match the given order. Ids left out keep their place at the end. */
  async reorder(dto: ReorderSegmentsDto): Promise<RfmSegment[]> {
    const all = await this.findAll();
    const byId = new Map(all.map((s) => [s.id, s]));

    const ordered = dto.ids.map((id) => {
      const segment = byId.get(id);
      if (!segment) throw new NotFoundException(`سطح ${id} یافت نشد`);
      byId.delete(id);
      return segment;
    });
    ordered.push(...byId.values());

    ordered.forEach((segment, index) => {
      segment.priority = (index + 1) * PRIORITY_STEP;
    });
    await this.segmentRepo.save(ordered);
    return this.findAll();
  }

  private async nextPriority(): Promise<number> {
    const last = await this.segmentRepo.find({
      order: { priority: "DESC" },
      take: 1,
    });
    return (last[0]?.priority ?? 0) + PRIORITY_STEP;
  }

  /**
   * A reversed pair (min above max) can never match anything, so the segment would sit in
   * the list looking configured while quietly capturing nobody. Rejected rather than
   * silently normalized, because either bound could be the one the operator mistyped.
   */
  private assertCoherentBounds(s: Partial<RfmSegment>): void {
    const pairs: [string, number | null | undefined, number | null | undefined][] =
      [
        ["تازگی خرید (R)", s.minR, s.maxR],
        ["تعداد خرید (F)", s.minF, s.maxF],
        ["مبلغ خرید (M)", s.minM, s.maxM],
      ];

    for (const [label, min, max] of pairs) {
      if (min != null && max != null && min > max) {
        throw new BadRequestException(
          `در «${label}» حداقل نمی‌تواند بزرگ‌تر از حداکثر باشد`,
        );
      }
    }
  }
}
