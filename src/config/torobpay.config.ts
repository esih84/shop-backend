import { registerAs } from "@nestjs/config";

/**
 * Torob Pay credit-purchase gateway (CPG), the four-instalment "buy now, pay later" product.
 * https://storage.torobpay.com/backend/cpg_documents/TorobPayCPG.pdf
 *
 * Every value is the `.env` fallback of the panel's «سرویس‌های جانبی ← ترب‌پی» card; the
 * gateway itself is switched on and off only from the panel.
 */
export const TOROBPAY_DEFAULT_BASE_URL = "https://cpg.torobpay.com";

export default registerAs("torobpay", () => ({
  clientId: process.env.TOROBPAY_CLIENT_ID || "",
  clientSecret: process.env.TOROBPAY_CLIENT_SECRET || "",
  username: process.env.TOROBPAY_USERNAME || "",
  password: process.env.TOROBPAY_PASSWORD || "",
  baseUrl: process.env.TOROBPAY_BASE_URL || TOROBPAY_DEFAULT_BASE_URL,
  // Like Zarinpal: well under the storefront's own 30s HTTP timeout.
  timeoutMs: parseInt(process.env.TOROBPAY_TIMEOUT_MS || "15000", 10),
}));
