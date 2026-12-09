import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Cache } from "cache-manager";
import { createHash } from "crypto";
import { IntegrationsService } from "../integrations/integrations.service";
import { PaymentGateway } from "./entities/payment.entity";

/** The "buy now, pay later" gateways that share the CPG-style API (token → verify → settle). */
export type InstallmentGateway = PaymentGateway.TOROBPAY | PaymentGateway.SNAPPPAY;

export const INSTALLMENT_GATEWAYS: readonly InstallmentGateway[] = [
  PaymentGateway.TOROBPAY,
  PaymentGateway.SNAPPPAY,
];

export function isInstallmentGateway(gateway: unknown): gateway is InstallmentGateway {
  return INSTALLMENT_GATEWAYS.includes(gateway as InstallmentGateway);
}

/** `status` values of `GET /payment/v1/status`. */
export enum InstallmentRemoteStatus {
  /** Not paid yet, or paid and waiting for our verify. */
  PENDING = "PENDING",
  /** Verified, waiting for settle. */
  VERIFY = "VERIFY",
  /** Settled — final. */
  SETTLE = "SETTLE",
  /** Failed, reverted or cancelled. */
  REVERT = "REVERT",
}

const REMOTE_STATUSES = new Set<string>(Object.values(InstallmentRemoteStatus));

/** `state` the gateway sends back to the return URL. */
export enum InstallmentCallbackState {
  OK = "OK",
  FAILED = "FAILED",
}

export interface InstallmentSettings {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  baseUrl: string;
}

interface Envelope<T> {
  successful?: boolean;
  response?: T;
  // Torob Pay's documented error shape...
  error?: { code?: number | string; message?: string; user_message?: string } | null;
  // ...and the one SnappPay (and Torob Pay's own plugin) use; both are accepted everywhere.
  errorData?: { errorCode?: number | string; message?: string } | null;
}

export interface InstallmentCartItem {
  id: string;
  name: string;
  count: number;
  /** Unit price, in Toman (converted on the way out). */
  amount: number;
  category: string;
}

export interface InstallmentPaymentRequest {
  /** Payable amount in Toman. */
  amount: number;
  /** Discount already taken off `amount`, in Toman. */
  discountAmount: number;
  /** Our id of this attempt; it comes back on the return URL. */
  transactionId: string;
  returnUrl: string;
  mobile: string;
  /** Required by gateways with `requiresAddress`; the others ignore them. */
  customerFullName?: string;
  province?: string;
  city?: string;
  address?: string;
  postalCode?: string;
  cart: {
    id: string;
    /** In Toman. */
    totalAmount: number;
    items: InstallmentCartItem[];
  };
}

export interface InstallmentEligibility {
  eligible: boolean;
  title: string;
  description: string;
}

/** A failed gateway call. `userMessage` is the provider's text meant for the customer, if any. */
export class InstallmentGatewayError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
    readonly httpStatus: number | null = null,
    readonly userMessage: string | null = null,
  ) {
    super(message);
    this.name = "InstallmentGatewayError";
  }
}

/** JWTs are valid for an hour; refreshed a little early so a call never carries a dying token. */
const TOKEN_TTL_MS = 55 * 60 * 1000;
/** Eligibility is asked on every checkout, so it must never hold the page up. */
const ELIGIBILITY_TIMEOUT_MS = 5000;

/**
 * Shared client of the instalment gateways (Torob Pay, SnappPay). Both expose the same REST
 * surface — OAuth password grant, `offer/v1/eligible`, `payment/v1/token|verify|settle|revert|
 * cancel|status` — and differ only in the details each subclass fills in.
 *
 * Credentials come from the panel («سرویس‌های جانبی»), each falling back to `.env`, and are read
 * per call so a save in the panel applies to the next request. Amounts in and out of this class
 * are in Toman; the gateways work in Rial and the conversion happens only here.
 */
