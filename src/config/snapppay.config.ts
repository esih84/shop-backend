import { registerAs } from "@nestjs/config";

/**
 * SnappPay instalment gateway («اسنپ‌پی»). https://academy.snapppay.ir/2026/06/06/snapppay-gateway-tech-guide/
 *
 * Every value is the `.env` fallback of the panel's «سرویس‌های جانبی ← اسنپ‌پی» card; the gateway
 * itself is switched on and off only from the panel. There is no default address: SnappPay hands
 * out the sandbox and production ones with the merchant contract.
 */
export default registerAs("snapppay", () => ({
  clientId: process.env.SNAPPPAY_CLIENT_ID || "",
  clientSecret: process.env.SNAPPPAY_CLIENT_SECRET || "",
  username: process.env.SNAPPPAY_USERNAME || "",
  password: process.env.SNAPPPAY_PASSWORD || "",
  baseUrl: process.env.SNAPPPAY_BASE_URL || "",
  // Like Zarinpal and Torob Pay: well under the storefront's own 30s HTTP timeout.
  timeoutMs: parseInt(process.env.SNAPPPAY_TIMEOUT_MS || "15000", 10),
}));
