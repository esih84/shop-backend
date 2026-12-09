import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { LoyaltyProgramPeriod } from './entities/loyalty-program-period.entity';
import type { PeriodFact } from './loyalty-sync.planner';

const CACHE_TTL_MS = 30 * 1000;

/**
 * Keeps `loyalty_program_periods` in step with the `club.enabled` switch.
 *
 * The settings-changed event records the exact moment of a switch. Every read also reconciles
 * against the switch's current value, so a lost event costs no more than the time until the
 * next club request.
 */
@Injectable()
export class ProgramPeriodsService {
  private readonly logger = new Logger(ProgramPeriodsService.name);
  private cache: { at: number; enabled: boolean; periods: PeriodFact[] } | null = null;

  constructor(
    @InjectRepository(LoyaltyProgramPeriod)
    private readonly repo: Repository<LoyaltyProgramPeriod>,
  ) {}

  /** Opens or closes the current period so it matches `enabled`, as of `at`. */
  async reconcile(enabled: boolean, at = new Date()): Promise<void> {
    const open = await this.repo.findOne({ where: { endedAt: IsNull() } });
    if (enabled && !open) {
      try {
        await this.repo.insert({ startedAt: at });
      } catch (e) {
        // A concurrent request opened it first (partial unique index on the open period).
        this.logger.debug(`period already open: ${e}`);
      }
      this.cache = null;
    } else if (!enabled && open) {
      await this.repo.update({ id: open.id, endedAt: IsNull() }, { endedAt: at });
      this.cache = null;
    }
  }

  /** Every period, after reconciling with the switch. */
  async list(enabled: boolean): Promise<PeriodFact[]> {
    if (this.cache && this.cache.enabled === enabled && Date.now() - this.cache.at < CACHE_TTL_MS) {
      return this.cache.periods;
    }
    await this.reconcile(enabled);
    const rows = await this.repo.find({ order: { startedAt: 'ASC' } });
    const periods = rows.map((r) => ({ startedAt: r.startedAt, endedAt: r.endedAt ?? null }));
    this.cache = { at: Date.now(), enabled, periods };
    return periods;
  }
}