export abstract class InstallmentGatewayClient {
  /** Value stored in `payments.gateway`. */
  abstract readonly gateway: InstallmentGateway;
  /** Persian name for customer-facing messages, e.g. «ترب‌پی». */
  abstract readonly label: string;
  /** Whether the token request needs the customer's address, postal code and name. */
  abstract readonly requiresAddress: boolean;
  /**
   * Whether an unsettled payment is lost. Torob Pay settles by itself after 10 minutes; SnappPay
   * reverts it, so settle is retried by the reconcile job until it goes through.
   */
  abstract readonly settleRequired: boolean;

  /** Key of the integration in the panel registry. */
  protected abstract readonly integrationKey: string;
  /** ConfigService namespace of the `.env` fallbacks (for `timeoutMs`). */
  protected abstract readonly configNamespace: string;
  /** Official address, or "" when the panel must provide one. */
  protected abstract readonly defaultBaseUrl: string;
  /** Whether `errorData.message` is written for the customer (SnappPay's is, in Persian). */
  protected readonly errorDataIsForCustomer: boolean = false;

  protected readonly logger: Logger;

  constructor(
    private readonly config: ConfigService,
    private readonly integrations: IntegrationsService,
    private readonly cache: Cache,
  ) {
    this.logger = new Logger(this.constructor.name);
  }

  /** Local amount check (Toman), so an out-of-range cart never costs a round trip. */
  abstract inAmountRange(amount: number): boolean;

  /**
   * Whether `err` is the gateway refusing a call because of the order's state (e.g. verify before
   * the customer paid). Such a refusal is answered by asking `status`; anything else is retried.
   */
  abstract isStateRefusal(err: unknown): boolean;

  /** Headers and body of `POST /api/online/v1/oauth/token`. */
  protected abstract oauthRequest(settings: InstallmentSettings): {
    headers: Record<string, string>;
    body: string;
  };

  /** Body of `POST /api/online/payment/v1/token`. */
  protected abstract tokenBody(req: InstallmentPaymentRequest): unknown;

  /** The `response` of `GET /api/online/offer/v1/eligible`. */
  protected abstract parseEligibility(res: Record<string, unknown>): InstallmentEligibility;

  /** Whether `host` (lower case) is one of the gateway's own payment page hosts. */
  protected abstract isOwnHost(host: string): boolean;

  /**
   * Whether checkout may offer the gateway at all: switched on in the panel and with every
   * credential present. Says nothing about the amount — see `eligible`.
   */
  async isAvailable(): Promise<boolean> {
    return (await this.settings()) !== null;
  }

  /**
   * `GET /api/online/offer/v1/eligible`. Never throws: any failure (switched off, outage, timeout)
   * means "do not show the option", which is the only safe answer at checkout.
   */
  async eligible(amount: number): Promise<InstallmentEligibility> {
    const none = { eligible: false, title: "", description: "" };
    if (!this.inAmountRange(amount)) return none;
    try {
      const res = await this.call<Record<string, unknown>>(
        "GET",
        `/api/online/offer/v1/eligible?amount=${toRial(amount)}`,
        undefined,
        ELIGIBILITY_TIMEOUT_MS,
      );
      return this.parseEligibility(res);
    } catch (err) {
      this.logger.warn(`eligibility check failed: ${describe(err)}`);
      return none;
    }
  }

  /**
   * `POST /api/online/payment/v1/token`: creates the order on the gateway's side and returns the
   * page the customer is sent to.
   */
  async createPayment(
    req: InstallmentPaymentRequest,
  ): Promise<{ paymentToken: string; paymentPageUrl: string }> {
    const settings = await this.requireSettings();
    const res = await this.call<{ paymentToken?: string; paymentPageUrl?: string }>(
      "POST",
      "/api/online/payment/v1/token",
      this.tokenBody(req),
    );
    if (!res.paymentToken || !res.paymentPageUrl) {
      throw new InstallmentGatewayError("token response without paymentToken/paymentPageUrl");
    }
    // Never send a customer to a page the API did not plausibly hand out.
    if (!this.isPaymentPageUrl(res.paymentPageUrl, settings.baseUrl)) {
      throw new InstallmentGatewayError(`unexpected payment page host: ${res.paymentPageUrl}`);
    }
    return { paymentToken: res.paymentToken, paymentPageUrl: res.paymentPageUrl };
  }

