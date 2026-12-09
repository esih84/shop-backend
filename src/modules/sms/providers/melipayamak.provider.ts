import {
  describeFetchError,
  DispatchResult,
  LookupTokens,
  SmsAccountInfo,
  SmsProvider,
  SmsProviderKey,
  TOKEN_SLOTS,
} from "./sms-provider";

const BASE_URL = "https://rest.payamak-panel.com/api/SendSMS";

/** Every REST method answers with this shape; `Value` is the recId, the credit or an error code. */
interface MelipayamakResponse {
  Value?: string;
  RetStatus?: number;
  StrRetStatus?: string;
}

export interface MelipayamakCredentials {
  username: string;
  /** The panel password, or the API key that newer accounts must use instead. */
  password: string;
  sender: string;
  otpBodyId: string;
  /** Shop template name → approved pattern code (bodyId). */
  patterns: Map<string, string>;
}

/** Melipayamak's documented error codes (returned in `Value`). */
const ERRORS: Record<string, string> = {
  "-110": "به‌جای رمز عبور باید کلید API (ApiKey) پنل را وارد کنید",
  "-109": "آی‌پی سرور در پنل ملی‌پیامک به‌عنوان آی‌پی مجاز ثبت نشده",
  "-108": "آی‌پی سرور به‌خاطر تلاش‌های ناموفق مسدود شده",
  "-10": "متغیرهای الگو نباید لینک داشته باشند",
  "-7": "خطا در شماره‌ی فرستنده؛ با پشتیبانی ملی‌پیامک تماس بگیرید",
  "-6": "خطای داخلی ملی‌پیامک",
  "-5": "مقادیر ارسالی با متغیرهای الگو جور نیست",
  "-4": "کد الگو (bodyId) نامعتبر است یا هنوز تأیید نشده",
  "-3": "خط ارسال‌کننده در سامانه تعریف نشده",
  "-2": "در هر درخواست فقط یک شماره مجاز است",
  "-1": "دسترسی به وب‌سرویس در پنل ملی‌پیامک غیرفعال است",
  "0": "نام کاربری یا رمز عبور اشتباه است",
  "2": "اعتبار حساب کافی نیست",
  "3": "محدودیت ارسال روزانه",
  "4": "محدودیت حجم ارسال",
  "5": "شماره‌ی فرستنده معتبر نیست",
  "6": "سامانه در حال به‌روزرسانی است",
  "7": "متن حاوی کلمه‌ی فیلترشده است",
  "9": "ارسال از خطوط عمومی از طریق وب‌سرویس ممکن نیست",
  "10": "کاربر فعال نیست",
  "11": "ارسال نشد",
  "12": "مدارک کاربر کامل نیست",
  "14": "متن حاوی لینک است",
  "16": "شماره‌ی گیرنده‌ای یافت نشد",
  "17": "متن پیامک خالی است",
  "18": "شماره‌ی گیرنده نامعتبر است",
  "19": "از محدودیت ارسال ساعتی بیشتر شده",
};

/** Parses the panel's «name=code» lines; malformed lines are skipped. */
export function parsePatterns(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9_-]+)\s*=\s*([0-9]+)\s*$/.exec(line);
    if (match) out.set(match[1], match[2]);
  }
  return out;
}

/**
 * Melipayamak (REST, username + password). Templated SMS use the shared service
 * («خدمات اشتراکی»): each shop template name maps to an approved pattern code,
 * and the non-empty tokens fill the pattern's {0}, {1}, ... in slot order.
 * Free text uses the simple send service from the dedicated line.
 */
export class MelipayamakProvider implements SmsProvider {
  readonly key = SmsProviderKey.MELIPAYAMAK;
  readonly label = "ملی‌پیامک";

  constructor(private readonly creds: MelipayamakCredentials) {}

  get otpTemplate() {
    return this.creds.otpBodyId;
  }

  private get configured() {
    return Boolean(this.creds.username && this.creds.password);
  }

  async sendTemplate(
    phone: string,
    template: string,
    tokens: LookupTokens,
  ): Promise<DispatchResult> {
    if (!this.configured) {
      return { ok: true, simulated: true, providerMessageId: "simulated" };
    }
    // A bare number is already a pattern code (the login code's field holds one).
    const bodyId = /^[0-9]+$/.test(template)
      ? template
      : this.creds.patterns.get(template);
    if (!bodyId) {
      return {
        ok: false,
        error: `کد الگوی «${template}» در تنظیمات ملی‌پیامک تعریف نشده`,
      };
    }
    const args = TOKEN_SLOTS.map((slot) => tokens[slot]).filter(
      (v): v is string => Boolean(v),
    );
    return this.send("BaseServiceNumber", {
      to: phone,
      bodyId,
      // Arguments are joined with ";", so a value must not contain one.
      text: args.map((a) => a.replace(/;/g, " ")).join(";"),
    });
  }

  async sendText(phone: string, message: string): Promise<DispatchResult> {
    if (!this.configured || !this.creds.sender) {
      return { ok: true, simulated: true, providerMessageId: "simulated" };
    }
    return this.send("SendSMS", {
      to: phone,
      from: this.creds.sender,
      text: message,
      isFlash: "false",
    });
  }

  async accountInfo(): Promise<SmsAccountInfo> {
    if (!this.configured) {
      return {
        ok: false,
        error: "نام کاربری یا رمز ملی‌پیامک نه در پنل وارد شده و نه در .env",
      };
    }
    try {
      const body = await this.post("GetCredit", {});
      const credit = Number(body.Value);
      if (body.RetStatus !== 1 || !Number.isFinite(credit)) {
        return {
          ok: false,
          error: `ملی‌پیامک اطلاعات ورود را نپذیرفت (${this.describe(body)})`,
        };
      }
      return { ok: true, remainCredit: credit, remainCreditUnit: "sms" };
    } catch (err) {
      return {
        ok: false,
        error: `ارتباط با ملی‌پیامک برقرار نشد (${describeFetchError(err)})`,
      };
    }
  }

  private async send(
    method: string,
    params: Record<string, string>,
  ): Promise<DispatchResult> {
    try {
      const body = await this.post(method, params);
      // A recId is a long number; error codes are small (see ERRORS).
      const recId = Number(body.Value);
      if (body.RetStatus !== 1 || !Number.isFinite(recId) || recId <= 1000) {
        return { ok: false, error: this.describe(body) };
      }
      return { ok: true, providerMessageId: String(body.Value) };
    } catch (err) {
      return { ok: false, error: describeFetchError(err) };
    }
  }

  private async post(
    method: string,
    params: Record<string, string>,
  ): Promise<MelipayamakResponse> {
    const response = await fetch(`${BASE_URL}/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      body: new URLSearchParams({
        username: this.creds.username,
        password: this.creds.password,
        ...params,
      }),
      signal: AbortSignal.timeout(15000),
    });
    const body = (await response.json().catch(() => ({}))) as MelipayamakResponse;
    if (!response.ok && body.RetStatus === undefined) {
      throw new Error(`HTTP ${response.status}`);
    }
    return body;
  }

  private describe(body: MelipayamakResponse): string {
    const code = String(body.Value ?? "");
    const known = ERRORS[code];
    return known
      ? `${code}: ${known}`
      : `RetStatus=${body.RetStatus} Value=${code} ${body.StrRetStatus ?? ""}`.trim();
  }
}
