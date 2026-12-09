import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CACHE_MANAGER } from "@nestjs/cache-manager";
import type { Cache } from "cache-manager";
import { IntegrationsService } from "../integrations/integrations.service";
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
 * SnappPay instalment gateway («اسنپ‌پی»). Same REST surface as Torob Pay; what differs:
 * - OAuth is a form password grant with `scope=online-merchant`.
 * - `paymentMethodTypeDto` is INSTALLMENT, the mobile goes as +98…, no address is needed.
 * - The amount range comes only from `eligible` — nothing is hard-coded here.
 * - A verified payment that is never settled is reverted, so settle is retried until it lands.
 * - `errorData.message` is Persian text meant for the customer.
 */
@Injectable()
export class SnappPayService extends InstallmentGatewayClient {
  readonly gateway = PaymentGateway.SNAPPPAY as const;
  readonly label = "اسنپ‌پی";
  readonly requiresAddress = false;
  readonly settleRequired = true;
  protected readonly integrationKey = "snapppay";
  protected readonly configNamespace = "snapppay";
  protected readonly defaultBaseUrl = "";
  protected readonly errorDataIsForCustomer = true;

  constructor(
    config: ConfigService,
    integrations: IntegrationsService,
    @Inject(CACHE_MANAGER) cache: Cache,
  ) {
    super(config, integrations, cache);
  }

  inAmountRange(amount: number): boolean {
    return amount > 0;
  }

  /**
   * No public list of SnappPay's error codes: any refusal the API answers with a code is treated
   * as a state refusal and settled by asking `status`, which is safe — an unknown status only
   * leaves the attempt pending for the reconcile job.
   */
  isStateRefusal(err: unknown): boolean {
    return err instanceof InstallmentGatewayError && err.code !== null;
  }

  protected oauthRequest(settings: InstallmentSettings) {
    return {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "password",
        scope: "online-merchant",
        username: settings.username,
        password: settings.password,
      }).toString(),
    };
  }

  protected tokenBody(req: InstallmentPaymentRequest) {
    return {
      amount: toRial(req.amount),
      discountAmount: toRial(req.discountAmount),
      externalSourceAmount: 0,
      mobile: toSnappPayMobile(req.mobile),
      paymentMethodTypeDto: "INSTALLMENT",
      returnURL: req.returnUrl,
      transactionId: req.transactionId,
      cartList: [
        {
          // Numbers the cart inside the order; an order has exactly one.
          cartId: 1,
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
          })),
        },
      ],
    };
  }

  protected parseEligibility(res: Record<string, unknown>): InstallmentEligibility {
    const text = (...keys: string[]) => {
      for (const key of keys) if (typeof res[key] === "string") return res[key] as string;
      return "";
    };
    return {
      eligible: res.eligible === true,
      title: text("title_message", "titleMessage", "title"),
      description: text("description"),
    };
  }

  protected isOwnHost(host: string): boolean {
    return isHostOf(host, "snapppay.ir");
  }
}

/** SnappPay wants `+989xxxxxxxxx`; our phones are stored as `09xxxxxxxxx`. */
export function toSnappPayMobile(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("98")) return `+${digits}`;
  if (digits.startsWith("0")) return `+98${digits.slice(1)}`;
  return `+98${digits}`;
}
