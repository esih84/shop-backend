/**
 * The catalogue of third-party services the admin can switch on from the panel
 * (analytics, trust seals, SMS, payment...).
 *
 * Like the site settings registry, this file — not the database — decides which
 * integrations exist, what their fields are and what each field defaults to.
 * The `integrations` table only stores the admin's choices, so adding a service
 * is a new block here plus a renderer in the storefront, with no migration.
 *
 * Fields are server-only unless marked `public`: only public fields of enabled
 * integrations ever leave the backend through the public endpoint.
 *
 * A field with `env` falls back to that ConfigService path while the admin has
 * left it empty, so a service keeps working from `.env` until it is set in the
 * panel — and goes back to `.env` when the panel value is cleared.
 */

import {
  SMS_PROVIDER_LABELS,
  SMS_TEMPLATE_NAMES,
  SmsProviderKey,
} from "../sms/providers/sms-provider";

export type IntegrationFieldType =
  | "text"
  | "textarea"
  | "boolean"
  /** Stored encrypted, never sent back to the panel (only a masked hint). */
  | "secret"
  | "select"
  /** A domain-verification file the storefront serves at its root, e.g. `/12197052.txt`. */
  | "file";

/** A file uploaded for a `file` field; its content is served verbatim. */
export interface VerificationFile {
  name: string;
  content: string;
}

export type IntegrationValue = string | boolean | VerificationFile | null;

export interface IntegrationFieldOption {
  value: string;
  label: string;
}

export interface IntegrationField {
  key: string;
  label: string;
  type: IntegrationFieldType;
  default: IntegrationValue;
  /** Sent to the storefront (when the integration is enabled). */
  public?: boolean;
  /** The integration cannot be enabled while this field is empty (in the panel and in `.env`). */
  required?: boolean;
  /** Regex source a non-empty text value must match. */
  pattern?: string;
  /** Shown when `pattern` does not match. */
  patternMessage?: string;
  help?: string;
  placeholder?: string;
  /** Choices of a `select` field. */
  options?: IntegrationFieldOption[];
  /** ConfigService path read while the field is empty in the panel, e.g. `app.smsApiKey`. */
  env?: string;
  /**
   * Server-side check for what `pattern` cannot express (e.g. duplicates). Gets the
   * trimmed, non-empty text after the pattern passed; returns the error message or
   * null. Never reaches the panel (a function does not survive JSON).
   */
  validate?: (text: string) => string | null;
}

export type IntegrationCategory = "analytics" | "trust" | "sms" | "payment";

export interface IntegrationCategoryInfo {
  key: IntegrationCategory;
  label: string;
}

export interface IntegrationDefinition {
  key: string;
  label: string;
  category: IntegrationCategory;
  description: string;
  /** Where the admin gets the ids/keys this integration asks for. */
  docsUrl?: string;
  /**
   * No on/off switch: the service is always in use and each saved field simply
   * replaces its `.env` value. For backend services (SMS, payment) that must
   * never be "switched off" by accident.
   */
  alwaysOn?: boolean;
  /** Enabled while the admin has never saved it (an integration that was live before the panel existed). */
  defaultEnabled?: boolean;
  /**
   * Listed in the public payload while enabled even though no field is public, so the
   * storefront knows it is switched on (e.g. to offer a payment method) without a request.
   */
  publicWhenEnabled?: boolean;
  fields: IntegrationField[];
}

/** Display order of the groups in the panel. */
export const INTEGRATION_CATEGORIES: IntegrationCategoryInfo[] = [
  { key: "analytics", label: "آمار و تحلیل رفتار کاربران" },
  { key: "trust", label: "نمادهای اعتماد و تأیید مالکیت" },
  { key: "sms", label: "پیامک" },
  { key: "payment", label: "درگاه پرداخت" },
];

/** One «name=code» line of the Melipayamak list; the name must be a template the shop sends. */
const PATTERN_LINE = ` *(${SMS_TEMPLATE_NAMES.join("|")}) *= *[1-9][0-9]{0,11} *`;
/** Lines separated by newlines (blank lines allowed in between). */
const PATTERN_LINES = `^${PATTERN_LINE}(\\s*\\n\\s*${PATTERN_LINE})*$`;

