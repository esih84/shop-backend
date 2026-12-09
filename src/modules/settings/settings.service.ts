import { Inject, Injectable, BadRequestException } from "@nestjs/common";
import { Cache, CACHE_MANAGER } from "@nestjs/cache-manager";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";
import { SiteSetting } from "./entities/site-setting.entity";
import { AuditLogService } from "../audit-log/audit-log.service";
import { EventBus } from "../../common/events/event-bus";
import { SETTINGS_CHANGED } from "../../common/contracts/settings-events.contract";
import { diffFields } from "../audit-log/audit-diff";
import { UpdateSettingsDto } from "./dto/settings.dto";
import {
  DEFAULT_SETTINGS,
  SETTING_FIELDS,
  SETTING_GROUPS,
  SETTING_ICONS,
  SettingField,
  SettingLink,
  SettingListItem,
  SettingValue,
} from "./settings.definitions";

const SETTING_ICON_KEYS = new Set(SETTING_ICONS.map((icon) => icon.value));

/**
 * Cache key for the merged settings map. It carries a fingerprint of the registry's keys, so a
 * deploy that adds or removes a setting reads a fresh entry at once instead of serving the old
 * map (without the new keys) until the daily expiry. Bump the version if the shape of the cached
 * value ever changes in another way.
 */
const SETTINGS_CACHE_KEY = `site-settings:v2:${registryFingerprint([...SETTING_FIELDS.keys()])}`;

/** A short, stable hash of the setting keys (djb2 over the sorted, joined keys). */
function registryFingerprint(keys: string[]): string {
  let hash = 5381;
  for (const char of [...keys].sort().join("|")) {
    hash = ((hash << 5) + hash + char.charCodeAt(0)) | 0;
  }
  return (hash >>> 0).toString(36);
}

/** One day — the storefront refreshes on the same cadence. */
const SETTINGS_TTL_MS = 24 * 60 * 60 * 1000;

/** The Next.js cache tag the storefront tags its settings fetch with. */
const SETTINGS_REVALIDATE_TAG = "site-settings";

/** The public payload: dotted keys nested back into groups. */
export type NestedSettings = Record<string, Record<string, SettingValue>>;

/**
 * What a write returns. `storefrontRefreshed` is false when the storefront could
 * not be told to drop its cache, so the panel can warn that the edit will only
 * show up at the next daily refresh instead of pretending it is live.
 */
export interface SettingsWriteResult {
  values: Record<string, SettingValue>;
  storefrontRefreshed: boolean;
}

@Injectable()
export class SettingsService {
  constructor(
    @InjectRepository(SiteSetting)
    private readonly settingRepo: Repository<SiteSetting>,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    private readonly storefront: StorefrontRevalidateService,
    private readonly auditLog: AuditLogService,
    private readonly events: EventBus,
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
    return {
      groups: SETTING_GROUPS,
      values: await this.getFlat(),
      icons: SETTING_ICONS,
    };
  }

  /** Writes the given keys and returns the refreshed flat map. */
  async update(dto: UpdateSettingsDto): Promise<SettingsWriteResult> {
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

    // The previous values come from the day-long settings cache (read before the write drops it).
    const before = await this.getFlat();

    // upsert so a key that was never overridden is inserted and one that was is updated.
    await this.settingRepo.upsert(rows, ["key"]);
    const storefrontRefreshed = await this.invalidate();
    const values = await this.getFlat();
    this.events.publish(SETTINGS_CHANGED, {
      keys: rows.map((r) => r.key),
      at: new Date(),
    });
    this.auditLog.record({
      action: "settings.update",
      entityType: "settings",
      changes: diffFields(before, values, rows.map((r) => r.key)),
    });
    return { values, storefrontRefreshed };
  }

  /** Drops the stored overrides so the registry defaults take over again. */
  async reset(keys?: string[]): Promise<SettingsWriteResult> {
    if (keys?.length) {
      const unknown = keys.filter((key) => !SETTING_FIELDS.has(key));
      if (unknown.length) {
        throw new BadRequestException(`تنظیم ناشناخته: ${unknown.join("، ")}`);
      }
      await this.settingRepo.delete({ key: In(keys) });
    } else {
      await this.settingRepo.clear();
    }
    this.auditLog.record({
      action: "settings.reset",
      entityType: "settings",
      meta: { keys: keys?.length ? keys : "all" },
    });
    const storefrontRefreshed = await this.invalidate();
    this.events.publish(SETTINGS_CHANGED, {
      keys: keys?.length ? keys : null,
      at: new Date(),
    });
    return { values: await this.getFlat(), storefrontRefreshed };
  }

  /**
   * Drops both cache layers; resolves to whether the storefront's was dropped
   * too (when it was not, the edit still lands within a day on its own).
   */
  private async invalidate(): Promise<boolean> {
    await this.cacheManager.del(SETTINGS_CACHE_KEY);
    return this.storefront.revalidate(SETTINGS_REVALIDATE_TAG);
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

  if (field.type === "list") {
    if (!Array.isArray(value)) {
      throw new BadRequestException(`مقدار «${field.label}» باید فهرست باشد`);
    }
    const itemFields = field.itemFields ?? [];
    return value
      .map((row) => {
        const source = (row ?? {}) as Record<string, unknown>;
        // Only the declared columns are kept, so a row can never smuggle extra keys
        // into the public payload.
        const item: SettingListItem = {};
        for (const itemField of itemFields) {
          const raw = source[itemField.key];
          item[itemField.key] =
            raw === null || raw === undefined || typeof raw === "object"
              ? ""
              : String(raw).trim();
        }
        return item;
      })
      .filter((item) => {
        // Rows the admin left blank, or without a required value, are dropped
        // rather than rendered half-empty.
        if (itemFields.every((f) => !item[f.key])) return false;
        return itemFields.every((f) => !f.required || item[f.key]);
      })
      .map((item) => {
        for (const itemField of itemFields) {
          if (
            itemField.type === "icon" &&
            item[itemField.key] &&
            !SETTING_ICON_KEYS.has(item[itemField.key])
          ) {
            throw new BadRequestException(
              `آیکون «${item[itemField.key]}» در «${field.label}» شناخته نشد`,
            );
          }
        }
        return item;
      });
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

  if (field.type === "select") {
    // Only a listed choice may be stored; the storefront maps each one to a fixed look.
    const choice = String(value ?? "").trim();
    if (!field.options?.some((option) => option.value === choice)) {
      throw new BadRequestException(`گزینه‌ی «${choice}» برای «${field.label}» مجاز نیست`);
    }
    return choice;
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
