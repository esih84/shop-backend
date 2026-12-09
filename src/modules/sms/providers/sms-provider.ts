/**
 * The SMS services the shop can send through; picked on the panel's «پیامک» tab.
 * The only values `integrations.sms.provider` and `SMS_PROVIDER` may hold.
 */
export enum SmsProviderKey {
  KAVENEGAR = "kavenegar",
  MELIPAYAMAK = "melipayamak",
}

export const SMS_PROVIDER_LABELS: Record<SmsProviderKey, string> = {
  [SmsProviderKey.KAVENEGAR]: "کاوه‌نگار",
  [SmsProviderKey.MELIPAYAMAK]: "ملی‌پیامک",
};

export function isSmsProviderKey(value: unknown): value is SmsProviderKey {
  return Object.values(SmsProviderKey).includes(value as SmsProviderKey);
}

/**
 * Every template name the shop sends with: the purchase/payment-link constants,
 * each order status (an order SMS is named after its status) and the wallet
 * withdrawal templates. Kept here, free of imports, so the integrations registry
 * can use it; `sms-provider.spec.ts` checks it still matches those sources.
 */
export const SMS_TEMPLATE_NAMES = [
  "purchase_paid",
  "payment_link",
  "awaitingpayment",
  "paid",
  "processing",
  "packed",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
  "wallet_withdrawal_paid",
  "wallet_withdrawal_rejected",
] as const;

export interface DispatchResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
  simulated?: boolean;
}

/**
 * Template tokens, named after Kavenegar's Lookup slots. token/token2/token3 must
 * not contain spaces; token10 allows up to 5 spaces and token20 up to 8. All are
 * capped at 100 chars. Melipayamak takes the non-empty ones, in this order, as
 * its pattern's {0}, {1}, ...
 */
export interface LookupTokens {
  token?: string;
  token2?: string;
  token3?: string;
  token10?: string;
  token20?: string;
}

/** Slot order; Melipayamak's positional arguments follow it. */
export const TOKEN_SLOTS: (keyof LookupTokens)[] = [
  "token",
  "token2",
  "token3",
  "token10",
  "token20",
];

/** The account behind the configured credentials, for the panel's connection test. */
export interface SmsAccountInfo {
  ok: boolean;
  provider?: SmsProviderKey;
  /** Remaining credit, in `remainCreditUnit`. */
  remainCredit?: number;
  /** Kavenegar reports Rial; Melipayamak reports SMS credit units. */
  remainCreditUnit?: "rial" | "sms";
  /** Account expiry as an ISO date. */
  expiresAt?: string;
  error?: string;
}

/**
 * One SMS service. Built per send from the resolved panel/`.env` values, so a
 * saved change applies at once. A provider without the credentials a call needs
 * returns `simulated` instead of failing (development without a line).
 */
export interface SmsProvider {
  readonly key: SmsProviderKey;
  readonly label: string;
  /** The template the login code is sent with; empty when not configured. */
  readonly otpTemplate: string;
  /** Templated SMS; `template` is the shop's template name (e.g. `purchase_paid`). */
  sendTemplate(
    phone: string,
    template: string,
    tokens: LookupTokens,
  ): Promise<DispatchResult>;
  /** Free-text SMS from the dedicated sender line. */
  sendText(phone: string, message: string): Promise<DispatchResult>;
  accountInfo(): Promise<SmsAccountInfo>;
}

/**
 * Node's fetch (undici) throws a generic "fetch failed" and hides the real reason
 * in `err.cause` (e.g. ETIMEDOUT/ENOTFOUND/ECONNREFUSED, or a TLS error). Surface
 * it so a network failure is distinguishable from an API rejection.
 */
export function describeFetchError(err: unknown): string {
  const e = err as { message?: string; cause?: { code?: string; message?: string } };
  const cause = e?.cause;
  const detail = cause?.code ?? cause?.message;
  return detail ? `${e.message} (${detail})` : (e?.message ?? String(err));
}