/** The pattern already checked each line; this rejects a template listed twice. */
function rejectDuplicatePatterns(text: string): string | null {
  const seen = new Set<string>();
  for (const line of text.split("\n")) {
    const name = line.split("=")[0].trim();
    if (!name) continue;
    if (seen.has(name)) return `کد الگوی «${name}» دو بار آمده؛ برای هر قالب فقط یک خط بنویسید`;
    seen.add(name);
  }
  return null;
}

export const INTEGRATIONS: IntegrationDefinition[] = [
  {
    key: "clarity",
    label: "Microsoft Clarity",
    category: "analytics",
    description:
      "ضبط جلسه‌ها و نقشه‌ی حرارتی (Heatmap) رفتار کاربران فروشگاه. اسکریپت بعد از بارگذاری کامل صفحه لود می‌شود تا سرعت سایت کم نشود.",
    docsUrl: "https://clarity.microsoft.com/projects",
    fields: [
      {
        key: "projectId",
        label: "شناسه‌ی پروژه (Project ID)",
        type: "text",
        default: "",
        public: true,
        required: true,
        pattern: "^[a-z0-9]{6,20}$",
        patternMessage:
          "شناسه‌ی پروژه فقط حروف کوچک انگلیسی و عدد است؛ مثل k3x9abcd1e",
        placeholder: "k3x9abcd1e",
        help: "در پنل Clarity: Settings ← Setup. همان رشته‌ی کوتاهی است که در کد نصب بعد از clarity.ms/tag/ آمده.",
      },
      {
        key: "identifyUsers",
        label: "شناسایی کاربران واردشده",
        type: "boolean",
        default: true,
        public: true,
        help: "جلسه‌های یک مشتری روی دستگاه‌های مختلف به هم وصل می‌شوند. فقط شناسه‌ی داخلی کاربر فرستاده می‌شود (Clarity آن را هش می‌کند) — نه شماره موبایل یا نام.",
      },
      {
        key: "excludedPaths",
        label: "مسیرهای بدون ضبط",
        type: "textarea",
        default: "/p/*\n/payment/*",
        public: true,
        help: "هر خط یک مسیر؛ * در انتها یعنی همه‌ی زیرمسیرها. وقتی بازدید از این مسیرها شروع شود (مثل لینک پرداخت پیامکی که توکن دارد، یا برگشت از درگاه)، Clarity لود نمی‌شود.",
      },
    ],
  },
  {
    key: "enamad",
    label: "اینماد",
    category: "trust",
    description:
      "نماد اعتماد الکترونیکی در فوتر فروشگاه، و فایل تأیید مالکیت دامنه که اینماد هنگام ثبت یا تمدید از ریشه‌ی سایت می‌خواند.",
    docsUrl: "https://enamad.ir/",
    defaultEnabled: true,
    fields: [
      {
        key: "sealId",
        label: "شناسه‌ی نماد (id)",
        type: "text",
        default: "763208",
        public: true,
        required: true,
        pattern: "^[0-9]{1,12}$",
        patternMessage: "شناسه فقط عدد است؛ مثل 763208",
        placeholder: "763208",
        help: "در کد نمایش نماد که اینماد می‌دهد، عدد بعد از id=",
      },
      {
        key: "sealCode",
        label: "کد نماد (Code)",
        type: "text",
        default: "svacqJiRKhSvA4OU3rLHrTFmw0Hd0xel",
        public: true,
        required: true,
        pattern: "^[A-Za-z0-9]{6,64}$",
        patternMessage: "کد نماد فقط حروف انگلیسی و عدد است",
        help: "در همان کد، رشته‌ی بعد از Code=",
      },
      {
        key: "verificationFile",
        label: "فایل تأیید مالکیت دامنه",
        type: "file",
        default: { name: "12197052.txt", content: "" },
        help: "فایلی که اینماد برای تأیید دامنه می‌دهد (مثل 12197052.txt). همان‌جا در ریشه‌ی سایت قرار می‌گیرد، حتی اگر نماد خاموش باشد.",
      },
    ],
  },
  {
    key: "sms",
    label: "سرویس پیامک فعال",
    category: "sms",
    description:
      "کد ورود، پیامک‌های سفارش و کمپین‌ها از این سرویس فرستاده می‌شوند. قبل از تغییر، تنظیمات و قالب‌های سرویس جدید را کامل کنید و «تست اتصال» آن را بزنید.",
    alwaysOn: true,
    fields: [
      {
        key: "provider",
        label: "ارسال پیامک با",
        type: "select",
        default: "",
        env: "app.smsProvider",
        // Built from the enum, so a saved value can only ever be one of its members.
        options: [
          { value: "", label: "طبق تنظیمات سرور (.env)" },
          ...Object.values(SmsProviderKey).map((value) => ({
            value,
            label: SMS_PROVIDER_LABELS[value],
          })),
        ],
        help: "تغییر بلافاصله اعمال می‌شود؛ پیامک‌هایی که قبلاً ارسال شده‌اند تغییری نمی‌کنند.",
      },
    ],
  },
  {
    key: "kavenegar",
    label: "کاوه‌نگار",
    category: "sms",
    description:
      "ارسال کد ورود، پیامک‌های سفارش و کمپین‌ها وقتی کاوه‌نگار سرویس فعال است. هر فیلدی که اینجا خالی بماند از تنظیمات سرور (.env) خوانده می‌شود.",
    docsUrl: "https://panel.kavenegar.com/client/setting/account",
    alwaysOn: true,
    fields: [
      {
        key: "apiKey",
        label: "کلید API",
        type: "secret",
        default: "",
        env: "app.smsApiKey",
        pattern: "^[A-Za-z0-9+/=-]{20,200}$",
        patternMessage: "کلید API کاوه‌نگار یک رشته‌ی طولانی از حروف و عدد انگلیسی است",
        help: "پنل کاوه‌نگار: تنظیمات ← حساب کاربری ← API Key. بعد از ذخیره فقط چهار نویسه‌ی آخرش نمایش داده می‌شود.",
      },
      {
        key: "sender",
        label: "شماره‌ی خط ارسال",
        type: "text",
        default: "",
        env: "app.smsSender",
        pattern: "^[0-9]{4,20}$",
        patternMessage: "شماره‌ی خط فقط عدد است؛ مثل 2000660110",
        placeholder: "2000660110",
        help: "خط اختصاصی برای پیامک‌های متنی و کمپین‌ها. کد ورود و پیامک‌های قالب‌دار به خط نیاز ندارند.",
      },
      {
        key: "otpTemplate",
        label: "نام قالب کد ورود",
        type: "text",
        default: "",
        env: "app.smsTemplate",
        pattern: "^[A-Za-z0-9_-]{1,100}$",
        patternMessage: "نام قالب فقط حروف انگلیسی، عدد، - و _ است",
        placeholder: "verify",
        help: "نام قالب تأییدشده در بخش «اعتبارسنجی» پنل کاوه‌نگار که کد ورود با آن فرستاده می‌شود.",
      },
    ],
  },
  {
    key: "melipayamak",
    label: "ملی‌پیامک",
    category: "sms",
    description:
      "ارسال کد ورود، پیامک‌های سفارش و کمپین‌ها وقتی ملی‌پیامک سرویس فعال است. پیامک‌های قالب‌دار با «خدمات اشتراکی» (الگو) فرستاده می‌شوند. هر فیلدی که اینجا خالی بماند از تنظیمات سرور (.env) خوانده می‌شود.",
    docsUrl: "https://www.melipayamak.com/",
    alwaysOn: true,
    fields: [
      {
        key: "username",
        label: "نام کاربری",
        type: "text",
        default: "",
        env: "app.melipayamakUsername",
        pattern: "^[A-Za-z0-9._@-]{3,100}$",
        patternMessage: "نام کاربری فقط حروف انگلیسی، عدد و . _ - @ است",
        placeholder: "09123456789",
        help: "همان نام کاربری ورود به پنل ملی‌پیامک (معمولاً شماره موبایل).",
      },
      {
        key: "password",
        label: "رمز عبور یا کلید API",
        type: "secret",
        default: "",
        env: "app.melipayamakPassword",
        pattern: "^[\\x21-\\x7E]{4,200}$",
        patternMessage:
          "رمز یا کلید API فقط از نویسه‌های انگلیسی، بدون فاصله است (۴ تا ۲۰۰ نویسه)",
        help: "حساب‌های جدید به‌جای رمز عبور باید کلید API را بدهند: پنل ملی‌پیامک ← توسعه‌دهندگان ← لیست کلیدهای API. در همان بخش، دسترسی وب‌سرویس را فعال کنید و اگر آی‌پی مجاز تعریف کرده‌اید، آی‌پی سرور را اضافه کنید.",
      },
      {
        key: "sender",
        label: "شماره‌ی خط ارسال",
        type: "text",
        default: "",
        env: "app.melipayamakSender",
        pattern: "^[0-9]{4,20}$",
        patternMessage: "شماره‌ی خط فقط عدد است؛ مثل 50004001234567",
        placeholder: "50004001234567",
        help: "خط اختصاصی برای پیامک‌های متنی و کمپین‌ها. کد ورود و پیامک‌های قالب‌دار به خط نیاز ندارند.",
      },
      {
        key: "otpBodyId",
        label: "کد الگوی کد ورود",
        type: "text",
        default: "",
        env: "app.melipayamakOtpBodyId",
        pattern: "^[1-9][0-9]{0,11}$",
        patternMessage: "کد الگو فقط عدد است؛ مثل 123456",
        placeholder: "123456",
        help: "کد (bodyId) الگوی تأییدشده در «خدمات اشتراکی» پنل ملی‌پیامک؛ متن الگو باید {0} داشته باشد که جای کد ورود است.",
      },
      {
        key: "patterns",
        label: "کد الگوهای پیامک‌های قالب‌دار",
        type: "textarea",
        default: "",
        pattern: PATTERN_LINES,
        patternMessage: `هر خط به شکل نام=کد است (مثل purchase_paid=123456) و نام فقط یکی از این‌هاست: ${SMS_TEMPLATE_NAMES.join("، ")}`,
        validate: rejectDuplicatePatterns,
        placeholder: "purchase_paid=123456\npayment_link=123457\nshipped=123458",
        help: "هر خط: نام قالب، علامت =، و کد الگوی تأییدشده. نام‌ها: purchase_paid (پرداخت موفق)، payment_link (لینک پرداخت)، وضعیت سفارش (processing، packed، shipped، delivered، cancelled، refunded)، wallet_withdrawal_paid و wallet_withdrawal_rejected (برداشت کیف پول). توکن‌های پرشده به ترتیب token، token2، token3، token10، token20 جای {0}، {1}، {2}… الگو می‌نشینند.",
      },
    ],
  },
  {
    key: "zarinpal",
    label: "زرین‌پال",
    category: "payment",
    description:
      "درگاه پرداخت آنلاین. هر فیلدی که اینجا خالی بماند از تنظیمات سرور (.env) خوانده می‌شود.",
    docsUrl: "https://www.zarinpal.com/",
    alwaysOn: true,
    fields: [
      {
        key: "merchantId",
        label: "مرچنت کد",
        type: "secret",
        default: "",
        env: "zarinpal.merchantId",
        pattern:
          "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
        patternMessage:
          "مرچنت کد ۳۶ نویسه است؛ مثل xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
        help: "پنل زرین‌پال: درگاه ← اطلاعات درگاه. تغییر آن وقتی پرداختی باز است، تأیید همان پرداخت را ناموفق می‌کند.",
      },
      {
        key: "mode",
        label: "حالت درگاه",
        type: "select",
        default: "",
        env: "zarinpal.mode",
        options: [
          { value: "", label: "طبق تنظیمات سرور (.env)" },
          { value: "production", label: "واقعی" },
          { value: "sandbox", label: "آزمایشی (Sandbox) — پولی جابه‌جا نمی‌شود" },
        ],
        help: "در حالت آزمایشی هر پرداختی موفق به نظر می‌رسد ولی هیچ پولی دریافت نمی‌شود.",
      },
      {
        key: "verificationFile",
        label: "فایل تأیید مالکیت دامنه",
        type: "file",
        default: null,
        help: "اگر زرین‌پال برای تأیید دامنه فایلی داده، اینجا بگذارید تا در ریشه‌ی سایت قرار بگیرد.",
      },
    ],
  },
  {
    // Not `alwaysOn`: the installment gateway is offered at checkout only while switched on here.
    // `publicWhenEnabled` tells the storefront it is on, so it never asks Torob Pay otherwise.
    key: "torobpay",
    label: "ترب‌پی (پرداخت اقساطی)",
    category: "payment",
    description:
      "خرید اعتباری چهارقسطی ترب‌پی؛ مبلغ کامل به فروشگاه می‌رسد و مشتری در چهار قسط پرداخت می‌کند. وقتی روشن است، در صفحه‌ی پرداخت برای سفارش‌های ۲۰ هزار تا ۱۰۰ میلیون تومان (و فقط اگر ترب‌پی تأیید کند) نمایش داده می‌شود. هر فیلدی که اینجا خالی بماند از تنظیمات سرور (.env) خوانده می‌شود.",
    docsUrl: "https://storage.torobpay.com/backend/cpg_documents/TorobPayCPG.pdf",
    publicWhenEnabled: true,
    fields: [
      {
        key: "clientId",
        label: "شناسه‌ی کلاینت (client_id)",
        type: "text",
        default: "",
        env: "torobpay.clientId",
        required: true,
        help: "از ترب‌پی هنگام عقد قرارداد پذیرندگی دریافت می‌شود.",
      },
      {
        key: "clientSecret",
        label: "رمز کلاینت (client_secret)",
        type: "secret",
        default: "",
        env: "torobpay.clientSecret",
        required: true,
      },
      {
        key: "username",
        label: "نام کاربری",
        type: "text",
        default: "",
        env: "torobpay.username",
        required: true,
      },
      {
        key: "password",
        label: "رمز عبور",
        type: "secret",
        default: "",
        env: "torobpay.password",
        required: true,
      },
      {
        key: "baseUrl",
        label: "آدرس سرویس",
        type: "text",
        default: "",
        env: "torobpay.baseUrl",
        pattern: "^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$",
        patternMessage: "آدرس باید با https:// شروع شود؛ مثل https://cpg.torobpay.com",
        placeholder: "https://cpg.torobpay.com",
        help: "فقط اگر ترب‌پی آدرس دیگری داده عوض شود؛ خالی یعنی آدرس رسمی.",
      },
    ],
  },
  {
    key: "snapppay",
    label: "اسنپ‌پی (پرداخت اقساطی)",
    category: "payment",
    description:
      "خرید اقساطی اسنپ‌پی؛ مبلغ کامل به فروشگاه می‌رسد و مشتری به‌صورت اقساط پرداخت می‌کند. وقتی روشن است، در صفحه‌ی پرداخت فقط برای سفارش‌هایی نمایش داده می‌شود که اسنپ‌پی برای آن مبلغ تأیید کند. هر فیلدی که اینجا خالی بماند از تنظیمات سرور (.env) خوانده می‌شود.",
    docsUrl: "https://academy.snapppay.ir/2026/06/06/snapppay-gateway-tech-guide/",
    publicWhenEnabled: true,
    fields: [
      {
        key: "clientId",
        label: "شناسه‌ی کلاینت (client_id)",
        type: "text",
        default: "",
        env: "snapppay.clientId",
        required: true,
        help: "از اسنپ‌پی هنگام عقد قرارداد پذیرندگی دریافت می‌شود.",
      },
      {
        key: "clientSecret",
        label: "رمز کلاینت (client_secret)",
        type: "secret",
        default: "",
        env: "snapppay.clientSecret",
        required: true,
      },
      {
        key: "username",
        label: "نام کاربری",
        type: "text",
        default: "",
        env: "snapppay.username",
        required: true,
      },
      {
        key: "password",
        label: "رمز عبور",
        type: "secret",
        default: "",
        env: "snapppay.password",
        required: true,
      },
      {
        key: "baseUrl",
        label: "آدرس سرویس",
        type: "text",
        default: "",
        env: "snapppay.baseUrl",
        required: true,
        pattern: "^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$",
        patternMessage: "آدرس باید با https:// شروع شود",
        placeholder: "https://…",
        help: "آدرس سرویس (آزمایشی یا اصلی) را اسنپ‌پی همراه قرارداد می‌دهد.",
      },
    ],
  },
];

export const INTEGRATION_DEFINITIONS: Map<string, IntegrationDefinition> =
  new Map(INTEGRATIONS.map((def) => [def.key, def]));

/** The registry defaults of one integration's fields. */
export function defaultConfig(
  def: IntegrationDefinition,
): Record<string, IntegrationValue> {
  return Object.fromEntries(def.fields.map((f) => [f.key, f.default]));
}
