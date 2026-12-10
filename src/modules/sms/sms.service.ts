import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import {
  SmsTemplate,
  SmsEvent,
  TokenField,
  TokenMap,
} from "./entities/sms-template.entity";
import {
  SmsMessage,
  SmsMessageStatus,
  SmsMessageType,
} from "./entities/sms-message.entity";
import { CreateSmsTemplateDto, UpdateSmsTemplateDto } from "./dto/sms.dto";
import { paginated } from "../../common/dto/paginated-result";
import { IntegrationsService } from "../integrations/integrations.service";
import {
  DispatchResult,
  isSmsProviderKey,
  LookupTokens,
  SmsAccountInfo,
  SmsProvider,
  SmsProviderKey,
} from "./providers/sms-provider";
import { KavenegarProvider } from "./providers/kavenegar.provider";
import {
  MelipayamakProvider,
  parsePatterns,
} from "./providers/melipayamak.provider";

/** Template name used for the post-payment purchase confirmation. */
export const PURCHASE_PAID_TEMPLATE = "purchase_paid";

/** Template name for the payment link of an admin-placed order. */
export const PAYMENT_LINK_TEMPLATE = "payment_link";

/** Template name for "your order was edited by the shop". */
export const ORDER_EDITED_TEMPLATE = "order_edited";

export type { LookupTokens, SmsAccountInfo };

export interface SendOptions {
  userId?: string;
  templateId?: string;
  campaignId?: string;
  type: SmsMessageType;
}

