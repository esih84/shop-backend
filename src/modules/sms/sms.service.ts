import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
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

/** Kavenegar Lookup template name used for the post-payment purchase confirmation. */
export const PURCHASE_PAID_TEMPLATE = "purchase_paid";

/** Kavenegar Lookup template name for the payment link of an admin-placed order. */
export const PAYMENT_LINK_TEMPLATE = "payment_link";

interface KavenegarLookupResponse {
  return?: { status?: number; message?: string };
  entries?: Array<{ messageid?: number; status?: number; statustext?: string }>;
}

interface DispatchResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
  simulated?: boolean;
}

/**
 * Kavenegar Lookup tokens. token/token2/token3 must not contain spaces;
 * token10 allows up to 5 spaces and token20 up to 8. All are capped at 100 chars.
 */
export interface LookupTokens {
  token?: string;
  token2?: string;
  token3?: string;
  token10?: string;
  token20?: string;
}

/**
 * Node's fetch (undici) throws a generic "fetch failed" and hides the real reason
 * in `err.cause` (e.g. ETIMEDOUT/ENOTFOUND/ECONNREFUSED, or a TLS error). Surface
 * it so a network failure is distinguishable from a Kavenegar API rejection.
 */
function describeFetchError(err: unknown): string {
  const e = err as { message?: string; cause?: { code?: string; message?: string } };
  const cause = e?.cause;
  const detail = cause?.code ?? cause?.message;
  return detail ? `${e.message} (${detail})` : (e?.message ?? String(err));
}

export interface SendOptions {
  userId?: string;
  templateId?: string;
  campaignId?: string;
  type: SmsMessageType;
}

/**
 * Kavenegar SMS service. OTP uses the Lookup service; transactional and
 * promotional messages use the send service (dedicated SMS_SENDER line). If the key/line is not configured
 * the SMS is simulated and logged (development environment without a line).
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(SmsTemplate)
    private readonly templateRepo: Repository<SmsTemplate>,
    @InjectRepository(SmsMessage)
    private readonly messageRepo: Repository<SmsMessage>,
  ) {}

  // ---------------------------------------------------------------------------
  // Low-level sending
  // ---------------------------------------------------------------------------

  /** Send a verification code (OTP) via the Kavenegar Lookup service. */
  async sendOtp(phone: string, code: string): Promise<void> {
    const template = this.configService.get<string>("app.smsTemplate");
    if (!template) {
      this.logger.warn(
        `SMS not configured (SMS_TEMPLATE missing). OTP for ${phone}: ${code}`,
      );
      return;
    }

    const result = await this.sendLookup(phone, template, { token: code });
    if (result.simulated) {
      this.logger.warn(
        `SMS not configured (SMS_API_KEY missing). OTP for ${phone}: ${code}`,
      );
      return;
    }
    if (!result.ok) {
      this.logger.error(
        `Kavenegar lookup failed for ${phone}: ${result.error}`,
      );
      throw new Error("ارسال پیامک تأیید ناموفق بود");
    }
    this.logger.log(
      `OTP SMS sent to ${phone} (messageid=${result.providerMessageId})`,
    );
  }

  /**
   * Send a templated SMS via the Kavenegar Lookup service (no dedicated line required).
   * Only non-empty tokens are sent so a template may reference just the ones it needs.
   */
  async sendLookup(
    phone: string,
    template: string,
    tokens: LookupTokens,
  ): Promise<DispatchResult> {
    const apiKey = this.configService.get<string>("app.smsApiKey");
    if (!apiKey) {
      this.logger.warn(
        `SMS simulated (SMS_API_KEY missing) → ${phone}: template=${template} tokens=${JSON.stringify(tokens)}`,
      );
      return { ok: true, simulated: true, providerMessageId: "simulated" };
    }

    let url =
      `https://api.kavenegar.com/v1/${apiKey}/verify/lookup.json` +
      `?receptor=${encodeURIComponent(phone)}` +
      `&template=${encodeURIComponent(template)}`;
    for (const [key, value] of Object.entries(tokens)) {
      if (value) url += `&${key}=${encodeURIComponent(value)}`;
    }

    try {
      const response = await fetch(url, {
        method: "GET",
        signal: AbortSignal.timeout(15000),
      });
      const body = (await response
        .json()
        .catch(() => ({}))) as KavenegarLookupResponse;
      const status = body?.return?.status;
      if (!response.ok || status !== 200) {
        return {
          ok: false,
          error: `status=${status} message=${body?.return?.message}`,
        };
      }
      return {
        ok: true,
        providerMessageId: String(body?.entries?.[0]?.messageid ?? ""),
      };
    } catch (err) {
      return { ok: false, error: describeFetchError(err) };
    }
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

  /** Send a free-text SMS via the Kavenegar send service (or simulate it). */
  private async dispatch(
    phone: string,
    message: string,
  ): Promise<DispatchResult> {
    const apiKey = this.configService.get<string>("app.smsApiKey");
    const sender = this.configService.get<string>("app.smsSender");

    if (!apiKey || !sender) {
      this.logger.warn(
        `SMS simulated (SMS_API_KEY/SMS_SENDER missing) → ${phone}: ${message}`,
      );
      return { ok: true, simulated: true, providerMessageId: "simulated" };
    }

    const url =
      `https://api.kavenegar.com/v1/${apiKey}/sms/send.json` +
      `?receptor=${encodeURIComponent(phone)}` +
      `&sender=${encodeURIComponent(sender)}` +
      `&message=${encodeURIComponent(message)}`;

    try {
      const response = await fetch(url, {
        method: "GET",
        signal: AbortSignal.timeout(15000),
      });
      const body = (await response
        .json()
        .catch(() => ({}))) as KavenegarLookupResponse;
      const status = body?.return?.status;
      if (!response.ok || status !== 200) {
        return {
          ok: false,
          error: `status=${status} message=${body?.return?.message}`,
        };
      }
      return {
        ok: true,
        providerMessageId: String(body?.entries?.[0]?.messageid ?? ""),
      };
    } catch (err) {
      return { ok: false, error: describeFetchError(err) };
    }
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

    // Transactional templates go through Lookup (no dedicated line needed); the
    // Kavenegar template name is the order status (or the purchase-paid constant),
    // and tokens follow the template's own field→slot map.
    const lookupTemplate =
      template.event === SmsEvent.PURCHASE_PAID
        ? PURCHASE_PAID_TEMPLATE
        : template.event === SmsEvent.PAYMENT_LINK
          ? PAYMENT_LINK_TEMPLATE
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
