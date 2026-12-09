import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CACHE_MANAGER } from "@nestjs/cache-manager";
import type { Cache } from "cache-manager";
import { IntegrationsService } from "../integrations/integrations.service";
import { TOROBPAY_DEFAULT_BASE_URL } from "../../config/torobpay.config";
import { PaymentGateway } from "./entities/payment.entity";
import {
  InstallmentEligibility,
  InstallmentGatewayClient,
  InstallmentGatewayError,
  InstallmentPaymentRequest,
  InstallmentSettings,
  isHostOf,
  toRial,
} from "./installment-gateway.client";

/**
 * Amount range Torob Pay accepts, in Toman (the doc gives 200,000 – 1,000,000,000 Rial). Checked
 * locally too, so an out-of-range cart never costs a round trip.
 */
export const TOROBPAY_MIN_AMOUNT = 20_000;
export const TOROBPAY_MAX_AMOUNT = 100_000_000;

/** Error codes of the doc that callers branch on. */
export enum TorobPayErrorCode {
  /** The order is not in a state that allows the call (e.g. verify before the customer paid). */
  INVALID_ORDER_STATE = "1053",
  /** revert asked for more than 30 minutes after the payment. */
  TOO_LATE_FOR_REVERT = "1065",
}

/**
 * Torob Pay CPG, the four-instalment credit product.
 * https://storage.torobpay.com/backend/cpg_documents/TorobPayCPG.pdf
 *
 * Status mapping of the doc: PENDING = NEW/IPG/W_FOR_VERIFY, VERIFY = W_FOR_SETTLE,
 * SETTLE = ONGOING/PAID/UPDATED, REVERT = FAILED/CANCELED. A paid order not verified within ~10
 * minutes fails and is refunded; a verified one settles by itself after 10 minutes.
 */
@Injectable()
export class TorobPayService extends InstallmentGatewayClient {
  readonly gateway = PaymentGateway.TOROBPAY as const;
  readonly label = "ترب‌پی";
  readonly requiresAddress = true;
  readonly settleRequired = false;
  protected readonly integrationKey = "torobpay";
  protected readonly configNamespace = "torobpay";
  protected readonly defaultBaseUrl = TOROBPAY_DEFAULT_BASE_URL;

  constructor(
    config: ConfigService,
    integrations: IntegrationsService,
    @Inject(CACHE_MANAGER) cache: Cache,
  ) {
    super(config, integrations, cache);
  }

  inAmountRange(amount: number): boolean {
    return amount >= TOROBPAY_MIN_AMOUNT && amount <= TOROBPAY_MAX_AMOUNT;
  }

  isStateRefusal(err: unknown): boolean {
    return (
      err instanceof InstallmentGatewayError &&
      err.code === TorobPayErrorCode.INVALID_ORDER_STATE
    );
  }

  /** The doc sends username/password as JSON (the official plugin sends a form instead). */
  protected oauthRequest(settings: InstallmentSettings) {
    return {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: settings.username, password: settings.password }),
    };
  }

  protected tokenBody(req: InstallmentPaymentRequest) {
    return {
      amount: toRial(req.amount),
      discountAmount: toRial(req.discountAmount),
      paymentMethodTypeDto: "ONLINE_CREDIT",
      returnURL: req.returnUrl,
      transactionId: req.transactionId,
      mobile: req.mobile,
      registration_phone_number: req.mobile,
      customer_full_name: req.customerFullName,
      province: req.province,
      city: req.city,
      address: req.address,
      postalCode: req.postalCode,
      // The doc accepts exactly one cart per order.
      cartList: [
        {
          cartId: req.cart.id,
          totalAmount: toRial(req.cart.totalAmount),
          taxAmount: 0,
          shippingAmount: 0,
          isTaxIncluded: false,
          isShipmentIncluded: false,
          cartItems: req.cart.items.map((item) => ({
            id: item.id,
            name: item.name,
            count: item.count,
            amount: toRial(item.amount),
            category: item.category,
            commissionType: 0,
          })),
        },
      ],
    };
  }

  protected parseEligibility(res: Record<string, unknown>): InstallmentEligibility {
    return {
      eligible: res.eligible === true,
      title: typeof res.title_message === "string" ? res.title_message : "",
      description: typeof res.description === "string" ? res.description : "",
    };
  }

  protected isOwnHost(host: string): boolean {
    return isHostOf(host, "torobpay.com");
  }
}
