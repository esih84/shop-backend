import { registerAs } from "@nestjs/config";

/**
 * Zarinpal payment gateway configuration (sandbox mode for testing).
 * https://www.zarinpal.com/docs/paymentGateway/sandBox.html
 */
export default registerAs("zarinpal", () => ({
  merchantId:
    process.env.ZARINPAL_MERCHANT_ID || "00000000-0000-0000-0000-000000000000",
  requestUrl:
    process.env.ZARINPAL_REQUEST_URL ||
    "https://sandbox.zarinpal.com/pg/v4/payment/request.json",
  verifyUrl:
    process.env.ZARINPAL_VERIFY_URL ||
    "https://sandbox.zarinpal.com/pg/v4/payment/verify.json",
  gatewayUrl:
    process.env.ZARINPAL_GATEWAY_URL ||
    "https://sandbox.zarinpal.com/pg/StartPay",
  // A hung gateway must fail well before the storefront's own 30s HTTP timeout, so the user
  // gets an actionable error (and the retry button) instead of a frozen page.
  timeoutMs: parseInt(process.env.ZARINPAL_TIMEOUT_MS || "15000", 10),
}));
