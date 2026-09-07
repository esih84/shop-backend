import {
  Inject,
  Injectable,
  Logger,
  BadRequestException,
} from "@nestjs/common";
import { Cache, CACHE_MANAGER } from "@nestjs/cache-manager";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { SiteSetting } from "./entities/site-setting.entity";
import { UpdateSettingsDto } from "./dto/settings.dto";
import {
  DEFAULT_SETTINGS,
  SETTING_FIELDS,
  SETTING_GROUPS,
  SettingField,
  SettingLink,
  SettingValue,
} from "./settings.definitions";

/**
 * Cache key for the merged settings map. Bump the suffix if the shape of the
 * cached value ever changes, so old entries are not read back as the new shape.
 */
const SETTINGS_CACHE_KEY = "site-settings:v1";

/** One day — the storefront refreshes on the same cadence. */
const SETTINGS_TTL_MS = 24 * 60 * 60 * 1000;

/** The Next.js cache tag the storefront tags its settings fetch with. */
const SETTINGS_REVALIDATE_TAG = "site-settings";

/** The public payload: dotted keys nested back into groups. */
export type NestedSettings = Record<string, Record<string, SettingValue>>;

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    @InjectRepository(SiteSetting)
    private readonly settingRepo: Repository<SiteSetting>,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    private readonly config: ConfigService,
  ) {}

  /**
   * Every setting as a flat map, registry defaults merged with the stored
   * overrides. Cached for a day (in Redis when it is enabled) and dropped
   * eagerly on every write, so an edit shows up immediately rather than a day
   * later.
   */
  async getFlat(): Promise<Record<string, SettingValue>> {
    const cached =
      await this.cacheManager.get<Record<string, SettingValue>>(
        SETTINGS_CACHE_KEY,
      );
    if (cached) return cached;

    const rows = await this.settingRepo.find();
    const merged: Record<string, SettingValue> = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      // A row whose key was removed from the registry is ignored rather than
      // leaking into the public payload.
      if (SETTING_FIELDS.has(row.key)) merged[row.key] = row.value;
    }

    await this.cacheManager.set(SETTINGS_CACHE_KEY, merged, SETTINGS_TTL_MS);
    return merged;
  }

  /** The public shape consumed by the storefront: `{ home: { productsTitle } }`. */
  async getPublic(): Promise<NestedSettings> {
    return nest(await this.getFlat());
  }

  /**
   * The panel payload: the field catalogue plus the current values, so the
   * dashboard renders the form from the backend instead of duplicating the list.
   */
  async getForAdmin() {
    return { groups: SETTING_GROUPS, values: await this.getFlat() };
  }

  /** Writes the given keys and returns the refreshed flat map. */
  async update(dto: UpdateSettingsDto): Promise<Record<string, SettingValue>> {
    const entries = Object.entries(dto.values ?? {});
    if (!entries.length) throw new BadRequestException("مقداری برای ذخیره ارسال نشده است");

    const unknown = entries
      .map(([key]) => key)
      .filter((key) => !SETTING_FIELDS.has(key));
    if (unknown.length) {
      throw new BadRequestException(`تنظیم ناشناخته: ${unknown.join("، ")}`);
    }

    const rows = entries.map(([key, value]) => ({
      key,
      value: coerce(SETTING_FIELDS.get(key)!, value),
    }));

    // upsert so a key that was never overridden is inserted and one that was is updated.
    await this.settingRepo.upsert(rows, ["key"]);
    await this.invalidate();
    return this.getFlat();
  }

  /** Drops the stored overrides so the registry defaults take over again. */
  async reset(keys?: string[]): Promise<Record<string, SettingValue>> {
    if (keys?.length) {
      const unknown = keys.filter((key) => !SETTING_FIELDS.has(key));
      if (unknown.length) {
        throw new BadRequestException(`تنظیم ناشناخته: ${unknown.join("، ")}`);
      }
      await this.settingRepo.delete({ key: In(keys) });
    } else {
      await this.settingRepo.clear();
    }
    await this.invalidate();
    return this.getFlat();
  }

  private async invalidate(): Promise<void> {
    await this.cacheManager.del(SETTINGS_CACHE_KEY);
    await this.revalidateStorefront();
  }

  /**
   * Asks the storefront to drop its own day-long cache of the settings so an
   * edit is visible right away instead of at the next daily refresh. It is a
   * best-effort nudge: without FRONTEND_URL and REVALIDATE_SECRET, or if the
   * storefront is down, the save still succeeds and the change lands within a
   * day on its own.
   */
  private async revalidateStorefront(): Promise<void> {
    const baseUrl = this.config.get<string>("app.frontendUrl");
    const secret = this.config.get<string>("app.revalidateSecret");
    if (!baseUrl || !secret) return;

    try {
      const response = await fetch(
        `${baseUrl.replace(/\/$/, "")}/api/revalidate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ secret, tag: SETTINGS_REVALIDATE_TAG }),
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!response.ok) {
        this.logger.warn(
          `پاک‌سازی کش فروشگاه ناموفق بود (${response.status}) — تنظیمات حداکثر تا یک روز دیگر اعمال می‌شود`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `دسترسی به هوک revalidate فروشگاه ممکن نشد: ${(error as Error).message}`,
      );
    }
  }
}

/**
 * Validates and narrows a submitted value to the type its field declares, so a
 * checkbox can never be stored as the string "false" and a number field never
 * as text.
 */
function coerce(field: SettingField, value: unknown): SettingValue {
  if (field.type === "links") {
    if (!Array.isArray(value)) {
      throw new BadRequestException(`مقدار «${field.label}» باید فهرست لینک باشد`);
    }
    // Rows the admin left blank are dropped rather than rendered as empty links.
    return value
      .map((row) => ({
        label: String((row as SettingLink)?.label ?? "").trim(),
        href: String((row as SettingLink)?.href ?? "").trim(),
      }))
      .filter((row) => row.label && row.href);
  }

  if (field.type === "color") {
    // The storefront turns this into an HSL triplet for its CSS variables, so a
    // malformed value would break the whole palette rather than one field.
    const hex = String(value ?? "").trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) {
      throw new BadRequestException(
        `مقدار «${field.label}» باید یک رنگ شش‌رقمی مثل #1473E6 باشد`,
      );
    }
    return hex.toUpperCase();
  }

  if (field.type === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "true" || value === "false") return value === "true";
    throw new BadRequestException(`مقدار «${field.label}» باید بله/خیر باشد`);
  }

  if (field.type === "number") {
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num)) {
      throw new BadRequestException(`مقدار «${field.label}» باید عدد باشد`);
    }
    return num;
  }

  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    throw new BadRequestException(`مقدار «${field.label}» باید متن باشد`);
  }
  return String(value).trim();
}

/** `{ "home.title": x }` → `{ home: { title: x } }`. */
function nest(flat: Record<string, SettingValue>): NestedSettings {
  const out: NestedSettings = {};
  for (const [key, value] of Object.entries(flat)) {
    const dot = key.indexOf(".");
    const group = dot === -1 ? "general" : key.slice(0, dot);
    const name = dot === -1 ? key : key.slice(dot + 1);
    (out[group] ??= {})[name] = value;
  }
  return out;
}
