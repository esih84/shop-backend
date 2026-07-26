import { BadRequestException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { RfmSettings, RFM_SETTINGS_ID } from "./entities/rfm-settings.entity";
import { UpdateRfmSettingsDto } from "./dto/rfm-settings.dto";
import { DEFAULT_THRESHOLDS, SegmentThresholds } from "./rfm";

/**
 * Reads and updates the admin-tunable RFM thresholds.
 *
 * getThresholds() is on the hot path (every paid order calls computeSegment), so the row
 * is cached in memory. The TTL is short rather than infinite because another instance may
 * have changed the settings; the instance that performs the change clears its own cache
 * immediately, so the TTL only bounds how stale *other* instances can be.
 */
@Injectable()
export class RfmSettingsService {
  private static readonly CACHE_TTL_MS = 60_000;

  private cache?: { value: SegmentThresholds; expiresAt: number };

  constructor(
    @InjectRepository(RfmSettings)
    private readonly settingsRepo: Repository<RfmSettings>,
  ) {}

  /** The stored row, or an unsaved default one if the seed migration has not run yet. */
  async getSettings(): Promise<RfmSettings> {
    const row = await this.settingsRepo.findOne({
      where: { id: RFM_SETTINGS_ID },
    });
    if (!row) {
      return this.settingsRepo.create({
        id: RFM_SETTINGS_ID,
        ...DEFAULT_THRESHOLDS,
      });
    }
    // The driver hands back `decimal` columns as strings; this row is served straight to a
    // number-typed API and fed to arithmetic, so it is normalized once here instead of at
    // every call site.
    row.championMinSpent = Number(row.championMinSpent);
    return row;
  }

  /** Thresholds in the shape the pure rfm.ts functions expect (cached). */
  async getThresholds(): Promise<SegmentThresholds> {
    if (this.cache && this.cache.expiresAt > Date.now()) return this.cache.value;

    const { championMinSpent, atRiskDays, lostDays, loyalMinOrders } =
      await this.getSettings();
    const value: SegmentThresholds = {
      championMinSpent,
      atRiskDays,
      lostDays,
      loyalMinOrders,
    };
    this.cache = {
      value,
      expiresAt: Date.now() + RfmSettingsService.CACHE_TTL_MS,
    };
    return value;
  }

  /**
   * Partial update — only the provided fields change. Validation happens on the merged
   * result, not on the DTO, so editing a single field cannot leave the pair of day
   * thresholds in an order that makes a segment unreachable.
   */
  async updateSettings(dto: UpdateRfmSettingsDto): Promise<RfmSettings> {
    const current = await this.getSettings();

    // Field-by-field rather than a spread: the validation pipe transforms the body into a
    // DTO instance on which every omitted property still exists as an explicit `undefined`,
    // so `{ ...current, ...dto }` would blank out the fields the caller did not send — and
    // the check below would then compare against undefined and let anything through.
    const merged = this.settingsRepo.create({
      id: RFM_SETTINGS_ID,
      championMinSpent: dto.championMinSpent ?? current.championMinSpent,
      atRiskDays: dto.atRiskDays ?? current.atRiskDays,
      lostDays: dto.lostDays ?? current.lostDays,
      loyalMinOrders: dto.loyalMinOrders ?? current.loyalMinOrders,
    });

    if (merged.atRiskDays >= merged.lostDays) {
      throw new BadRequestException(
        "«روزهای در معرض ریزش» باید کمتر از «روزهای از دست‌رفته» باشد، وگرنه هیچ مشتری در سگمنت «در معرض ریزش» قرار نمی‌گیرد.",
      );
    }

    const saved = await this.settingsRepo.save(merged);
    this.cache = undefined;
    return saved;
  }
}
