import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CACHE_MANAGER } from "@nestjs/cache-manager";
import type { Cache } from "cache-manager";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, In, MoreThanOrEqual, Repository } from "typeorm";
import { Order, OrderSource, OrderStatus } from "../orders/entities/order.entity";
import { User } from "../users/entities/user.entity";
import {
  OnlinePaymentGateway,
  Payment,
  PaymentGateway,
  PaymentPurpose,
  PaymentSource,
  PaymentStatus,
} from "./entities/payment.entity";
import { ZarinpalService } from "./zarinpal.service";
import { TorobPayService } from "./torobpay.service";
import { SnappPayService } from "./snapppay.service";
import {
  INSTALLMENT_GATEWAYS,
  InstallmentCallbackState,
  InstallmentEligibility,
  InstallmentGateway,
  InstallmentGatewayClient,
  InstallmentGatewayError,
  InstallmentRemoteStatus,
  isInstallmentGateway,
} from "./installment-gateway.client";
import { Product } from "../products/entities/product.entity";
import { CrmService } from "../crm/crm.service";
import { SmsNotificationsService } from "../sms/sms-notifications.service";
import { EmptyCartException, OrdersService } from "../orders/orders.service";
import { CreateOrderDto, GuestCheckoutDto } from "../orders/dto/order.dto";
import { SettingsService } from "../settings/settings.service";

/** Unpaid guest orders one phone may hold at once (see `countRecentUnpaidGuestOrders`). */
const GUEST_UNPAID_ORDERS_PER_HOUR = 3;

/** What a guest checkout returns: the gateway, plus the public page the guest follows it on. */
export interface GuestCheckoutResult {
  gatewayUrl: string;
  authority: string;
  orderId: string;
  paymentToken: string;
}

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
  /**
   * What a paid order still owes after the shop edited it. When it is above 0 the link pays
   * this amount, not `finalAmount`.
   */
  balanceDue: number;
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
    address?: string;
    plaque?: string;
  } | null;
}

@Injectable()
export class PaymentService implements OnModuleInit {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepo: Repository<Payment>,
    private readonly zarinpal: ZarinpalService,
    torobPay: TorobPayService,
    snappPay: SnappPayService,
    private readonly config: ConfigService,
    private readonly crmService: CrmService,
    private readonly smsNotifications: SmsNotificationsService,
    private readonly ordersService: OrdersService,
    private readonly dataSource: DataSource,
    private readonly settingsService: SettingsService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {
    this.installmentClients = {
      [PaymentGateway.TOROBPAY]: torobPay,
      [PaymentGateway.SNAPPPAY]: snappPay,
    };
  }

  /** The instalment gateways (Torob Pay, SnappPay), which share one payment flow. */
  private readonly installmentClients: Record<InstallmentGateway, InstallmentGatewayClient>;

