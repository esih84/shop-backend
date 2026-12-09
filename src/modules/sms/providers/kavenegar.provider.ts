import {
  describeFetchError,
  DispatchResult,
  LookupTokens,
  SmsAccountInfo,
  SmsProvider,
  SmsProviderKey,
} from "./sms-provider";

interface KavenegarResponse {
  return?: { status?: number; message?: string };
  entries?: Array<{ messageid?: number; status?: number; statustext?: string }>;
}

interface KavenegarAccountResponse {
  return?: { status?: number; message?: string };
  entries?: { remaincredit?: number; expiredate?: number; type?: string };
}

export interface KavenegarCredentials {
  apiKey: string;
  sender: string;
  otpTemplate: string;
}

/**
 * Kavenegar. Templated SMS use the Lookup service (template names approved in the
 * Kavenegar panel, no dedicated line needed); free text uses the send service.
 */
export class KavenegarProvider implements SmsProvider {
  readonly key = SmsProviderKey.KAVENEGAR;
  readonly label = "کاوه‌نگار";

  constructor(private readonly creds: KavenegarCredentials) {}

  get otpTemplate() {
    return this.creds.otpTemplate;
  }

  /** Only non-empty tokens are sent so a template may reference just the ones it needs. */
  async sendTemplate(
    phone: string,
    template: string,
    tokens: LookupTokens,
  ): Promise<DispatchResult> {
    const { apiKey } = this.creds;
    if (!apiKey) return { ok: true, simulated: true, providerMessageId: "simulated" };

    let url =
      `https://api.kavenegar.com/v1/${apiKey}/verify/lookup.json` +
      `?receptor=${encodeURIComponent(phone)}` +
      `&template=${encodeURIComponent(template)}`;
    for (const [key, value] of Object.entries(tokens)) {
      if (value) url += `&${key}=${encodeURIComponent(value)}`;
    }
    return this.call(url);
  }

  async sendText(phone: string, message: string): Promise<DispatchResult> {
    const { apiKey, sender } = this.creds;
    if (!apiKey || !sender) {
      return { ok: true, simulated: true, providerMessageId: "simulated" };
    }
    const url =
      `https://api.kavenegar.com/v1/${apiKey}/sms/send.json` +
      `?receptor=${encodeURIComponent(phone)}` +
      `&sender=${encodeURIComponent(sender)}` +
      `&message=${encodeURIComponent(message)}`;
    return this.call(url);
  }

  async accountInfo(): Promise<SmsAccountInfo> {
    const { apiKey } = this.creds;
    if (!apiKey) {
      return { ok: false, error: "کلید API کاوه‌نگار نه در پنل وارد شده و نه در .env" };
    }
    try {
      const response = await fetch(
        `https://api.kavenegar.com/v1/${apiKey}/account/info.json`,
        { method: "GET", signal: AbortSignal.timeout(15000) },
      );
      const body = (await response
        .json()
        .catch(() => ({}))) as KavenegarAccountResponse;
      if (body?.return?.status !== 200) {
        return {
          ok: false,
          error: `کاوه‌نگار کلید را نپذیرفت (${body?.return?.status ?? response.status}: ${body?.return?.message ?? "بدون پیام"})`,
        };
      }
      const { remaincredit, expiredate } = body.entries ?? {};
      return {
        ok: true,
        remainCredit: remaincredit,
        remainCreditUnit: "rial",
        expiresAt: expiredate ? new Date(expiredate * 1000).toISOString() : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        error: `ارتباط با کاوه‌نگار برقرار نشد (${describeFetchError(err)})`,
      };
    }
  }

  private async call(url: string): Promise<DispatchResult> {
    try {
      const response = await fetch(url, {
        method: "GET",
        signal: AbortSignal.timeout(15000),
      });
      const body = (await response.json().catch(() => ({}))) as KavenegarResponse;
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
}