  /** `POST /payment/v1/verify`: paid → verified. Must happen within minutes of the payment. */
  async verify(paymentToken: string): Promise<{ transactionId: string | null }> {
    const res = await this.call<{ transactionId?: string }>(
      "POST",
      "/api/online/payment/v1/verify",
      { paymentToken },
    );
    return { transactionId: res.transactionId ?? null };
  }

  /** `POST /payment/v1/settle`: verified → settled. */
  async settle(paymentToken: string): Promise<void> {
    await this.call("POST", "/api/online/payment/v1/settle", { paymentToken });
  }

  /** `POST /payment/v1/revert`: drops a paid order that was not verified yet, with a refund. */
  async revert(paymentToken: string): Promise<void> {
    await this.call("POST", "/api/online/payment/v1/revert", { paymentToken });
  }

  /** `POST /payment/v1/cancel`: cancels a paid order (verified or settled) and refunds it. */
  async cancel(paymentToken: string): Promise<void> {
    await this.call("POST", "/api/online/payment/v1/cancel", { paymentToken });
  }

  /** `GET /payment/v1/status`. A value outside the four known ones comes back as null. */
  async status(
    paymentToken: string,
  ): Promise<{ status: InstallmentRemoteStatus | null; amount: number | null }> {
    const res = await this.call<{ status?: string; amount?: number }>(
      "GET",
      `/api/online/payment/v1/status?paymentToken=${encodeURIComponent(paymentToken)}`,
    );
    return {
      status: REMOTE_STATUSES.has(res.status ?? "")
        ? (res.status as InstallmentRemoteStatus)
        : null,
      amount: typeof res.amount === "number" ? res.amount / 10 : null,
    };
  }

  // ---------------------------------------------------------------------------

  /** Effective settings, or null while switched off or missing a credential. */
  private async settings(): Promise<InstallmentSettings | null> {
    const { enabled, values } = await this.integrations.resolve(this.integrationKey);
    if (!enabled) return null;
    const text = (key: string) => String(values[key] ?? "").trim();
    const settings: InstallmentSettings = {
      clientId: text("clientId"),
      clientSecret: text("clientSecret"),
      username: text("username"),
      password: text("password"),
      baseUrl: (text("baseUrl") || this.defaultBaseUrl).replace(/\/+$/, ""),
    };
    if (
      !settings.clientId ||
      !settings.clientSecret ||
      !settings.username ||
      !settings.password ||
      !settings.baseUrl
    ) {
      return null;
    }
    return settings;
  }

  private async requireSettings(): Promise<InstallmentSettings> {
    const settings = await this.settings();
    if (!settings) {
      throw new InstallmentGatewayError(`${this.gateway} is switched off or not configured`);
    }
    return settings;
  }

