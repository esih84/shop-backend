import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cache, CACHE_MANAGER } from "@nestjs/cache-manager";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";
import { AuditLogService } from "../audit-log/audit-log.service";
import { diffFields } from "../audit-log/audit-diff";
import { Integration } from "./entities/integration.entity";
import { UpdateIntegrationDto } from "./dto/integrations.dto";
import {
  INTEGRATION_DEFINITIONS,
  INTEGRATIONS,
  IntegrationDefinition,
  IntegrationField,
  IntegrationValue,
  VerificationFile,
  defaultConfig,
} from "./integrations.definitions";
import { IntegrationsCrypto, maskSecret } from "./integrations-crypto";

/** Bump the suffix if the cached shape changes. */
const INTEGRATIONS_CACHE_KEY = "integrations:v2";

/** One day — the storefront refreshes on the same cadence. */
const INTEGRATIONS_TTL_MS = 24 * 60 * 60 * 1000;

/** The Next.js cache tag the storefront tags its integrations fetch with. */
const INTEGRATIONS_REVALIDATE_TAG = "integrations";

/** Verification files are a few bytes; anything bigger is not one. */
export const VERIFICATION_FILE_MAX_BYTES = 64 * 1024;

/** Served at the storefront root, so the name must be a plain file name. */
const VERIFICATION_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(txt|html?)$/i;

/** Names the storefront already answers itself. */
const RESERVED_FILE_NAMES = new Set(["robots.txt"]);

/** Stored state: `secret` values are ciphertext here, never plain text. */
export interface IntegrationState {
  enabled: boolean;
  config: Record<string, IntegrationValue>;
}

/** Where a field's effective value comes from. */
export type FieldSource = "panel" | "env" | "none";

/** What the backend services use: the panel value, else the `.env` value. */
export interface ResolvedIntegration {
  enabled: boolean;
  values: Record<string, IntegrationValue>;
  sources: Record<string, FieldSource>;
}

/** Per-field status for the panel. `hint` is the masked secret or the `.env` value in use. */
export interface AdminFieldStatus {
  source: FieldSource;
  hint?: string;
}

export interface AdminIntegrationState {
  enabled: boolean;
  /** Stored values; secrets are always "" (the panel only sees `fields[key].hint`). */
  config: Record<string, IntegrationValue>;
  fields: Record<string, AdminFieldStatus>;
  /** False when INTEGRATIONS_ENC_KEY is missing, so secrets cannot be saved. */
  canStoreSecrets: boolean;
}

/** Public payload: enabled integrations only, public fields only. */
export type PublicIntegrations = Record<
  string,
  Record<string, IntegrationValue>
>;

export interface IntegrationWriteResult {
  state: AdminIntegrationState;
  storefrontRefreshed: boolean;
}

