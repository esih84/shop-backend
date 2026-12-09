import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

/**
 * Asks the storefront to drop one of its Next.js cache tags (`POST /api/revalidate`)
 * so an edit made in the panel is visible right away instead of when the cached
 * copy expires on its own.
 *
 * It is a best-effort nudge: without FRONTEND_URL and REVALIDATE_SECRET, or when
 * the storefront is down, the write that triggered it still succeeds and the
 * change lands at the next natural refresh. Resolves to whether the tag was dropped.
 */
@Injectable()
export class StorefrontRevalidateService {
  private readonly logger = new Logger(StorefrontRevalidateService.name);

  constructor(private readonly config: ConfigService) {}

  async revalidate(tag: string): Promise<boolean> {
    const baseUrl = this.config.get<string>("app.frontendUrl");
    const secret = this.config.get<string>("app.revalidateSecret");
    if (!baseUrl || !secret) {
      this.logger.warn(
        `FRONTEND_URL یا REVALIDATE_SECRET تنظیم نشده — کش فروشگاه (${tag}) پاک نشد`,
      );
      return false;
    }

    try {
      const response = await fetch(
        `${baseUrl.replace(/\/$/, "")}/api/revalidate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ secret, tag }),
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!response.ok) {
        this.logger.warn(
          `پاک‌سازی کش فروشگاه (${tag}) ناموفق بود (${response.status})`,
        );
      }
      return response.ok;
    } catch (error) {
      this.logger.warn(
        `دسترسی به هوک revalidate فروشگاه ممکن نشد (${tag}): ${(error as Error).message}`,
      );
      return false;
    }
  }

  /** Drops several tags; resolves to true only when every one was dropped. */
  async revalidateMany(tags: string[]): Promise<boolean> {
    const results = await Promise.all(tags.map((tag) => this.revalidate(tag)));
    return results.every(Boolean);
  }
}