  /** One authenticated call. A 401 drops the cached JWT and is retried once with a fresh one. */
  private async call<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    timeoutMs?: number,
  ): Promise<T> {
    const settings = await this.requireSettings();
    let token = await this.accessToken(settings, timeoutMs);
    let res = await this.send(settings, method, path, token, body, timeoutMs);
    if (res.status === 401) {
      await this.cache.del(this.tokenKey(settings));
      token = await this.accessToken(settings, timeoutMs);
      res = await this.send(settings, method, path, token, body, timeoutMs);
    }
    const json = (await res.json().catch(() => ({}))) as Envelope<T>;
    if (!res.ok || json.successful !== true) {
      throw envelopeError(`${method} ${path}`, res.status, json, this.errorDataIsForCustomer);
    }
    return (json.response ?? {}) as T;
  }

  private async send(
    settings: InstallmentSettings,
    method: "GET" | "POST",
    path: string,
    token: string,
    body: unknown,
    timeoutMs?: number,
  ): Promise<Response> {
    const startedAt = Date.now();
    try {
      const res = await fetch(`${settings.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: this.timeoutSignal(timeoutMs),
      });
      this.logger.log(
        `${method} ${path.split("?")[0]} → ${res.status} in ${Date.now() - startedAt}ms`,
      );
      return res;
    } catch (err) {
      throw new InstallmentGatewayError(
        `${method} ${path.split("?")[0]} failed after ${Date.now() - startedAt}ms: ${describe(err)}`,
      );
    }
  }

  /** `POST /api/online/v1/oauth/token` with Basic client credentials; cached for 55 minutes. */
  private async accessToken(
    settings: InstallmentSettings,
    timeoutMs?: number,
  ): Promise<string> {
    const key = this.tokenKey(settings);
    const cached = await this.cache.get<string>(key);
    if (cached) return cached;

    const { headers, body } = this.oauthRequest(settings);
    let res: Response;
    try {
      res = await fetch(`${settings.baseUrl}/api/online/v1/oauth/token`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${basicAuth(settings)}`,
          Accept: "application/json",
          ...headers,
        },
        body,
        signal: this.timeoutSignal(timeoutMs),
      });
    } catch (err) {
      throw new InstallmentGatewayError(`oauth/token failed: ${describe(err)}`);
    }
    const json = (await res.json().catch(() => ({}))) as Envelope<unknown> & {
      access_token?: string;
    };
    if (!res.ok || !json.access_token) {
      throw envelopeError("oauth/token", res.status, json, false);
    }
    await this.cache.set(key, json.access_token, TOKEN_TTL_MS);
    return json.access_token;
  }

  /** Changing any credential in the panel must not keep using a token issued for the old ones. */
  private tokenKey(settings: InstallmentSettings): string {
    const fingerprint = createHash("sha256")
      .update(`${settings.baseUrl}|${settings.clientId}|${settings.clientSecret}|${settings.username}|${settings.password}`)
      .digest("hex")
      .slice(0, 16);
    return `${this.gateway}:jwt:${fingerprint}`;
  }

  private timeoutSignal(timeoutMs?: number): AbortSignal {
    return AbortSignal.timeout(
      timeoutMs ?? this.config.get<number>(`${this.configNamespace}.timeoutMs`) ?? 15000,
    );
  }

  private isPaymentPageUrl(url: string, baseUrl: string): boolean {
    try {
      const { protocol, hostname } = new URL(url);
      if (protocol !== "https:") return false;
      const host = hostname.toLowerCase();
      return this.isOwnHost(host) || host === new URL(baseUrl).hostname.toLowerCase();
    } catch {
      return false;
    }
  }
}

export function toRial(toman: number): number {
  return Math.round(Number(toman) * 10);
}

/** `host` is `domain` itself or one of its subdomains. */
export function isHostOf(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function basicAuth(settings: InstallmentSettings): string {
  return Buffer.from(`${settings.clientId}:${settings.clientSecret}`).toString("base64");
}

function envelopeError(
  what: string,
  httpStatus: number,
  json: Envelope<unknown>,
  errorDataIsForCustomer: boolean,
): InstallmentGatewayError {
  const code = json.error?.code ?? json.errorData?.errorCode ?? null;
  const message = json.error?.message ?? json.errorData?.message ?? "";
  return new InstallmentGatewayError(
    `${what} rejected: http=${httpStatus} code=${code ?? "-"} ${message}`.trim(),
    code === null ? null : String(code),
    httpStatus,
    json.error?.user_message ||
      (errorDataIsForCustomer ? json.errorData?.message : null) ||
      null,
  );
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