  onModuleInit(): void {
    // Cancelling or refunding an instalment order in the panel must cancel it at the gateway too.
    this.ordersService.registerPaidOrderCancelHook((orderId) =>
      this.cancelInstallmentForOrder(orderId),
    );
  }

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
    // Refuse a switched-off gateway before any stock is reserved for the order.
    await this.assertGatewayAvailable(dto.gateway);
    if (dto.useWallet && isInstallmentGateway(dto.gateway)) {
      throw new BadRequestException(walletWithInstallmentMessage(this.installment(dto.gateway)));
    }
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
        if (reusable) {
          return this.startPayment(user, reusable, PaymentSource.STOREFRONT, dto.gateway);
        }
      }
      this.logger.warn(
        `checkout rejected before the order was created: user=${user.id} ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw err;
    }
    const orderMs = Date.now() - startedAt;

    // The wallet covered the whole order: it is paid here and now, without a gateway.
    if (Number(order.walletAmount ?? 0) >= Number(order.finalAmount)) {
      return this.completeWalletOrder(order);
    }

    // Let the customer know the order is registered and waiting for payment. Fire-and-forget:
    // the SMS must never delay or break the redirect to the gateway.
    void this.sendAwaitingPaymentSms(order.id);

    const gatewayStartedAt = Date.now();
    try {
      const result = await this.startPayment(
        user,
        order,
        PaymentSource.STOREFRONT,
        dto.gateway,
      );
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

  /**
   * One-step checkout without signing in — only while the panel's `orders.requireLogin` is off.
   *
   * Like `checkout`, but the guest has no server cart to empty, so a repeat of the same attempt is
   * recognised by its `checkoutKey` instead: the first request remembers which order it made, and
   * a repeat (double click, timed-out request) is sent to the gateway for that order rather than
   * reserving the stock a second time.
   */
  async guestCheckout(dto: GuestCheckoutDto): Promise<GuestCheckoutResult> {
    const settings = await this.settingsService.getFlat();
    if (settings["orders.requireLogin"] !== false) {
      throw new ForbiddenException("برای ثبت سفارش ابتدا وارد حساب کاربری خود شوید");
    }

    await this.assertGatewayAvailable(dto.gateway);

    const cacheKey = `guest-checkout:${dto.checkoutKey}`;
    const previousOrderId = await this.cache.get<string>(cacheKey);
    if (previousOrderId) {
      const previous = await this.dataSource.getRepository(Order).findOne({
        where: { id: previousOrderId },
        relations: { user: true },
      });
      if (
        previous?.user &&
        previous.paymentLinkToken &&
        previous.status === OrderStatus.AWAITING_PAYMENT
      ) {
        return this.startGuestPayment(previous.user, previous, dto.gateway);
      }
    }

    const startedAt = Date.now();
    let created: { order: Order; customer: User };
    try {
      // The per-phone cap needs the account, which createGuestOrder resolves; it is passed in
      // because it is about this public endpoint's exposure, not about orders.
      created = await this.ordersService.createGuestOrder(dto, (userId) =>
        this.assertGuestQuota(userId),
      );
    } catch (err) {
      this.logger.warn(
        `guest checkout rejected before the order was created: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      throw err;
    }
    const { order, customer } = created;
    await this.cache.set(
      cacheKey,
      order.id,
      this.reuseWindowMinutes * 60 * 1000,
    );

    void this.sendGuestOrderSms(order.id, order.paymentLinkToken!);

    try {
      const result = await this.startGuestPayment(customer, order, dto.gateway);
      this.logger.log(
        `guest checkout total=${Date.now() - startedAt}ms orderNumber=${order.orderNumber ?? order.id}`,
      );
      return result;
    } catch (err) {
      this.logger.error(
        `شروع پرداخت برای سفارش مهمان ${order.orderNumber ?? order.id} شکست خورد: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      // The guest can still pay from the public page; the token takes them there.
      throw new BadRequestException({
        message: this.errorMessage(
          err,
          "سفارش شما ثبت شد اما اتصال به درگاه پرداخت برقرار نشد",
        ),
        orderId: order.id,
        orderNumber: order.orderNumber,
        paymentToken: order.paymentLinkToken,
      });
    }
  }

  private async startGuestPayment(
    payer: User,
    order: Order,
    gateway?: OnlinePaymentGateway,
  ): Promise<GuestCheckoutResult> {
    const result = await this.startPayment(
      payer,
      order,
      PaymentSource.STOREFRONT,
      gateway,
    );
    return { ...result, paymentToken: order.paymentLinkToken! };
  }

  private async assertGuestQuota(userId: string): Promise<void> {
    const unpaid = await this.ordersService.countRecentUnpaidGuestOrders(userId);
    if (unpaid >= GUEST_UNPAID_ORDERS_PER_HOUR) {
      throw new BadRequestException(
        "برای این شماره چند سفارش پرداخت‌نشده ثبت شده است؛ آن‌ها را پرداخت کنید یا کمی بعد دوباره تلاش کنید",
      );
    }
  }

  /**
   * The guest's only way back to the order is its public page, so the text carries that link.
   * Without an active `payment_link` template it falls back to the usual "awaiting payment"
   * status text. Never throws — the order must not depend on it.
   */
  private async sendGuestOrderSms(orderId: string, token: string): Promise<void> {
    try {
      const fresh = await this.dataSource.getRepository(Order).findOne({
        where: { id: orderId },
        relations: { user: true },
      });
      if (!fresh) return;
      const sent = await this.smsNotifications.sendPaymentLink(fresh, token);
      if (!sent) await this.smsNotifications.sendOrderStatus(fresh);
    } catch (e) {
      this.logger.warn(`guest order SMS failed: ${e}`);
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
      this.logger.warn(`awaitingpayment SMS failed: ${e}`);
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
    gateway?: OnlinePaymentGateway,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    await this.assertGatewayAvailable(gateway);
    const order = await this.ordersService.findById(orderId, user.id);
    if (order.status !== OrderStatus.AWAITING_PAYMENT) {
      if (Number(order.balanceDue) > 0) {
        return this.startBalancePayment(user, order, PaymentSource.STOREFRONT);
      }
      throw new BadRequestException("این سفارش قابل پرداخت نیست");
    }
    return this.startPayment(user, order, PaymentSource.STOREFRONT, gateway);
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
    gateway: OnlinePaymentGateway = PaymentGateway.ZARINPAL,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    // The wallet share was set aside when the order was placed; the gateway is asked for the rest.
    const walletAmount = Number(order.walletAmount ?? 0);
    const amount = Number(order.finalAmount) - walletAmount;
    // An edit can lower an unpaid order to what its wallet hold already covers.
    if (!(amount > 0) && walletAmount > 0) {
      return this.completeWalletOrder(order);
    }
    if (!(amount > 0)) {
      throw new BadRequestException("مبلغ سفارش نامعتبر است");
    }
    if (isInstallmentGateway(gateway)) {
      const client = this.installment(gateway);
      if (walletAmount > 0) {
        throw new BadRequestException(walletWithInstallmentMessage(client));
      }
      return this.startInstallmentPayment(client, payer, order, source);
    }

    const payment = await this.paymentRepo.save(
      this.paymentRepo.create({
        orderId: order.id,
        userId: payer.id,
        amount,
        gateway: PaymentGateway.ZARINPAL,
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
   * A gateway payment of what a paid order still owes after an edit. Zarinpal only: an
   * instalment plan cannot be opened for a top-up, and the wallet is not offered here.
   */
  private async startBalancePayment(
    payer: User,
    order: Order,
    source: PaymentSource,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    const amount = Math.round(Number(order.balanceDue));
    if (!(amount > 0)) {
      throw new BadRequestException("این سفارش مابه‌التفاوتی برای پرداخت ندارد");
    }
    const payment = await this.paymentRepo.save(
      this.paymentRepo.create({
        orderId: order.id,
        userId: payer.id,
        amount,
        gateway: PaymentGateway.ZARINPAL,
        source,
        purpose: PaymentPurpose.BALANCE,
        status: PaymentStatus.PENDING,
      }),
    );

    const appUrl = this.config.get<string>("app.url");
    const { authority, gatewayUrl } = await this.zarinpal.request({
      amount,
      description: `مابه‌التفاوت سفارش ${order.orderNumber ?? order.id}`,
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

    const balanceDue = Number(order.balanceDue ?? 0);
    return {
      orderNumber: order.orderNumber ?? null,
      status: order.status,
      payable:
        (order.status === OrderStatus.AWAITING_PAYMENT && !expired) ||
        balanceDue > 0,
      expired,
      expiresAt,
      totalAmount: Number(order.totalAmount),
      discountAmount: Number(order.discountAmount),
      finalAmount: Number(order.finalAmount),
      balanceDue,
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
      if (Number(order.balanceDue) > 0 && order.user) {
        return this.startBalancePayment(order.user, order, PaymentSource.LINK);
      }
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
   * Verify the return from Zarinpal. Returns the storefront return URL so the controller
   * can redirect the user.
   */
  async verify(authority: string, status: string): Promise<string> {
    const frontendUrl = this.config.get<string>("app.frontendUrl");

    const payment = await this.paymentRepo.findOne({
      where: { authority, gateway: PaymentGateway.ZARINPAL },
      relations: { order: true },
    });
    if (!payment) {
      return `${frontendUrl}/payment/callback?status=${PaymentReturnStatus.FAILED}`;
    }
    const urls = this.resultUrls(payment);

    // Already-successful payment → same result
    if (payment.status === PaymentStatus.PAID) {
      return urls.success(payment.refId);
    }

    if (status !== "OK") {
      if (payment.status === PaymentStatus.PENDING) {
        payment.status = PaymentStatus.FAILED;
        await this.paymentRepo.save(payment);
      }
      return urls.failed();
    }

    const result = await this.zarinpal.verify({
      authority,
      amount: Number(payment.amount),
    });

    if (!result.ok) {
      payment.status = PaymentStatus.FAILED;
      await this.paymentRepo.save(payment);
      return urls.failed();
    }

    let outcome: ConfirmOutcome;
    try {
      outcome = await this.confirmPaid(payment, result.refId);
    } catch (err) {
      // The gateway payment succeeded but order confirmation failed (e.g. stock ran out at payment time).
      // The whole transaction was rolled back and no half-written data remains; but money was taken and a manual refund is required.
      this.logger.error(
        `تأیید سفارش ${payment.orderId} پس از پرداخت موفق ${payment.id} شکست خورد — نیازمند بازگشت‌وجه دستی`,
        err instanceof Error ? err.stack : String(err),
      );
      return urls.failed();
    }

    if (outcome === ConfirmOutcome.ALREADY_PAID) {
      const fresh = await this.paymentRepo.findOne({ where: { id: payment.id } });
      return urls.success(fresh?.refId);
    }
    if (outcome === ConfirmOutcome.ORDER_NOT_PAYABLE) {
      // Money was taken at the gateway but the order cannot be confirmed and needs a manual refund.
      this.logger.error(
        `پرداخت ${payment.id} در درگاه موفق شد ولی سفارش ${payment.orderId} قابل‌تأیید نبود (وضعیت ≠ PENDING) — نیازمند بازگشت‌وجه/رسیدگی دستی`,
      );
      return urls.failed();
    }

    return urls.success(result.refId);
  }

  /**
   * Where the customer lands after a gateway round trip. A link payer — or a guest who checked
   * out without signing in — has no session: the storefront's order page would only bounce them
   * to login, so they go back to the order's public page, which shows the same result.
   */
  private resultUrls(payment: Payment) {
    const frontendUrl = this.config.get<string>("app.frontendUrl");
    const orderId = payment.orderId;
    const linkToken =
      payment.source === PaymentSource.LINK ||
      payment.order?.source === OrderSource.GUEST
        ? payment.order?.paymentLinkToken
        : null;
    const page = (status: PaymentReturnStatus, extra = "") =>
      linkToken
        ? `${frontendUrl}/p/${linkToken}?status=${status}${extra}`
        : `${frontendUrl}/payment/callback?status=${status}&orderId=${orderId}${extra}`;
    return {
      success: (refId?: string | null) =>
        page(PaymentReturnStatus.SUCCESS, `&refId=${encodeURIComponent(refId ?? "")}`),
      /** `refunded`: the gateway took the money and has been told to give it back. */
      failed: (refunded = false) =>
        page(PaymentReturnStatus.FAILED, refunded ? "&reason=refunded" : ""),
      /** Paid at the gateway but not confirmed yet; the reconcile job finishes it. */
      pending: () => page(PaymentReturnStatus.PENDING),
    };
  }

  /**
   * Resource consumption (coupon/points) + order becoming PAID + payment becoming PAID, all in
   * one atomic transaction, then the best-effort side effects. Throws when the transaction
   * fails (e.g. stock ran out at payment time) — nothing is written in that case.
   *
   * - `confirmed`: this call made the payment PAID.
   * - `already_paid`: a parallel/duplicate call already did (idempotent).
   * - `order_not_payable`: the order is no longer awaiting payment (cancelled, or paid through
   *   another attempt) — the money just taken has to go back.
   */
  private async confirmPaid(
    payment: Payment,
    refId: string | undefined,
  ): Promise<ConfirmOutcome> {
    const paidAt = new Date();
    if (payment.purpose === PaymentPurpose.BALANCE) {
      return this.confirmBalancePaid(payment, refId);
    }
    // The order's whole price, not this payment's: with a wallet share the gateway took only part.
    const orderTotal = await this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(Order, {
        where: { id: payment.orderId },
        lock: { mode: "pessimistic_write" },
      });
      // idempotency: if the order is no longer PENDING (e.g. a duplicate callback) we do not consume again.
      if (!order || order.status !== OrderStatus.AWAITING_PAYMENT) {
        return null;
      }
      await this.ordersService.confirmPaidOrder(manager, order, paidAt);
      // An admin edit can change the price after the customer opened the gateway (edits wait out
      // a recent payment, so only a very late one gets here). Paid short: the order is still
      // theirs and the rest becomes a balance. Paid over: logged for a manual refund.
      const expected =
        Number(order.finalAmount) - Number(order.walletAmount ?? 0);
      const paidAmount = Number(payment.amount);
      if (paidAmount < expected) {
        await manager.update(Order, order.id, { balanceDue: expected - paidAmount });
      } else if (paidAmount > expected) {
        this.logger.error(
          `پرداخت ${payment.id} برای سفارش ${order.orderNumber ?? order.id} ${paidAmount} بود ولی مبلغ سفارش پس از ویرایش ${expected} است — مابه‌التفاوت باید دستی برگردد`,
        );
      }
      await manager.update(Payment, payment.id, {
        status: PaymentStatus.PAID,
        refId,
      });
      return Number(order.finalAmount);
    });

    if (orderTotal === null) {
      const fresh = await this.paymentRepo.findOne({ where: { id: payment.id } });
      return fresh?.status === PaymentStatus.PAID
        ? ConfirmOutcome.ALREADY_PAID
        : ConfirmOutcome.ORDER_NOT_PAYABLE;
    }

    this.afterPaid(payment.userId, payment.orderId, orderTotal, paidAt);
    return ConfirmOutcome.CONFIRMED;
  }

  /**
   * A payment of an edited order's balance: lowers what the order owes and nothing else — the
   * order was confirmed (coupon, points, wallet, status) when it was first paid.
   */
  private async confirmBalancePaid(
    payment: Payment,
    refId: string | undefined,
  ): Promise<ConfirmOutcome> {
    const applied = await this.dataSource.transaction(async (manager) => {
      const fresh = await manager.findOne(Payment, {
        where: { id: payment.id },
        lock: { mode: "pessimistic_write" },
      });
      if (!fresh || fresh.status === PaymentStatus.PAID) return null;
      const ok = await this.ordersService.applyBalancePayment(
        manager,
        payment.orderId,
        Number(payment.amount),
      );
      if (!ok) return false;
      await manager.update(Payment, payment.id, { status: PaymentStatus.PAID, refId });
      return true;
    });
    if (applied === null) return ConfirmOutcome.ALREADY_PAID;
    if (!applied) return ConfirmOutcome.ORDER_NOT_PAYABLE;
    void this.crmService
      .adjustTotalSpent(payment.userId, Number(payment.amount))
      .catch((e) => this.logger.warn(`adjustTotalSpent failed: ${e}`));
    return ConfirmOutcome.CONFIRMED;
  }

  /**
   * An order the wallet covered in full: paid in one transaction with no gateway round trip. The
   * storefront follows the returned URL like a gateway's, straight to the success page.
   */
  private async completeWalletOrder(
    order: Order,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    const paidAt = new Date();
    const confirmed = await this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOne(Order, {
        where: { id: order.id },
        lock: { mode: "pessimistic_write" },
      });
      if (!locked || locked.status !== OrderStatus.AWAITING_PAYMENT) return false;
      await this.ordersService.confirmPaidOrder(manager, locked, paidAt);
      return true;
    });
    if (confirmed) {
      this.afterPaid(order.userId, order.id, Number(order.finalAmount), paidAt);
    }
    const frontendUrl = this.config.get<string>("app.frontendUrl");
    return {
      gatewayUrl: `${frontendUrl}/payment/callback?status=${PaymentReturnStatus.SUCCESS}&orderId=${order.id}`,
      authority: "",
      orderId: order.id,
    };
  }

  /**
   * Best-effort side effects of a paid order (RFM update, domain event, paid-status SMS). They
   * must not delay the customer's redirect, so they are fire-and-forget and never awaited.
   */
  private afterPaid(userId: string, orderId: string, amount: number, paidAt: Date): void {
    void this.crmService
      .recordPurchase(userId, amount, paidAt)
      .catch((e) => this.logger.warn(`recordPurchase failed: ${e}`));
    void this.ordersService.publishPaid(orderId);
    // The paid order goes through the same status-change SMS path as every other status;
    // sendOrderStatus needs the order with its user loaded, so reload it here.
    void this.dataSource
      .getRepository(Order)
      .findOne({ where: { id: orderId }, relations: { user: true } })
      .then((fresh) => fresh && this.smsNotifications.sendOrderStatus(fresh))
      .catch((e) => this.logger.warn(`paid status SMS failed: ${e}`));
  }

  /** Rejects a gateway that is switched off, before anything is created for it. */
  private async assertGatewayAvailable(gateway?: OnlinePaymentGateway): Promise<void> {
    if (!isInstallmentGateway(gateway)) return;
    const client = this.installment(gateway);
    if (!(await client.isAvailable())) {
      throw new BadRequestException(installmentOffMessage(client));
    }
  }

  // ---------------------------------------------------- Instalment gateways

  private installment(gateway: InstallmentGateway): InstallmentGatewayClient {
    return this.installmentClients[gateway];
  }

  /** Whether instalment gateway `gateway` is switched on and fully configured. */
  installmentAvailable(gateway: InstallmentGateway): Promise<boolean> {
    return this.installment(gateway).isAvailable();
  }

  /** What checkout needs to decide whether to offer an instalment gateway for this amount (Toman). */
  async installmentEligibility(
    gateway: InstallmentGateway,
    amount: number,
  ): Promise<InstallmentEligibility> {
    const client = this.installment(gateway);
    if (!(await client.isAvailable())) {
      return { eligible: false, title: "", description: "" };
    }
    return client.eligible(amount);
  }

  /**
   * Opens an instalment order for `order` (`POST /payment/v1/token`). Our payment id is the
   * `transactionId` the gateway echoes back to the return URL; its paymentToken is kept in
   * `authority` for every later call.
   */
  private async startInstallmentPayment(
    client: InstallmentGatewayClient,
    payer: User,
    order: Order,
    source: PaymentSource,
  ): Promise<{ gatewayUrl: string; authority: string; orderId: string }> {
    const amount = Number(order.finalAmount);
    if (!(await client.isAvailable())) {
      throw new BadRequestException(installmentOffMessage(client));
    }
    if (!client.inAmountRange(amount)) {
      throw new BadRequestException(
        `مبلغ این سفارش در بازه‌ی مجاز پرداخت اقساطی ${client.label} نیست`,
      );
    }

    const full = await this.dataSource.getRepository(Order).findOne({
      where: { id: order.id },
      relations: { items: true },
    });
    if (!full) throw new NotFoundException("سفارش یافت نشد");
    const sa = full.shippingAddress;
    const plaque = sa?.plaque?.trim();
    const address = [sa?.address?.trim(), plaque ? `پلاک ${plaque}` : ""]
      .filter(Boolean)
      .join("، ");
    // Torob Pay requires every one of these; the order snapshot is the source of truth.
    if (
      client.requiresAddress &&
      (!sa || !address || !sa.postalCode || !sa.city || !sa.province)
    ) {
      throw new BadRequestException(
        `برای پرداخت با ${client.label}، آدرس کامل، استان، شهر و کد پستی سفارش لازم است`,
      );
    }
    if (!payer.phone) {
      throw new BadRequestException(`برای پرداخت با ${client.label} شماره موبایل لازم است`);
    }

    const items = full.items ?? [];
    const categories = await this.primaryCategoryNames(
      items.map((item) => item.productId).filter((id): id is string => !!id),
    );

    const payment = await this.paymentRepo.save(
      this.paymentRepo.create({
        orderId: order.id,
        userId: payer.id,
        amount,
        gateway: client.gateway,
        source,
        status: PaymentStatus.PENDING,
      }),
    );

    const appUrl = this.config.get<string>("app.url");
    try {
      const { paymentToken, paymentPageUrl } = await client.createPayment({
        amount,
        discountAmount: Number(full.discountAmount) || 0,
        transactionId: payment.id,
        returnUrl: `${appUrl}/api/v1/payments/${client.gateway}/callback`,
        mobile: payer.phone,
        customerFullName:
          `${sa?.firstName ?? ""} ${sa?.lastName ?? ""}`.trim() ||
          `${payer.firstName ?? ""} ${payer.lastName ?? ""}`.trim(),
        province: sa?.province,
        city: sa?.city,
        address,
        postalCode: sa?.postalCode,
        cart: {
          id: order.id,
          totalAmount: amount,
          items: items.map((item) => ({
            id: item.productId ?? item.id,
            name: item.productName,
            count: item.quantity,
            amount: Number(item.unitPrice),
            category: (item.productId && categories.get(item.productId)) || "other",
          })),
        },
      });

      payment.authority = paymentToken;
      await this.paymentRepo.save(payment);
      return { gatewayUrl: paymentPageUrl, authority: paymentToken, orderId: order.id };
    } catch (err) {
      payment.status = PaymentStatus.FAILED;
      await this.paymentRepo.save(payment);
      this.logger.error(`${client.gateway} token for order ${order.id} failed: ${describe(err)}`);
      throw new BadRequestException(
        (err instanceof InstallmentGatewayError && err.userMessage) ||
          `اتصال به درگاه ${client.label} برقرار نشد`,
      );
    }
  }

  /** Primary category name of each product, for the cart the gateway is shown. */
  private async primaryCategoryNames(productIds: string[]): Promise<Map<string, string>> {
    if (!productIds.length) return new Map();
    const products = await this.dataSource.getRepository(Product).find({
      where: { id: In(productIds) },
      relations: { category: true },
    });
    const names = new Map<string, string>();
    for (const product of products) {
      if (product.category?.name) names.set(product.id, product.category.name);
    }
    return names;
  }

  /**
   * The customer's return from an instalment gateway (transactionId, state, amount). Returns the
   * storefront page to redirect to.
   */
  async installmentCallback(
    gateway: InstallmentGateway,
    transactionId: string,
    state: string,
  ): Promise<string> {
    const frontendUrl = this.config.get<string>("app.frontendUrl");
    const payment = UUID_RE.test(transactionId)
      ? await this.paymentRepo.findOne({
          where: { id: transactionId, gateway },
          relations: { order: true },
        })
      : null;
    if (!payment) return `${frontendUrl}/payment/callback?status=${PaymentReturnStatus.FAILED}`;
    const urls = this.resultUrls(payment);

    if (payment.status === PaymentStatus.PAID) return urls.success(payment.refId);

    if (state !== InstallmentCallbackState.OK) {
      if (payment.status === PaymentStatus.PENDING) {
        payment.status = PaymentStatus.FAILED;
        await this.paymentRepo.save(payment);
      }
      return urls.failed();
    }

    const outcome = await this.finalizeInstallment(payment);
    if (outcome === InstallmentOutcome.PAID) {
      const fresh = await this.paymentRepo.findOne({ where: { id: payment.id } });
      return urls.success(fresh?.refId);
    }
    if (outcome === InstallmentOutcome.REFUNDED) return urls.failed(true);
    if (outcome === InstallmentOutcome.PENDING) return urls.pending();
    return urls.failed();
  }

  /**
   * Brings an instalment attempt to its end state. Called by the return URL and by the reconcile
   * job; concurrent calls for the same payment share one run.
   *
   * verify → our transaction → settle. The gateway fails (and refunds) a paid order that is not
   * verified within minutes, so anything short of a definite answer is left `pending` for the job
   * to retry. Money that came in for an order we cannot confirm is sent back at once: `revert`
   * before verify, `cancel` after it.
   */
  async finalizeInstallment(payment: Payment): Promise<InstallmentOutcome> {
    const running = this.installmentInFlight.get(payment.id);
    if (running) return running;
    const run = this.doFinalizeInstallment(payment.id).finally(() =>
      this.installmentInFlight.delete(payment.id),
    );
    this.installmentInFlight.set(payment.id, run);
    return run;
  }

  private readonly installmentInFlight = new Map<string, Promise<InstallmentOutcome>>();

  private async doFinalizeInstallment(paymentId: string): Promise<InstallmentOutcome> {
    const payment = await this.paymentRepo.findOne({ where: { id: paymentId } });
    if (!payment?.authority || !isInstallmentGateway(payment.gateway)) {
      return InstallmentOutcome.FAILED;
    }
    if (payment.status === PaymentStatus.PAID) return InstallmentOutcome.PAID;
    if (payment.status === PaymentStatus.FAILED) return InstallmentOutcome.FAILED;
    const client = this.installment(payment.gateway);
    const token = payment.authority;

    // An order that can no longer take this money (cancelled, or paid by another attempt) is not
    // verified at all: revert hands the money straight back.
    const order = await this.dataSource.getRepository(Order).findOne({
      where: { id: payment.orderId },
    });
    if (!order || order.status !== OrderStatus.AWAITING_PAYMENT) {
      return this.giveBackInstallment(
        client,
        payment,
        InstallmentRefundCall.REVERT,
        "order no longer awaiting payment",
      );
    }

    try {
      await client.verify(token);
    } catch (err) {
      if (!client.isStateRefusal(err)) {
        this.logger.warn(`${client.gateway} verify of payment ${payment.id} failed: ${describe(err)}`);
        return InstallmentOutcome.PENDING;
      }
      // Not paid yet, failed, or already verified by an earlier run that died before our commit.
      const remote = await client.status(token).catch(() => null);
      if (remote?.status === InstallmentRemoteStatus.REVERT) {
        await this.paymentRepo.update(payment.id, { status: PaymentStatus.FAILED });
        return InstallmentOutcome.FAILED;
      }
      if (
        remote?.status !== InstallmentRemoteStatus.VERIFY &&
        remote?.status !== InstallmentRemoteStatus.SETTLE
      ) {
        return InstallmentOutcome.PENDING;
      }
    }

    let outcome: ConfirmOutcome;
    try {
      outcome = await this.confirmPaid(payment, token);
    } catch (err) {
      this.logger.error(
        `تأیید سفارش ${payment.orderId} پس از پرداخت ${client.label} ${payment.id} شکست خورد — لغو و بازگشت وجه`,
        err instanceof Error ? err.stack : String(err),
      );
      return this.giveBackInstallment(
        client,
        payment,
        InstallmentRefundCall.CANCEL,
        "order confirmation failed",
      );
    }
    if (outcome === ConfirmOutcome.ORDER_NOT_PAYABLE) {
      return this.giveBackInstallment(
        client,
        payment,
        InstallmentRefundCall.CANCEL,
        "order no longer awaiting payment",
      );
    }

    // Torob Pay settles by itself; for SnappPay the reconcile job retries until it goes through.
    await this.settleInstallment(payment);
    return InstallmentOutcome.PAID;
  }

  /**
   * `settle` for a PAID instalment payment, recording `gatewaySettledAt` once the gateway confirms
   * it. Never throws; returns whether the payment is settled now.
   */
  async settleInstallment(payment: Payment): Promise<boolean> {
    if (!payment.authority || !isInstallmentGateway(payment.gateway)) return false;
    const client = this.installment(payment.gateway);
    try {
      await client.settle(payment.authority);
    } catch (err) {
      // An earlier settle may have landed without our write (or the gateway settled by itself).
      const remote = client.isStateRefusal(err)
        ? await client.status(payment.authority).catch(() => null)
        : null;
      if (remote?.status !== InstallmentRemoteStatus.SETTLE) {
        const log = client.settleRequired ? "error" : "warn";
        this.logger[log](
          `${client.gateway} settle of payment ${payment.id} (order ${payment.orderId}) failed` +
            `${remote?.status ? ` — remote status ${remote.status}` : ""}: ${describe(err)}`,
        );
        return false;
      }
    }
    await this.paymentRepo.update(payment.id, { gatewaySettledAt: new Date() });
    return true;
  }

  /**
   * Hands an instalment payment back to the customer and marks it FAILED. `revert` only works
   * before verify; when the gateway refuses it, `cancel` (valid in every paid state) is tried.
   */
  private async giveBackInstallment(
    client: InstallmentGatewayClient,
    payment: Payment,
    first: InstallmentRefundCall,
    why: string,
  ): Promise<InstallmentOutcome> {
    const token = payment.authority!;
    try {
      if (first === InstallmentRefundCall.REVERT) {
        await client.revert(token).catch(async (err) => {
          // A refusal (wrong state, too late) still leaves cancel; a network error does not.
          if (!(err instanceof InstallmentGatewayError) || !err.code) throw err;
          await client.cancel(token);
        });
      } else {
        await client.cancel(token);
      }
    } catch (err) {
      if (client.isStateRefusal(err)) {
        const remote = await client.status(token).catch(() => null);
        // Not paid (yet): nothing to give back; the job looks again until the window closes.
        if (remote?.status === InstallmentRemoteStatus.PENDING) return InstallmentOutcome.PENDING;
        if (remote?.status === InstallmentRemoteStatus.REVERT) {
          await this.paymentRepo.update(payment.id, { status: PaymentStatus.FAILED });
          return InstallmentOutcome.FAILED;
        }
      }
      this.logger.error(
        `بازگشت وجه ${client.label} برای پرداخت ${payment.id} (سفارش ${payment.orderId}) انجام نشد — رسیدگی دستی لازم است: ${describe(err)}`,
      );
      return InstallmentOutcome.PENDING;
    }
    this.logger.warn(
      `${client.gateway} payment ${payment.id} of order ${payment.orderId} given back (${first}): ${why}`,
    );
    await this.paymentRepo.update(payment.id, { status: PaymentStatus.FAILED });
    return InstallmentOutcome.REFUNDED;
  }

  /**
   * Cancels the instalment side of a paid order the admin is cancelling or refunding. Throws so
   * the status change is refused when the gateway does not confirm — an order must never read
   * "cancelled" while the customer's instalments keep running.
   */
  async cancelInstallmentForOrder(orderId: string): Promise<void> {
    const payment = await this.paymentRepo.findOne({
      where: {
        orderId,
        gateway: In([...INSTALLMENT_GATEWAYS]),
        status: PaymentStatus.PAID,
      },
    });
    if (!payment?.authority || !isInstallmentGateway(payment.gateway)) return;
    const client = this.installment(payment.gateway);
    try {
      await client.cancel(payment.authority);
      this.logger.warn(`${client.gateway} order of payment ${payment.id} cancelled (order ${orderId})`);
    } catch (err) {
      if (client.isStateRefusal(err)) {
        // Already cancelled earlier (e.g. cancelled, then marked refunded).
        const remote = await client.status(payment.authority).catch(() => null);
        if (remote?.status === InstallmentRemoteStatus.REVERT) return;
      }
      this.logger.error(`${client.gateway} cancel for order ${orderId} failed: ${describe(err)}`);
      throw new BadRequestException(
        `لغو در ${client.label} انجام نشد و وضعیت سفارش تغییر نکرد: ${
          (err instanceof InstallmentGatewayError && (err.userMessage || err.code)) ||
          "خطای ارتباط"
        }`,
      );
    }
  }
}

/** Result of `confirmPaid`. */
enum ConfirmOutcome {
  /** This call made the payment PAID. */
  CONFIRMED = "confirmed",
  /** A parallel/duplicate call already did. */
  ALREADY_PAID = "already_paid",
  /** The order no longer awaits payment; the money just taken has to go back. */
  ORDER_NOT_PAYABLE = "order_not_payable",
}

/** How money is handed back: revert only works before verify, cancel in every paid state. */
enum InstallmentRefundCall {
  REVERT = "revert",
  CANCEL = "cancel",
}

/** End state of one instalment finalize run. */
export enum InstallmentOutcome {
  PAID = "paid",
  /** Taken and handed back (revert/cancel) because the order could not take it. */
  REFUNDED = "refunded",
  FAILED = "failed",
  /** No definite answer yet; the reconcile job tries again. */
  PENDING = "pending",
}

/** `status` query parameter of the storefront's payment result pages. */
export enum PaymentReturnStatus {
  SUCCESS = "success",
  FAILED = "failed",
  /** Paid at the gateway but not confirmed yet. */
  PENDING = "pending",
}

function installmentOffMessage(client: InstallmentGatewayClient): string {
  return `پرداخت اقساطی ${client.label} در حال حاضر فعال نیست؛ لطفاً روش پرداخت دیگری انتخاب کنید`;
}

function walletWithInstallmentMessage(client: InstallmentGatewayClient): string {
  return `پرداخت با کیف پول با ${client.label} ترکیب نمی‌شود؛ کیف پول را خاموش کنید یا درگاه دیگری انتخاب کنید`;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
