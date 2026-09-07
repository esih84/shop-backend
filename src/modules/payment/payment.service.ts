import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, MoreThanOrEqual, Repository } from "typeorm";
import { Order, OrderStatus } from "../orders/entities/order.entity";
import { User } from "../users/entities/user.entity";
import { Payment, PaymentSource, PaymentStatus } from "./entities/payment.entity";
import { ZarinpalService } from "./zarinpal.service";
import { CrmService } from "../crm/crm.service";
import { SmsNotificationsService } from "../sms/sms-notifications.service";
import { EmptyCartException, OrdersService } from "../orders/orders.service";
import { CreateOrderDto } from "../orders/dto/order.dto";

/**
 * The public face of a payment link — everything the page at `/p/<token>` needs, and nothing
 * more. See `PaymentService.getLinkView`.
 */
export interface PaymentLinkView {
  orderNumber: string | null;
  status: OrderStatus;
  /** Whether the link can still start a payment right now. */
  payable: boolean;
  expired: boolean;
  expiresAt: Date | null;
  totalAmount: number;
  discountAmount: number;
  finalAmount: number;
  items: {
    productName: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
  }[];
  shippingMethodLabel: string | null;
  shippingAddress: {
    firstName: string;
    lastName: string;
    province?: string;
    city: string;
    address: string;
    plaque: string;
  } | null;
}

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

  /** How long a repeat checkout counts as a retry of the last order rather than a new order. */
  private readonly reuseWindowMinutes =
    Number(process.env.ORDER_REUSE_WINDOW_MINUTES) > 0
      ? Number(process.env.ORDER_REUSE_WINDOW_MINUTES)
      : 15;

  /**
   * One-step checkout (like Snappfood): creates a PENDING order from the user's cart,
   * then creates the payment transaction and returns the gateway URL — all in one request.
   * Stock is reserved and the cart is emptied when the order is created; coupon/points are
   * consumed on successful payment confirmation.
   */
  async checkout(
    user: User,
    dto: CreateOrderDto,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    const startedAt = Date.now();
    let order: Order;
    try {
      order = await this.ordersService.createFromCart(user, dto);
    } catch (err) {
      // A previous attempt may already have created the order — the browser timed out while the
      // backend finished, the user double-clicked, or the gateway leg failed. The cart is emptied
      // atomically with order creation, so an empty cart here can mean "retry", not "new order";
      // creating a second order would reserve the same stock twice.
      if (err instanceof EmptyCartException) {
        const reusable = await this.findRecentUnpaidOrder(user.id);
        if (reusable) return this.startPayment(user, reusable);
      }
      throw err;
    }
    const orderMs = Date.now() - startedAt;

    // Let the customer know the order is registered and waiting for payment. Fire-and-forget:
    // the SMS must never delay or break the redirect to the gateway.
    void this.sendAwaitingPaymentSms(order.id);

    const gatewayStartedAt = Date.now();
    try {
      const result = await this.startPayment(user, order);
      this.logger.log(
        `checkout order=${orderMs}ms gateway=${Date.now() - gatewayStartedAt}ms ` +
          `total=${Date.now() - startedAt}ms orderNumber=${order.orderNumber ?? order.id}`,
      );
      return result;
    } catch (err) {
      // The order exists and already holds reserved stock — only the gateway leg failed. Return
      // its id so the storefront can offer "retry payment" instead of a dead end.
      this.logger.error(
        `شروع پرداخت برای سفارش ${order.orderNumber ?? order.id} شکست خورد: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw new BadRequestException({
        message: this.errorMessage(
          err,
          "سفارش شما ثبت شد اما اتصال به درگاه پرداخت برقرار نشد",
        ),
        orderId: order.id,
        orderNumber: order.orderNumber,
      });
    }
  }

  /** The newest still-unpaid order created inside the reuse window, if any. */
  private async findRecentUnpaidOrder(userId: string): Promise<Order | null> {
    const since = new Date(Date.now() - this.reuseWindowMinutes * 60 * 1000);
    return this.dataSource.getRepository(Order).findOne({
      where: {
        userId,
        status: OrderStatus.AWAITING_PAYMENT,
        createdAt: MoreThanOrEqual(since),
      },
      order: { createdAt: "DESC" },
    });
  }

  /**
   * "Awaiting payment" status SMS for a freshly created order. Silently does nothing when no
   * active template exists, and never throws — order placement must not depend on it.
   */
  private async sendAwaitingPaymentSms(orderId: string): Promise<void> {
    try {
      // sendOrderStatus needs the order with its user loaded.
      const fresh = await this.dataSource.getRepository(Order).findOne({
        where: { id: orderId },
        relations: { user: true },
      });
      if (fresh) await this.smsNotifications.sendOrderStatus(fresh);
    } catch (e) {
      this.logger.warn(`awaiting-payment SMS failed: ${e}`);
    }
  }

  /** Pulls the user-facing message out of a Nest exception so it is not replaced by a generic one. */
  private errorMessage(err: unknown, fallback: string): string {
    if (err instanceof HttpException) {
      const res = err.getResponse();
      if (typeof res === "string") return res;
      const message = (res as { message?: string | string[] })?.message;
      if (Array.isArray(message)) return message[0] ?? fallback;
      if (typeof message === "string") return message;
    }
    return fallback;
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

  /**
   * Create a payment record for an order and get the Zarinpal gateway URL.
   *
   * `payer` is whoever the gateway should be told about — the signed-in customer at checkout, or
   * the order's owner when the payment came from a shared link, where there is no session at all.
   * `source` is stored so `verify` knows which page to send them back to.
   */
  private async startPayment(
    payer: User,
    order: Order,
    source: PaymentSource = PaymentSource.STOREFRONT,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    const amount = Number(order.finalAmount);
    if (!(amount > 0)) {
      throw new BadRequestException("مبلغ سفارش نامعتبر است");
    }

    const payment = await this.paymentRepo.save(
      this.paymentRepo.create({
        orderId: order.id,
        userId: payer.id,
        amount,
        source,
        status: PaymentStatus.PENDING,
      }),
    );

    const appUrl = this.config.get<string>("app.url");
    const { authority, gatewayUrl } = await this.zarinpal.request({
      amount,
      description: `پرداخت سفارش ${order.orderNumber ?? order.id}`,
      callbackUrl: `${appUrl}/api/v1/payments/verify`,
      mobile: payer.phone,
      email: payer.email ?? undefined,
    });

    payment.authority = authority;
    await this.paymentRepo.save(payment);

    return { gatewayUrl, authority, orderId: order.id };
  }

  /**
   * What the public payment page shows for a link.
   *
   * Deliberately not the order entity: the link is opened by whoever holds it, with no sign-in,
   * so it hands out only what the payer needs to recognise the order and check where it is going
   * — never the customer's phone number, account, or anything about other orders.
   */
  async getLinkView(token: string): Promise<PaymentLinkView> {
    const order = await this.dataSource.getRepository(Order).findOne({
      where: { paymentLinkToken: token },
      relations: { items: true },
    });
    if (!order) throw new NotFoundException("لینک پرداخت معتبر نیست");

    const expiresAt = order.paymentLinkExpiresAt ?? null;
    const expired = !!expiresAt && expiresAt.getTime() <= Date.now();

    return {
      orderNumber: order.orderNumber ?? null,
      status: order.status,
      payable: order.status === OrderStatus.AWAITING_PAYMENT && !expired,
      expired,
      expiresAt,
      totalAmount: Number(order.totalAmount),
      discountAmount: Number(order.discountAmount),
      finalAmount: Number(order.finalAmount),
      items: (order.items ?? []).map((item) => ({
        productName: item.productName,
        quantity: item.quantity,
        unitPrice: Number(item.unitPrice),
        totalPrice: Number(item.totalPrice),
      })),
      shippingMethodLabel: order.shippingMethodLabel ?? null,
      shippingAddress: order.shippingAddress
        ? {
            firstName: order.shippingAddress.firstName,
            lastName: order.shippingAddress.lastName,
            province: order.shippingAddress.province,
            city: order.shippingAddress.city,
            address: order.shippingAddress.address,
            plaque: order.shippingAddress.plaque,
          }
        : null,
    };
  }

  /**
   * Start a gateway payment from a shared link. There is no session here — the token is the only
   * credential, so every condition (does it exist, is the order still unpaid, has the link
   * outlived its window) is re-checked on this side before any money is asked for.
   */
  async startLinkPayment(
    token: string,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    const order = await this.dataSource.getRepository(Order).findOne({
      where: { paymentLinkToken: token },
      relations: { user: true },
    });
    if (!order) throw new NotFoundException("لینک پرداخت معتبر نیست");
    if (order.status !== OrderStatus.AWAITING_PAYMENT) {
      throw new BadRequestException("این سفارش قابل پرداخت نیست");
    }
    const expiresAt = order.paymentLinkExpiresAt;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException(
        "مهلت این لینک پرداخت به پایان رسیده است؛ با فروشگاه تماس بگیرید",
      );
    }
    if (!order.user) {
      throw new BadRequestException("مشتری این سفارش یافت نشد");
    }

    return this.startPayment(order.user, order, PaymentSource.LINK);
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
    // A link payer has no session: the storefront's order page would only bounce them to login,
    // so they go back to the link they came from, which shows the same result.
    const linkToken =
      payment.source === PaymentSource.LINK
        ? payment.order?.paymentLinkToken
        : null;
    const failUrl = linkToken
      ? `${frontendUrl}/p/${linkToken}?status=failed`
      : `${frontendUrl}/payment/callback?status=failed&orderId=${orderId}`;
    const successUrl = (refId?: string) =>
      linkToken
        ? `${frontendUrl}/p/${linkToken}?status=success&refId=${refId ?? ""}`
        : `${frontendUrl}/payment/callback?status=success&orderId=${orderId}&refId=${refId ?? ""}`;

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

    // Best-effort side effects (RFM update + paid-status SMS) must not delay the user's redirect,
    // so they are fire-and-forget: kicked off in the background and never awaited.
    void this.crmService
      .recordPurchase(payment.userId, Number(payment.amount), paidAt)
      .catch((e) => this.logger.warn(`recordPurchase failed: ${e}`));
    // The paid order goes through the same status-change SMS path as every other status;
    // sendOrderStatus needs the order with its user loaded, so reload it here.
    void this.dataSource
      .getRepository(Order)
      .findOne({ where: { id: orderId }, relations: { user: true } })
      .then((fresh) => fresh && this.smsNotifications.sendOrderStatus(fresh))
      .catch((e) => this.logger.warn(`paid status SMS failed: ${e}`));

    return successUrl(result.refId);
  }
}
