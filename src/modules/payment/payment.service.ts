import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";
import { Order, OrderStatus } from "../orders/entities/order.entity";
import { User } from "../users/entities/user.entity";
import { Payment, PaymentStatus } from "./entities/payment.entity";
import { ZarinpalService } from "./zarinpal.service";
import { CrmService } from "../crm/crm.service";
import { SmsNotificationsService } from "../sms/sms-notifications.service";
import { OrdersService } from "../orders/orders.service";
import { CreateOrderDto } from "../orders/dto/order.dto";

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepo: Repository<Payment>,
    private readonly zarinpal: ZarinpalService,
    private readonly config: ConfigService,
    private readonly crmService: CrmService,
    private readonly smsNotifications: SmsNotificationsService,
    private readonly ordersService: OrdersService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * One-step checkout (like Snappfood): creates a PENDING order from the user's cart,
   * then creates the payment transaction and returns the gateway URL — all in one request.
   * Resource consumption (stock/coupon/points/cart) happens on successful payment confirmation, not here.
   */
  async checkout(
    user: User,
    dto: CreateOrderDto,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    const order = await this.ordersService.createFromCart(user, dto);
    return this.startPayment(user, order);
  }

  /**
   * Re-payment of an existing PENDING order (for the "retry payment" button).
   * No new order is created; it only creates a new transaction for the same order.
   */
  async createForOrder(
    user: User,
    orderId: string,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    const order = await this.ordersService.findById(orderId, user.id);
    if (order.status !== OrderStatus.AWAITING_PAYMENT) {
      throw new BadRequestException("این سفارش قابل پرداخت نیست");
    }
    return this.startPayment(user, order);
  }

  /** Create a payment record for an order and get the Zarinpal gateway URL. */
  private async startPayment(
    user: User,
    order: Order,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    const amount = Number(order.finalAmount);
    if (!(amount > 0)) {
      throw new BadRequestException("مبلغ سفارش نامعتبر است");
    }

    const payment = await this.paymentRepo.save(
      this.paymentRepo.create({
        orderId: order.id,
        userId: user.id,
        amount,
        status: PaymentStatus.PENDING,
      }),
    );

    const appUrl = this.config.get<string>("app.url");
    const { authority, gatewayUrl } = await this.zarinpal.request({
      amount,
      description: `پرداخت سفارش ${order.orderNumber ?? order.id}`,
      callbackUrl: `${appUrl}/api/v1/payments/verify`,
      mobile: user.phone,
      email: user.email ?? undefined,
    });

    payment.authority = authority;
    await this.paymentRepo.save(payment);

    return { gatewayUrl, authority, orderId: order.id };
  }

  /**
   * Verify the return from the gateway. Returns the storefront return URL so the controller
   * can redirect the user.
   */
  async verify(authority: string, status: string): Promise<string> {
    const frontendUrl = this.config.get<string>("app.frontendUrl");

    const payment = await this.paymentRepo.findOne({
      where: { authority },
      relations: { order: true },
    });
    if (!payment) {
      return `${frontendUrl}/payment/callback?status=failed`;
    }

    const orderId = payment.orderId;
    const failUrl = `${frontendUrl}/payment/callback?status=failed&orderId=${orderId}`;
    const successUrl = (refId?: string) =>
      `${frontendUrl}/payment/callback?status=success&orderId=${orderId}&refId=${refId ?? ""}`;

    // Already-successful payment → same result
    if (payment.status === PaymentStatus.PAID) {
      return successUrl(payment.refId);
    }

    if (status !== "OK") {
      if (payment.status === PaymentStatus.PENDING) {
        payment.status = PaymentStatus.FAILED;
        await this.paymentRepo.save(payment);
      }
      return failUrl;
    }

    const result = await this.zarinpal.verify({
      authority,
      amount: Number(payment.amount),
    });

    if (!result.ok) {
      payment.status = PaymentStatus.FAILED;
      await this.paymentRepo.save(payment);
      return failUrl;
    }

    // Resource consumption (stock/coupon/points/cart) + order becoming CONFIRMED + payment becoming PAID,
    // all in one atomic transaction. If stock at payment time is insufficient, the whole transaction is rolled back.
    const paidAt = new Date();
    let confirmed: boolean;
    try {
      confirmed = await this.dataSource.transaction(async (manager) => {
        const order = await manager.findOne(Order, {
          where: { id: orderId },
          lock: { mode: "pessimistic_write" },
        });
        // idempotency: if the order is no longer PENDING (e.g. a duplicate callback) we do not consume again.
        if (!order || order.status !== OrderStatus.AWAITING_PAYMENT) {
          return false;
        }
        await this.ordersService.confirmPaidOrder(manager, order, paidAt);
        await manager.update(Payment, payment.id, {
          status: PaymentStatus.PAID,
          refId: result.refId,
        });
        return true;
      });
    } catch (err) {
      // The gateway payment succeeded but order confirmation failed (e.g. stock ran out at payment time).
      // The whole transaction was rolled back and no half-written data remains; but money was taken and a manual refund is required.
      this.logger.error(
        `تأیید سفارش ${orderId} پس از پرداخت موفق ${payment.id} شکست خورد — نیازمند بازگشت‌وجه دستی`,
        err instanceof Error ? err.stack : String(err),
      );
      return failUrl;
    }

    if (!confirmed) {
      // The order was no longer PENDING. If the payment was already PAID (parallel/duplicate callback) the result is success;
      // otherwise money was taken at the gateway but the order cannot be confirmed and needs a manual refund.
      const fresh = await this.paymentRepo.findOne({
        where: { id: payment.id },
      });
      if (fresh?.status === PaymentStatus.PAID) {
        return successUrl(fresh.refId);
      }
      this.logger.error(
        `پرداخت ${payment.id} در درگاه موفق شد ولی سفارش ${orderId} قابل‌تأیید نبود (وضعیت ≠ PENDING) — نیازمند بازگشت‌وجه/رسیدگی دستی`,
      );
      return failUrl;
    }

    // Best-effort side effects (RFM update + purchase SMS) must not delay the user's redirect,
    // so they are fire-and-forget: kicked off in the background and never awaited.
    void this.crmService
      .recordPurchase(payment.userId, Number(payment.amount), paidAt)
      .catch((e) => this.logger.warn(`recordPurchase failed: ${e}`));
    void this.smsNotifications
      .sendPurchaseConfirmation(orderId)
      .catch((e) => this.logger.warn(`purchase SMS failed: ${e}`));

    return successUrl(result.refId);
  }
}