@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);
  private readonly crypto: IntegrationsCrypto;

  constructor(
    @InjectRepository(Integration)
    private readonly integrationRepo: Repository<Integration>,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    private readonly storefront: StorefrontRevalidateService,
    private readonly auditLog: AuditLogService,
    private readonly configService: ConfigService,
  ) {
    this.crypto = new IntegrationsCrypto(
      this.configService.get<string>("app.integrationsEncKey") ?? "",
    );
  }

  /** Every registered integration's state, stored values merged over the registry defaults. */
  async getAll(): Promise<Record<string, IntegrationState>> {
    const cached = await this.cacheManager.get<
      Record<string, IntegrationState>
    >(INTEGRATIONS_CACHE_KEY);
    // A cache written before a new integration was registered lacks its key; rebuild it.
    if (cached && INTEGRATIONS.every((def) => cached[def.key])) return cached;

    const rows = new Map(
      (await this.integrationRepo.find()).map((row) => [row.key, row]),
    );
    const states: Record<string, IntegrationState> = {};
    for (const def of INTEGRATIONS) {
      const row = rows.get(def.key);
      const config = defaultConfig(def);
      // Only fields still in the registry are read back; removed ones are dropped.
      for (const field of def.fields) {
        if (row?.config && field.key in row.config) {
          config[field.key] = row.config[field.key];
        }
      }
      states[def.key] = {
        enabled: def.alwaysOn || (row?.enabled ?? def.defaultEnabled ?? false),
        config,
      };
    }

    await this.cacheManager.set(
      INTEGRATIONS_CACHE_KEY,
      states,
      INTEGRATIONS_TTL_MS,
    );
    return states;
  }

  /**
   * What the storefront may see. An enabled integration whose required fields
   * are somehow empty is left out, so the storefront never renders a broken tag.
   */
  async getPublic(): Promise<PublicIntegrations> {
    const states = await this.getAll();
    const out: PublicIntegrations = {};
    for (const def of INTEGRATIONS) {
      const state = states[def.key];
      if (!state.enabled || this.missingRequired(def, state.config).length) continue;
      const fields = def.fields.filter((field) => field.public);
      if (!fields.length && !def.publicWhenEnabled) continue;
      out[def.key] = Object.fromEntries(
        fields.map((field) => [field.key, state.config[field.key]]),
      );
    }
    return out;
  }

  /**
   * The effective configuration of one integration for the backend services:
   * secrets decrypted, and every empty field replaced by its `.env` value.
   */
  async resolve(key: string): Promise<ResolvedIntegration> {
    const def = this.definition(key);
    const state = (await this.getAll())[key];
    const values: Record<string, IntegrationValue> = {};
    const sources: Record<string, FieldSource> = {};
    for (const field of def.fields) {
      const { value, source } = this.resolveField(
        def,
        field,
        state.config[field.key],
      );
      values[field.key] = value;
      sources[field.key] = source;
    }
    return { enabled: state.enabled, values, sources };
  }

  /** One integration for its panel tab: definition, stored values and where each value comes from. */
  async getForAdmin(key: string) {
    const def = this.definition(key);
    return { definition: def, state: await this.adminState(def) };
  }

  /** Every uploaded verification file, for the storefront to serve at its root. */
  async getVerificationFiles(): Promise<VerificationFile[]> {
    const states = await this.getAll();
    const files: VerificationFile[] = [];
    for (const def of INTEGRATIONS) {
      for (const field of def.fields) {
        const file = asFile(states[def.key].config[field.key]);
        if (field.type === "file" && file) files.push(file);
      }
    }
    return files;
  }

  async update(
    key: string,
    dto: UpdateIntegrationDto,
  ): Promise<IntegrationWriteResult> {
    const def = this.definition(key);
    const before = (await this.getAll())[key];
    const config = { ...before.config };

    const entries = Object.entries(dto.config ?? {});
    const fields = new Map(def.fields.map((f) => [f.key, f]));
    const unknown = [
      ...entries.map(([field]) => field),
      ...(dto.clear ?? []),
    ].filter((field) => !fields.has(field));
    if (unknown.length) {
      throw new BadRequestException(`فیلد ناشناخته: ${unknown.join("، ")}`);
    }

    for (const [fieldKey, value] of entries) {
      const field = fields.get(fieldKey)!;
      if (field.type === "file") {
        throw new BadRequestException(
          `«${field.label}» را با دکمه‌ی آپلود بفرستید`,
        );
      }
      if (field.type === "secret") {
        // An empty secret input means "keep the saved one"; clearing goes through `clear`.
        const text = coerce(field, value) as string;
        if (!text) continue;
        if (!this.crypto.available) {
          throw new BadRequestException(
            "کلید رمزنگاری سرور (INTEGRATIONS_ENC_KEY) تنظیم نشده؛ فیلدهای محرمانه ذخیره نمی‌شوند",
          );
        }
        config[fieldKey] = this.crypto.encrypt(text);
        continue;
      }
      config[fieldKey] = coerce(field, value);
    }

    // Clearing a field hands it back to `.env` (or removes the file).
    for (const fieldKey of dto.clear ?? []) {
      config[fieldKey] = fields.get(fieldKey)!.type === "file" ? null : "";
    }

    const enabled = def.alwaysOn || (dto.enabled ?? before.enabled);
    if (enabled) {
      const missing = this.missingRequired(def, config);
      if (missing.length) {
        throw new BadRequestException(
          `برای فعال‌سازی ${def.label} این موارد لازم است: ${missing.join("، ")}`,
        );
      }
    }

    return this.save(def, before, { enabled: Boolean(enabled), config });
  }

  /** Stores an uploaded verification file in a `file` field. */
  async uploadFile(
    key: string,
    fieldKey: string,
    file: Express.Multer.File | undefined,
  ): Promise<IntegrationWriteResult> {
    const def = this.definition(key);
    const field = def.fields.find((f) => f.key === fieldKey);
    if (!field || field.type !== "file") {
      throw new BadRequestException(`فیلد ناشناخته: ${fieldKey}`);
    }
    if (!file) throw new BadRequestException("فایلی ارسال نشد");

    const name = file.originalname.trim();
    if (
      !VERIFICATION_FILE_NAME.test(name) ||
      RESERVED_FILE_NAMES.has(name.toLowerCase())
    ) {
      throw new BadRequestException(
        "فقط فایل ‎.txt یا ‎.html با نام انگلیسی (حروف، عدد، - و _) پذیرفته می‌شود",
      );
    }
    if (file.size > VERIFICATION_FILE_MAX_BYTES) {
      throw new BadRequestException(
        "حجم فایل تأیید نباید از ۶۴ کیلوبایت بیشتر باشد",
      );
    }
    const content = file.buffer.toString("utf8");
    if (content.includes("\u0000")) {
      throw new BadRequestException("فایل تأیید باید متنی باشد");
    }

    const states = await this.getAll();
    const clash = INTEGRATIONS.find((other) =>
      other.fields.some(
        (f) =>
          f.type === "file" &&
          !(other.key === key && f.key === fieldKey) &&
          asFile(states[other.key].config[f.key])?.name.toLowerCase() ===
            name.toLowerCase(),
      ),
    );
    if (clash) {
      throw new BadRequestException(
        `فایلی با همین نام برای ${clash.label} ثبت شده است`,
      );
    }

    const before = states[key];
    return this.save(def, before, {
      enabled: before.enabled,
      config: { ...before.config, [fieldKey]: { name, content } },
    });
  }

  private async save(
    def: IntegrationDefinition,
    before: IntegrationState,
    next: IntegrationState,
  ): Promise<IntegrationWriteResult> {
    await this.integrationRepo.upsert(
      { key: def.key, enabled: next.enabled, config: next.config },
      ["key"],
    );
    const storefrontRefreshed = await this.invalidate();
    const after = (await this.getAll())[def.key];

    this.auditLog.record({
      action: "integration.update",
      entityType: "integration",
      entityId: def.key,
      entityLabel: def.label,
      changes: diffFields(
        { enabled: before.enabled, ...auditView(def, before.config) },
        { enabled: after.enabled, ...auditView(def, after.config) },
        ["enabled", ...def.fields.map((f) => f.key)],
      ),
    });
    return { state: await this.adminState(def), storefrontRefreshed };
  }

  private async adminState(
    def: IntegrationDefinition,
  ): Promise<AdminIntegrationState> {
    const state = (await this.getAll())[def.key];
    const config: Record<string, IntegrationValue> = {};
    const fields: Record<string, AdminFieldStatus> = {};
    for (const field of def.fields) {
      const stored = state.config[field.key];
      const { value, source } = this.resolveField(def, field, stored);
      config[field.key] = field.type === "secret" ? "" : stored;
      const status: AdminFieldStatus = { source };
      if (field.type === "secret") {
        if (source !== "none") status.hint = maskSecret(String(value));
      } else if (source === "env") {
        status.hint = String(value);
      }
      fields[field.key] = status;
    }
    return {
      enabled: state.enabled,
      config,
      fields,
      canStoreSecrets: this.crypto.available,
    };
  }

  /** Panel value (decrypted) when set, else the `.env` value, else the registry default. */
  private resolveField(
    def: IntegrationDefinition,
    field: IntegrationField,
    stored: IntegrationValue,
  ): { value: IntegrationValue; source: FieldSource } {
    let value = stored;
    if (field.type === "secret" && typeof stored === "string" && stored) {
      value = this.crypto.decrypt(stored);
      if (value === null) {
        // Key missing or rotated: the saved secret is unreadable, so `.env` takes over.
        this.logger.error(
          `Cannot decrypt ${def.key}.${field.key}; check INTEGRATIONS_ENC_KEY. Falling back to .env`,
        );
        value = "";
      }
    }
    if (!isEmpty(value)) return { value, source: "panel" };

    if (field.env) {
      const fromEnv = this.configService.get<IntegrationValue>(field.env);
      if (fromEnv !== undefined && !isEmpty(fromEnv)) {
        return { value: fromEnv, source: "env" };
      }
    }
    return { value: field.type === "file" ? null : field.default, source: "none" };
  }

  /** Labels of required fields empty both in the panel and in `.env`. */
  private missingRequired(
    def: IntegrationDefinition,
    config: Record<string, IntegrationValue>,
  ): string[] {
    return def.fields
      .filter(
        (f) =>
          f.required &&
          isEmpty(config[f.key]) &&
          (!f.env || isEmpty(this.configService.get<IntegrationValue>(f.env))),
      )
      .map((f) => f.label);
  }

  private definition(key: string): IntegrationDefinition {
    const def = INTEGRATION_DEFINITIONS.get(key);
    if (!def) throw new NotFoundException(`سرویس ناشناخته: ${key}`);
    return def;
  }

  /** Drops both cache layers; resolves to whether the storefront's was dropped too. */
  private async invalidate(): Promise<boolean> {
    await this.cacheManager.del(INTEGRATIONS_CACHE_KEY);
    return this.storefront.revalidate(INTEGRATIONS_REVALIDATE_TAG);
  }
}

