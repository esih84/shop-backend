import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

interface ZarinpalRequestResponse {
  data?: { code?: number; authority?: string; message?: string } | null;
  errors?: unknown;
}

interface ZarinpalVerifyResponse {
  data?: { code?: number; ref_id?: number; message?: string } | null;
  errors?: unknown;
}

/**
 * Communicates with the Zarinpal REST API (sandbox) using native fetch — following the SmsService pattern.
 * The input amount is in "Toman" and is converted to Rial when sent.
 */
@Injectable()
export class ZarinpalService {
  private readonly logger = new Logger(ZarinpalService.name);

  constructor(private readonly config: ConfigService) {}

  private get merchantId(): string {
    return this.config.get<string>("zarinpal.merchantId") ?? "";
  }

  /** Abort signal so a silent gateway fails fast instead of holding the checkout request open. */
  private timeoutSignal(): AbortSignal {
    return AbortSignal.timeout(
      this.config.get<number>("zarinpal.timeoutMs") ?? 15000,
    );
  }

  async request(params: {
    amount: number;
    description: string;
    callbackUrl: string;
    mobile?: string;
    email?: string;
  }): Promise<{ authority: string; gatewayUrl: string }> {
    const requestUrl = this.config.get<string>("zarinpal.requestUrl")!;
    const gatewayUrl = this.config.get<string>("zarinpal.gatewayUrl")!;

    const body = {
      merchant_id: this.merchantId,
      amount: Math.round(params.amount * 10), // Toman → Rial
      description: params.description,
      callback_url: params.callbackUrl,
      metadata: { mobile: params.mobile ?? "", email: params.email ?? "" },
    };

    let res: Response;
    const startedAt = Date.now();
    try {
      res = await fetch(requestUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: this.timeoutSignal(),
      });
    } catch (err) {
      // A timeout arrives here as an AbortError; both cases mean "the gateway did not answer".
      this.logger.error(
        `Zarinpal request failed after ${Date.now() - startedAt}ms: ${(err as Error).message}`,
      );
      throw new BadRequestException("ارتباط با درگاه پرداخت برقرار نشد");
    }
    this.logger.log(`Zarinpal request took ${Date.now() - startedAt}ms`);

    const json = (await res
      .json()
      .catch(() => ({}))) as ZarinpalRequestResponse;
    const code = json.data?.code;
    const authority = json.data?.authority;

    if (code === 100 && authority) {
      return { authority, gatewayUrl: `${gatewayUrl}/${authority}` };
    }

    this.logger.error(
      `Zarinpal request rejected: code=${code} errors=${JSON.stringify(json.errors)}`,
    );
    throw new BadRequestException("ایجاد تراکنش پرداخت ناموفق بود");
  }

  async verify(params: {
    authority: string;
    amount: number;
  }): Promise<{ ok: boolean; refId?: string; code?: number }> {
    const verifyUrl = this.config.get<string>("zarinpal.verifyUrl")!;

    const body = {
      merchant_id: this.merchantId,
      amount: Math.round(params.amount * 10), // Toman → Rial
      authority: params.authority,
    };

    let res: Response;
    const startedAt = Date.now();
    try {
      res = await fetch(verifyUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: this.timeoutSignal(),
      });
    } catch (err) {
      this.logger.error(
        `Zarinpal verify failed after ${Date.now() - startedAt}ms: ${(err as Error).message}`,
      );
      return { ok: false };
    }

    const json = (await res.json().catch(() => ({}))) as ZarinpalVerifyResponse;
    const code = json.data?.code;
    // 100 = success, 101 = already verified
    const ok = code === 100 || code === 101;
    const refId = json.data?.ref_id != null ? String(json.data.ref_id) : undefined;
    return { ok, refId, code };
  }
}
