import { registerAs } from "@nestjs/config";

export default registerAs("app", () => ({
  nodeEnv: process.env.NODE_ENV || "development",
  port: parseInt(process.env.PORT || "3000", 10),
  url: process.env.APP_URL,
  // Storefront (frontend) URL for returning the user after payment
  frontendUrl: process.env.FRONTEND_URL,
  // Shared secret for the storefront's /api/revalidate hook, called when the
  // admin saves site settings. Leave empty to fall back to the storefront's own
  // daily revalidation instead of pushing the change immediately.
  revalidateSecret: process.env.REVALIDATE_SECRET || "",
  // List of allowed CORS origins in production (comma-separated; storefront + dashboard)
  corsOrigins: process.env.CORS_ORIGINS || "",

  // OTP
  // Kept in sync with the storefront's OTP_TTL_MS resend countdown (2 minutes)
  otpExpiryMinutes: parseInt(process.env.OTP_EXPIRY_MINUTES || "2", 10),
  otpLength: parseInt(process.env.OTP_LENGTH || "5", 10),
  otpMaxAttempts: parseInt(process.env.OTP_MAX_ATTEMPTS || "5", 10),

  // Rate limiting
  throttleTtl: parseInt(process.env.THROTTLE_TTL || "60", 10),
  throttleLimit: parseInt(process.env.THROTTLE_LIMIT || "100", 10),

  // Loyalty
  pointsPerPurchaseRatio: parseInt(
    process.env.POINTS_PER_PURCHASE_RATIO || "100",
    10,
  ),
  pointsPerReview: parseInt(process.env.POINTS_PER_REVIEW || "10", 10),
  pointsPerReferral: parseInt(process.env.POINTS_PER_REFERRAL || "50", 10),
  birthdayBonusPoints: parseInt(process.env.BIRTHDAY_BONUS_POINTS || "100", 10),
  firstPurchaseBonusPoints: parseInt(
    process.env.FIRST_PURCHASE_BONUS_POINTS || "50",
    10,
  ),

  // SMS
  smsProvider: process.env.SMS_PROVIDER || "kavenegar",
  smsApiKey: process.env.SMS_API_KEY || "",
  smsSender: process.env.SMS_SENDER || "",
  // Approved template name in the Kavenegar panel for sending the one-time code
  smsTemplate: process.env.SMS_TEMPLATE || "",
  // Melipayamak (used when SMS_PROVIDER=melipayamak or chosen in the panel)
  melipayamakUsername: process.env.MELIPAYAMAK_USERNAME || "",
  melipayamakPassword: process.env.MELIPAYAMAK_PASSWORD || "",
  melipayamakSender: process.env.MELIPAYAMAK_SENDER || "",
  melipayamakOtpBodyId: process.env.MELIPAYAMAK_OTP_BODY_ID || "",

  // Encrypts the secret fields (SMS key, merchant id) saved from the panel's integrations page
  integrationsEncKey: process.env.INTEGRATIONS_ENC_KEY || "",

  // Email
  mailHost: process.env.MAIL_HOST || "smtp.gmail.com",
  mailPort: parseInt(process.env.MAIL_PORT || "587", 10),
  mailUser: process.env.MAIL_USER || "",
  mailPassword: process.env.MAIL_PASSWORD || "",
  mailFrom: process.env.MAIL_FROM || "noreply@example.com",
}));
