import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { CrmService } from "./crm.service";

/**
 * Timezone the nightly schedule is interpreted in. Hardcoded rather than read from the
 * environment because @Cron's options are evaluated when this file is imported, which
 * happens before ConfigModule has loaded any .env file.
 */
const RFM_CRON_TIMEZONE = "Asia/Tehran";

/**
 * Nightly RFM recomputation. Without it, segments only ever change when a customer buys
 * something — a customer who stopped buying would keep the label they earned on their last
 * purchase forever, which is exactly the customer the "at risk" segment exists to surface.
 *
 * 03:00 is chosen for the usual reason: it is the quietest hour for an Iranian storefront,
 * and recomputeAll() briefly reads every buyer row.
 */
@Injectable()
export class CrmRecomputeService {
  private readonly logger = new Logger(CrmRecomputeService.name);

  /**
   * Overlap guard. The job is fast, but if a run ever outlives its window, letting a second
   * one start would have both statements fighting for the same rows.
   */
  private running = false;

  constructor(private readonly crmService: CrmService) {}

  @Cron("0 3 * * *", {
    name: "recompute_rfm",
    timeZone: RFM_CRON_TIMEZONE,
  })
  async recomputeNightly(): Promise<void> {
    if (this.running) {
      this.logger.warn("Skipping RFM recompute — the previous run is still going");
      return;
    }

    this.running = true;
    const startedAt = Date.now();
    try {
      const { updated } = await this.crmService.recomputeAll();
      this.logger.log(
        `RFM recompute finished in ${Date.now() - startedAt}ms — ${updated} customer(s) changed segment or score`,
      );
    } catch (e) {
      // Swallowed on purpose: an unhandled rejection here would take the process down, and
      // a failed night is recoverable — the next run recomputes from scratch anyway.
      this.logger.error(`RFM recompute failed: ${e}`);
    } finally {
      this.running = false;
    }
  }
}
