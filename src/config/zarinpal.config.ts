import { registerAs } from "@nestjs/config";

/**
 * Zarinpal payment gateway configuration (sandbox mode for testing).
 * https://www.zarinpal.com/docs/paymentGateway/sandBox.html
 */
export const ZARINPAL_ENDPOINTS = {
  production: {
    requestUrl: "https://payment.zarinpal.com/pg/v4/payment/request.json",
    verifyUrl: "https://payment.zarinpal.com/pg/v4/payment/verify.json",
    gatewayUrl: "https://payment.zarinpal.com/pg/StartPay",
  },
  sandbox: {
    requestUrl: "https://sandbox.zarinpal.com/pg/v4/payment/request.json",
    verifyUrl: "https://sandbox.zarinpal.com/pg/v4/payment/verify.json",
    gatewayUrl: "https://sandbox.zarinpal.com/pg/StartPay",
  },
} as const;

export type ZarinpalMode = keyof typeof ZARINPAL_ENDPOINTS;

export default registerAs("zarinpal", () => {
  const requestUrl =
    process.env.ZARINPAL_REQUEST_URL || ZARINPAL_ENDPOINTS.sandbox.requestUrl;
  return {
    merchantId:
      process.env.ZARINPAL_MERCHANT_ID || "00000000-0000-0000-0000-000000000000",
    requestUrl,
    verifyUrl:
      process.env.ZARINPAL_VERIFY_URL || ZARINPAL_ENDPOINTS.sandbox.verifyUrl,
    gatewayUrl:
      process.env.ZARINPAL_GATEWAY_URL || ZARINPAL_ENDPOINTS.sandbox.gatewayUrl,
    /** Shown in the panel as the `.env` value of the gateway mode. */
    mode: (requestUrl.includes("sandbox") ? "sandbox" : "production") as ZarinpalMode,
    // A hung gateway must fail well before the storefront's own 30s HTTP timeout, so the user
    // gets an actionable error (and the retry button) instead of a frozen page.
    timeoutMs: parseInt(process.env.ZARINPAL_TIMEOUT_MS || "15000", 10),
  };
});