/**
 * Sends through the SMS service chosen on the panel's «پیامک» tab (Kavenegar or
 * Melipayamak; `SMS_PROVIDER` while unset). OTP and transactional messages are
 * templated (Kavenegar Lookup / Melipayamak shared patterns); promotional ones
 * are free text from the dedicated line. Each credential comes from the panel's
 * «سرویس‌های جانبی» page, falling back to `.env`. Missing credentials simulate
 * the SMS and log it (development environment without a line).
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);
  private warnedBadProvider = false;

  constructor(
    private readonly integrations: IntegrationsService,
    @InjectRepository(SmsTemplate)
    private readonly templateRepo: Repository<SmsTemplate>,
    @InjectRepository(SmsMessage)
    private readonly messageRepo: Repository<SmsMessage>,
  ) {}

  // ---------------------------------------------------------------------------
  // Low-level sending
  // ---------------------------------------------------------------------------

  /** The provider in use. Read per send so a save on the panel applies at once. */
  async activeProviderKey(): Promise<SmsProviderKey> {
    const { values, sources } = await this.integrations.resolve("sms");
    const key = String(values.provider ?? "");
    if (isSmsProviderKey(key)) return key;
    // The panel only saves enum values, so a bad value comes from SMS_PROVIDER in `.env`.
    if (key && !this.warnedBadProvider) {
      this.warnedBadProvider = true;
      this.logger.warn(
        `Unknown SMS provider "${key}" (${sources.provider}); sending with kavenegar. Allowed: ${Object.values(SmsProviderKey).join(", ")}`,
      );
    }
    return SmsProviderKey.KAVENEGAR;
  }

  /** A provider built from its panel values, each falling back to `.env`. */
  private async provider(key?: SmsProviderKey): Promise<SmsProvider> {
    const which = key ?? (await this.activeProviderKey());
    const { values } = await this.integrations.resolve(which);
    const text = (field: string) => String(values[field] ?? "").trim();
    if (which === SmsProviderKey.MELIPAYAMAK) {
      return new MelipayamakProvider({
        username: text("username"),
        password: text("password"),
        sender: text("sender"),
        otpBodyId: text("otpBodyId"),
        patterns: parsePatterns(text("patterns")),
      });
    }
    return new KavenegarProvider({
      apiKey: text("apiKey"),
      sender: text("sender"),
      otpTemplate: text("otpTemplate"),
    });
  }

  /** Send a verification code (OTP) with the provider's login-code template. */
  async sendOtp(phone: string, code: string): Promise<void> {
    const provider = await this.provider();
    if (!provider.otpTemplate) {
      this.logger.warn(
        `SMS not configured (${provider.label} login-code template missing in panel and .env). OTP for ${phone}: ${code}`,
      );
      return;
    }

    const result = await provider.sendTemplate(phone, provider.otpTemplate, {
      token: code,
    });
    if (result.simulated) {
      this.logger.warn(
        `SMS not configured (${provider.label} credentials missing in panel and .env). OTP for ${phone}: ${code}`,
      );
      return;
    }
    if (!result.ok) {
      this.logger.error(
        `${provider.key} OTP failed for ${phone}: ${result.error}`,
      );
      throw new Error("ارسال پیامک تأیید ناموفق بود");
    }
    this.logger.log(
      `OTP SMS sent to ${phone} via ${provider.key} (messageid=${result.providerMessageId})`,
    );
  }

  /**
   * Send a templated SMS (no dedicated line required). Only non-empty tokens
   * are sent so a template may reference just the ones it needs.
   */
  async sendLookup(
    phone: string,
    template: string,
    tokens: LookupTokens,
  ): Promise<DispatchResult> {
    const provider = await this.provider();
    const result = await provider.sendTemplate(phone, template, tokens);
    if (result.simulated) {
      this.logger.warn(
        `SMS simulated (${provider.label} credentials missing) → ${phone}: template=${template} tokens=${JSON.stringify(tokens)}`,
      );
    }
    return result;
  }

  /** Send a templated (Lookup) SMS and log it. `logBody` is the readable text stored for history. */
  async sendTemplatedMessage(
    phone: string,
    template: string,
    tokens: LookupTokens,
    opts: SendOptions & { logBody?: string },
  ): Promise<SmsMessage> {
    const result = await this.sendLookup(phone, template, tokens);
    const log = this.messageRepo.create({
      userId: opts.userId,
      phone,
      body: opts.logBody ?? `[${template}] ${JSON.stringify(tokens)}`,
      templateId: opts.templateId,
      campaignId: opts.campaignId,
      type: opts.type,
      status: result.ok ? SmsMessageStatus.SENT : SmsMessageStatus.FAILED,
      providerMessageId: result.providerMessageId,
      error: result.error,
    });
    return this.messageRepo.save(log);
  }

  /**
   * Sanitize a value for a Lookup token. Removes characters Kavenegar rejects
   * (only Persian/English letters, digits, and — when allowed — spaces survive),
   * and caps the length at 100. token/token2/token3 need allowSpaces=false.
   */
  sanitizeToken(value: string | undefined, allowSpaces = false): string {
    if (!value) return "";
    const keep = allowSpaces ? "\\s" : "";
    const cleaned = value
      .replace(new RegExp(`[^\\u0600-\\u06FFa-zA-Z0-9${keep}]`, "g"), "")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned.slice(0, 100);
  }

  /** Amount as Persian digits without a thousands separator (Lookup rejects the separator). */
  formatAmountToken(amount: number): string {
    const digits = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
    return Math.round(amount)
      .toString()
      .replace(/\d/g, (d) => digits[Number(d)]);
  }

  /**
   * Build Lookup tokens from a configurable field→slot map. `resolve` turns each
   * mapped field into its raw string; the value is sanitized per slot (only
   * token10/token20 keep spaces) and empty results are dropped.
   */
  buildTokensFromMap(
    tokenMap: TokenMap | null | undefined,
    resolve: (field: TokenField) => string,
  ): LookupTokens {
    if (!tokenMap) return {};
    const out: LookupTokens = {};
    for (const [slot, field] of Object.entries(tokenMap)) {
      if (!field) continue;
      const allowSpaces = slot === "token10" || slot === "token20";
      const value = this.sanitizeToken(
        resolve(field as TokenField),
        allowSpaces,
      );
      if (value) out[slot as keyof LookupTokens] = value;
    }
    return out;
  }

  /** Send a free-text SMS from the dedicated line (or simulate it). */
  private async dispatch(
    phone: string,
    message: string,
  ): Promise<DispatchResult> {
    const provider = await this.provider();
    const result = await provider.sendText(phone, message);
    if (result.simulated) {
      this.logger.warn(
        `SMS simulated (${provider.label} credentials/sender line missing) → ${phone}: ${message}`,
      );
    }
    return result;
  }

  /**
   * Checks the configured credentials and returns the account's credit. `key`
   * tests a provider before it is switched to; the active one otherwise.
   */
  async getAccountInfo(key?: SmsProviderKey): Promise<SmsAccountInfo> {
    const provider = await this.provider(key);
    return { ...(await provider.accountInfo()), provider: provider.key };
  }

  /** Send an SMS and log it. */
  async sendMessage(
    phone: string,
    message: string,
    opts: SendOptions,
  ): Promise<SmsMessage> {
    const result = await this.dispatch(phone, message);
    const log = this.messageRepo.create({
      userId: opts.userId,
      phone,
      body: message,
      templateId: opts.templateId,
      campaignId: opts.campaignId,
      type: opts.type,
      status: result.ok ? SmsMessageStatus.SENT : SmsMessageStatus.FAILED,
      providerMessageId: result.providerMessageId,
      error: result.error,
    });
    return this.messageRepo.save(log);
  }

  /** Bulk send (for a campaign); each message is logged separately. Output: success/failure counts. */
  async sendBulk(
    items: { phone: string; message: string; userId?: string }[],
    opts: Omit<SendOptions, "userId">,
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;
    // Small batches to avoid concurrent load
    const chunkSize = 50;
    for (let i = 0; i < items.length; i += chunkSize) {
      const chunk = items.slice(i, i + chunkSize);
      const results = await Promise.all(
        chunk.map((it) =>
          this.sendMessage(it.phone, it.message, {
            ...opts,
            userId: it.userId,
          }),
        ),
      );
      for (const r of results) {
        if (r.status === SmsMessageStatus.SENT) sent++;
        else failed++;
      }
    }
    return { sent, failed };
  }

  /** Replace the template's placeholders with real values. */
  renderTemplate(
    body: string,
    vars: Record<string, string | undefined>,
  ): string {
    return body.replace(/\{(\w+)\}/g, (_m, key: string) => vars[key] ?? "");
  }

  // ---------------------------------------------------------------------------
  // Template management
  // ---------------------------------------------------------------------------

  findTemplates() {
    return this.templateRepo.find({ order: { createdAt: "DESC" } });
  }

  async findTemplate(id: string): Promise<SmsTemplate> {
    const t = await this.templateRepo.findOne({ where: { id } });
    if (!t) throw new NotFoundException("قالب پیامک یافت نشد");
    return t;
  }

  /** The active template matching an event (for transactional triggers). */
  findActiveTemplate(event: SmsEvent, orderStatus?: string) {
    const qb = this.templateRepo
      .createQueryBuilder("t")
      .where("t.event = :event", { event })
      .andWhere("t.isActive = true");
    if (event === SmsEvent.ORDER_STATUS) {
      qb.andWhere("(t.orderStatus = :st OR t.orderStatus IS NULL)", {
        st: orderStatus,
      }).orderBy("t.orderStatus", "ASC", "NULLS LAST"); // Specific template takes precedence over the generic one
    }
    return qb.getOne();
  }

  createTemplate(dto: CreateSmsTemplateDto) {
    return this.templateRepo.save(this.templateRepo.create(dto));
  }

  async updateTemplate(id: string, dto: UpdateSmsTemplateDto) {
    await this.findTemplate(id);
    await this.templateRepo.update(id, dto);
    return this.findTemplate(id);
  }

  async removeTemplate(id: string): Promise<void> {
    await this.findTemplate(id);
    await this.templateRepo.delete(id);
  }

  /** Sample values used when test-sending a template. */
  private sampleFieldValue(field: TokenField): string {
    switch (field) {
      case TokenField.FIRST_NAME:
        return "کاربر نمونه";
      case TokenField.FULL_NAME:
        return "کاربر نمونه آزمایشی";
      case TokenField.PET_NAME:
        return "میو";
      case TokenField.ORDER_NUMBER:
        return "PL0000000";
      case TokenField.AMOUNT:
        return this.formatAmountToken(100000);
      case TokenField.STATUS_LABEL:
        return "ارسال شد";
      case TokenField.PAYMENT_CODE:
        return "ab23cd45ef67";
      default:
        return "";
    }
  }

  /** Send a test of a template to a phone number. */
  async sendTest(templateId: string, phone: string): Promise<SmsMessage> {
    const template = await this.findTemplate(templateId);
    const logBody = template.body
      ? this.renderTemplate(template.body, {
          name: "کاربر نمونه",
          pet: "میو",
          orderNumber: "PL-000-0000",
          status: "نمونه",
          amount: "۱۰۰٬۰۰۰",
        })
      : "پیامک آزمایشی";

    // Promotional templates still use the free-text line.
    if (template.event === SmsEvent.PROMOTIONAL) {
      return this.sendMessage(phone, logBody, {
        templateId,
        type: SmsMessageType.TRANSACTIONAL,
      });
    }

    // Transactional templates are sent templated (no dedicated line needed); the
    // template name is the order status (or the purchase-paid constant), and
    // tokens follow the template's own field→slot map.
    const lookupTemplate =
      template.event === SmsEvent.PURCHASE_PAID
        ? PURCHASE_PAID_TEMPLATE
        : template.event === SmsEvent.PAYMENT_LINK
          ? PAYMENT_LINK_TEMPLATE
          : template.event === SmsEvent.ORDER_EDITED
            ? ORDER_EDITED_TEMPLATE
            : (template.orderStatus ?? "processing");
    const tokens = this.buildTokensFromMap(template.tokenMap, (field) =>
      this.sampleFieldValue(field),
    );
    return this.sendTemplatedMessage(phone, lookupTemplate, tokens, {
      templateId,
      type: SmsMessageType.TRANSACTIONAL,
      logBody,
    });
  }

  // ---------------------------------------------------------------------------
  // Stats and logs
  // ---------------------------------------------------------------------------

  async getStats() {
    const total = await this.messageRepo.count();
    const sent = await this.messageRepo.count({
      where: { status: SmsMessageStatus.SENT },
    });
    const failed = await this.messageRepo.count({
      where: { status: SmsMessageStatus.FAILED },
    });
    const byType = await this.messageRepo
      .createQueryBuilder("m")
      .select("m.type", "type")
      .addSelect("COUNT(*)", "count")
      .groupBy("m.type")
      .getRawMany<{ type: string; count: string }>();
    const typeBreakdown: Record<string, number> = {};
    for (const r of byType) typeBreakdown[r.type] = Number(r.count);
    return {
      totalSent: sent,
      totalFailed: failed,
      total,
      successRate: total ? Math.round((sent / total) * 100) : 0,
      typeBreakdown,
    };
  }

  async getMessages(page = 1, limit = 20) {
    const [items, total] = await this.messageRepo.findAndCount({
      order: { createdAt: "DESC" },
      skip: (page - 1) * limit,
      take: Math.min(limit, 100),
    });
    return paginated(items, total, page, limit);
  }
}