/** Labels of required fields that are empty. */
function isEmpty(value: IntegrationValue | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "boolean") return false;
  if (typeof value === "object") return !value.name;
  return !String(value).trim();
}

function asFile(value: IntegrationValue | undefined): VerificationFile | null {
  return value && typeof value === "object" && value.name ? value : null;
}

/** What the activity log may show: secrets and file contents are reduced to a marker. */
function auditView(
  def: IntegrationDefinition,
  config: Record<string, IntegrationValue>,
): Record<string, IntegrationValue> {
  return Object.fromEntries(
    def.fields.map((f) => {
      const value = config[f.key];
      if (f.type === "secret") {
        // The ciphertext changes on every save, so log a short slice of it: it differs
        // only when the secret was re-saved, and reveals nothing about the plain text.
        return [f.key, isEmpty(value) ? "" : `تنظیم شده (${String(value).slice(-6)})`];
      }
      if (f.type === "file") return [f.key, asFile(value)?.name ?? ""];
      return [f.key, value];
    }),
  );
}

/** Narrows a submitted value to its field's type and checks its pattern. */
function coerce(field: IntegrationField, value: unknown): IntegrationValue {
  if (field.type === "select") {
    const choice = value === null || value === undefined ? "" : String(value);
    if (!field.options?.some((o) => o.value === choice)) {
      throw new BadRequestException(`مقدار «${field.label}» معتبر نیست`);
    }
    return choice;
  }

  if (field.type === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "true" || value === "false") return value === "true";
    throw new BadRequestException(`مقدار «${field.label}» باید بله/خیر باشد`);
  }

  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    throw new BadRequestException(`مقدار «${field.label}» باید متن باشد`);
  }
  const text = String(value).trim();
  if (text && field.pattern && !new RegExp(field.pattern).test(text)) {
    throw new BadRequestException(
      field.patternMessage ?? `مقدار «${field.label}» معتبر نیست`,
    );
  }
  const problem = text && field.validate ? field.validate(text) : null;
  if (problem) throw new BadRequestException(problem);
  return text;
}
