import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, DataSource, EntityManager, In } from "typeorm";
import { Order, OrderSource, OrderStatus } from "./entities/order.entity";
import { OrderItem } from "./entities/order-item.entity";
import { Cart } from "../cart/entities/cart.entity";
import { CartItem } from "../cart/entities/cart-item.entity";
import { CartService } from "../cart/cart.service";
import { Product } from "../products/entities/product.entity";
import { Discount } from "../products/entities/discount.entity";
import { computeEffectivePrice } from "../products/product-pricing.util";
import { computeOrderProfit } from "./order-profit.util";
import { ProductImage } from "../products/entities/product-image.entity";
import { Coupon } from "../coupons/entities/coupon.entity";
import { CouponUsage } from "../coupons/entities/coupon-usage.entity";
import { UserLoyalty } from "../loyalty/entities/user-loyalty.entity";
import {
  PointTransaction,
  PointTransactionType,
} from "../loyalty/entities/point-transaction.entity";
import { CreateOrderDto } from "./dto/order.dto";
import {
  CreateManualOrderDto,
  ManualOrderCustomerDto,
  ManualOrderPaymentMode,
} from "./dto/manual-order.dto";
import {
  Payment,
  PaymentMethod,
  PaymentSource,
  PaymentStatus,
} from "../payment/entities/payment.entity";
import { newPaymentLinkToken } from "./payment-link-token";
import { paymentDeadline } from "./order-payment-window";
import { User } from "../users/entities/user.entity";
import { paginated } from "../../common/dto/paginated-result";
import { PetsService } from "../pets/pets.service";
import { SmsNotificationsService } from "../sms/sms-notifications.service";
import { CancellationReasonsService } from "../cancellation-reasons/cancellation-reasons.service";
import { AddressesService } from "../addresses/addresses.service";
import { ShippingMethodsService } from "../shipping-methods/shipping-methods.service";
import { UsersService } from "../users/users.service";
import { CrmService } from "../crm/crm.service";
import { ConfigService } from "@nestjs/config";
import { toJalaliYmd } from "../../common/utils/jalali";

/**
 * The cart held nothing to order. Its own type so callers can react to exactly this case —
 * PaymentService treats it as "the previous attempt already consumed the cart" and looks for
 * the order it created rather than failing outright.
 */
export class EmptyCartException extends BadRequestException {
  constructor() {
    super("سبد خرید خالی است");
  }
}

/** One line handed to `buildAndReserveLines` — from a cart, or typed in by an admin. */
interface OrderLineInput {
  productId: string;
  quantity: number;
  /** Overrides the catalogue price when set (admin-placed orders only). */
  unitPrice?: number;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    private readonly cartService: CartService,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(Coupon)
    private readonly couponRepository: Repository<Coupon>,
    @InjectRepository(CouponUsage)
    private readonly couponUsageRepository: Repository<CouponUsage>,
    @InjectRepository(UserLoyalty)
    private readonly userLoyaltyRepository: Repository<UserLoyalty>,
    @InjectRepository(PointTransaction)
    private readonly pointTransactionRepository: Repository<PointTransaction>,
    private readonly dataSource: DataSource,
    private readonly petsService: PetsService,
    private readonly smsNotifications: SmsNotificationsService,
    private readonly reasonsService: CancellationReasonsService,
    private readonly addressesService: AddressesService,
    private readonly shippingMethodsService: ShippingMethodsService,
    private readonly usersService: UsersService,
    private readonly crmService: CrmService,
    private readonly config: ConfigService,
  ) {}

  async createFromCart(user: User, dto: CreateOrderDto): Promise<Order> {
    // Only the ids/quantities and coupon state are needed here — a single lightweight query
    // instead of pulling every product, image, and discount that is never read.
    const cart = await this.cartService.getCheckoutSnapshot(user.id);

    if (!cart?.items?.length) {
      throw new EmptyCartException();
    }

    // Reject a method that is not offered for the destination city, and take a snapshot of its
    // label so the order still reads correctly after the method is renamed or deleted.
    const shippingMethod = await this.shippingMethodsService.resolveForCheckout(
      dto.shippingMethod,
      dto.shippingAddress?.city ?? "",
    );

    const createdOrder = await this.dataSource.transaction(async (manager) => {
      // Pricing, cost snapshots and the stock reservation are shared with the admin's manual
      // order (createManualOrder) so the two paths can never drift apart.
      const { items: orderItems, totalAmount } =
        await this.buildAndReserveLines(manager, cart.items);
      let discountAmount = 0;

      // Digikala-style coupon: the discount was already stored when applied to the cart; not recomputed here.
      let appliedCouponCode: string | undefined;
      if (cart.couponCode && Number(cart.discountAmount) > 0) {
        const coupon = await manager.findOne(Coupon, {
          where: { code: cart.couponCode, isActive: true },
        });
        if (coupon) {
          const couponDiscount = Number(cart.discountAmount);
          appliedCouponCode = coupon.code;
          discountAmount += couponDiscount;
          // Recording CouponUsage is deferred to confirmPaidOrder (after a successful payment).
        }
      }

      // Apply loyalty points
      let pointsRedeemedAmount = 0;
      if (dto.pointsToRedeem && dto.pointsToRedeem > 0) {
        const loyalty = await manager.findOne(UserLoyalty, {
          where: { userId: user.id },
        });
        if (loyalty && loyalty.availablePoints >= dto.pointsToRedeem) {
          pointsRedeemedAmount = dto.pointsToRedeem / 100; // 100 points = 1 currency unit
          discountAmount += pointsRedeemedAmount;
          // Spending loyalty points is deferred to confirmPaidOrder (after a successful payment).
        }
      }

      const finalAmount = Math.max(0, totalAmount - discountAmount);

      const orderNumber = await this.nextOrderNumber(manager);

      const order = await manager.save(
        manager.create(Order, {
          userId: user.id,
          orderNumber,
          totalAmount,
          discountAmount,
          finalAmount,
          couponCode: appliedCouponCode,
          pointsRedeemed: dto.pointsToRedeem ?? 0,
          shippingAddress: dto.shippingAddress,
          shippingMethod: shippingMethod?.slug,
          shippingMethodLabel: shippingMethod?.label,
          items: orderItems as OrderItem[],
        }),
      );

      // Save the recipient's first/last name on the user profile to pre-fill future orders
      const sa = dto.shippingAddress;
      if (sa) {
        const patch: Partial<User> = {};
        if (
          typeof sa.firstName === "string" &&
          sa.firstName.trim() &&
          sa.firstName.trim() !== user.firstName
        ) {
          patch.firstName = sa.firstName.trim();
        }
        if (
          typeof sa.lastName === "string" &&
          sa.lastName.trim() &&
          sa.lastName.trim() !== user.lastName
        ) {
          patch.lastName = sa.lastName.trim();
        }
        // Skip the write entirely when the profile already matches (the common repeat-order case).
        if (Object.keys(patch).length) {
          await manager.update(User, user.id, patch);
        }
      }

      // The saved entity still carries the cost prices that were just written — `select: false`
      // hides them from reads, not from the object we handed to save. Dropping them keeps the
      // invariant that only the admin paths ever put a cost price on an order.
      for (const item of order.items ?? []) delete item.unitPurchasePrice;

      // Clear the cart right after the order is created (stock is already reserved).
      await manager.delete(CartItem, { cartId: cart.id });
      return order;
    });

    // Save the pet name in the pets table. Fire-and-forget: its result is unused and its failure
    // was already ignored, so awaiting it only delayed the redirect to the payment gateway.
    const petName = dto.shippingAddress?.petName;
    if (typeof petName === "string" && petName.trim()) {
      void this.petsService
        .ensureByName(user.id, petName)
        .catch((e) => this.logger.warn(`ensureByName failed: ${e}`));
    }

    // Keep the address book in step, on the same fire-and-forget terms: the customer is being
    // sent to the gateway and must not wait on it.
    if (dto.saveShippingAddress) {
      void this.saveAddressBookEntry(user.id, dto).catch((e) =>
        this.logger.warn(`saving the shipping address failed: ${e}`),
      );
    } else if (dto.shippingAddressId && dto.shippingAddress?.postalCode) {
      void this.addressesService
        .update(user.id, dto.shippingAddressId, {
          postalCode: dto.shippingAddress.postalCode,
        })
        .catch((e) =>
          this.logger.warn(`updating the address postal code failed: ${e}`),
        );
    }

    return createdOrder;
  }

  /**
   * Human-readable order number: PL-<Jalali date>-<sequence> (e.g. PL-14050416-1001).
   * The sequence is a database object, so numbers stay unique across concurrent orders.
   */
  private async nextOrderNumber(manager: EntityManager): Promise<string> {
    const seqRows = (await manager.query(
      "SELECT nextval('orders_number_seq') AS n",
    )) as Array<{ n: string }>;
    return `PL-${toJalaliYmd()}-${seqRows[0].n}`;
  }

  /**
   * Prices a set of order lines, snapshots their cost, and reserves their stock — the shared
   * core of every order, whoever placed it.
   *
   * The product rows are locked FOR UPDATE (join-free: Postgres cannot lock across a join, so
   * discounts and costs are read separately), stock is validated against the total quantity of
   * each product across all lines, and the reservation is applied in a single batched UPDATE.
   * Reserved stock is returned by `cancelUnpaidOrder` if the order is never paid.
   *
   * `unitPrice` on a line overrides the catalogue price — an admin placing an order by hand may
   * have agreed a different figure. The cost snapshot always comes from the product, so profit
   * reporting stays honest whatever price was charged.
   *
   * Must run inside a transaction; outside one the locks mean nothing.
   */
  private async buildAndReserveLines(
    manager: EntityManager,
    lines: OrderLineInput[],
  ): Promise<{ items: Partial<OrderItem>[]; totalAmount: number }> {
    // Collapsed by product first: two lines of the same product must be validated and reserved
    // as one quantity, or the batched UPDATE below would reserve them only once.
    const quantityByProduct = new Map<string, number>();
    for (const line of lines) {
      quantityByProduct.set(
        line.productId,
        (quantityByProduct.get(line.productId) ?? 0) + line.quantity,
      );
    }
    const productIds = [...quantityByProduct.keys()];

    const products = await manager.find(Product, {
      where: { id: In(productIds) },
      lock: { mode: "pessimistic_write" },
    });
    const productById = new Map(products.map((p) => [p.id, p]));

    // Purchase prices are read separately too: `purchase_price` is a select:false column, so it
    // needs an explicit projection, and the locked query above has to stay join-free.
    const costRows = await manager
      .createQueryBuilder(Product, "p")
      .select("p.id", "id")
      .addSelect("p.purchasePrice", "purchasePrice")
      .where("p.id IN (:...productIds)", { productIds })
      .getRawMany<{ id: string; purchasePrice: string | null }>();
    const costByProduct = new Map(
      costRows.map((row) => [
        row.id,
        row.purchasePrice == null ? null : Number(row.purchasePrice),
      ]),
    );

    const discountRows = await manager.find(Discount, {
      where: { productId: In(productIds) },
    });
    const discountsByProduct = new Map<string, Discount[]>();
    for (const d of discountRows) {
      const arr = discountsByProduct.get(d.productId) ?? [];
      arr.push(d);
      discountsByProduct.set(d.productId, arr);
    }

    // Availability is checked once per product, against the summed quantity.
    for (const [productId, quantity] of quantityByProduct) {
      const product = productById.get(productId);
      if (!product) {
        throw new BadRequestException(
          "یکی از محصولات این سفارش دیگر در دسترس نیست",
        );
      }
      if (!product.isActive) {
        throw new BadRequestException(
          `محصول «${product.name}» دیگر در دسترس نیست`,
        );
      }
      if (product.stock < quantity) {
        throw new BadRequestException(`موجودی «${product.name}» کافی نیست`);
      }
    }

    let totalAmount = 0;
    const items: Partial<OrderItem>[] = [];
    for (const line of lines) {
      const product = productById.get(line.productId)!;
      const basePrice = Number(product.basePrice);
      // Effective price with the product discount (single source of truth), unless the caller
      // set a price of its own.
      const { price: catalogPrice } = computeEffectivePrice(
        basePrice,
        discountsByProduct.get(product.id),
      );
      const unitPrice = line.unitPrice ?? catalogPrice;
      const itemTotal = unitPrice * line.quantity;
      totalAmount += itemTotal;

      items.push({
        productId: product.id,
        productName: product.name,
        quantity: line.quantity,
        unitPrice,
        // The struck-through "was" price: the catalogue price, except when the charged price is
        // higher than it — an order must never advertise a discount it did not give.
        originalUnitPrice: Math.max(basePrice, unitPrice),
        // Cost at the moment of the order. Stays null when the product has no recorded cost, so
        // the line is later reported as "unknown profit" instead of all-profit.
        unitPurchasePrice: costByProduct.get(product.id) ?? null,
        totalPrice: itemTotal,
      });
    }

    // Reserve every line at once. One round trip instead of one per line — inside a transaction
    // those run serially on a single connection, so the cost added up.
    const stockParams: Record<string, string | number | string[]> = {
      productIds,
    };
    const stockCases = productIds
      .map((id, i) => {
        stockParams[`sid${i}`] = id;
        stockParams[`sqty${i}`] = quantityByProduct.get(id)!;
        // The quantity must be cast explicitly: an untyped parameter inside CASE ... THEN
        // resolves to text, and Postgres has no `integer - text` operator.
        return `WHEN :sid${i} THEN CAST(:sqty${i} AS integer)`;
      })
      .join(" ");
    await manager
      .createQueryBuilder()
      .update(Product)
      .set({ stock: () => `stock - (CASE id ${stockCases} END)` })
      .where("id IN (:...productIds)")
      .setParameters(stockParams)
      .execute();

    return { items, totalAmount };
  }

  /**
   * An order an admin places for a customer — the phone or Instagram order that never went
   * through a cart.
   *
   * It is a normal order in every way that matters: same order number sequence, same stock
   * reservation, same payment window, and it belongs to the customer's own account, so they see
   * it in their order history the moment they sign in. What differs is where the lines come from
   * (the admin, not a cart), that prices may be hand-set, and that the discount is a single
   * figure rather than a coupon or redeemed points.
   *
   * With `payment.mode = offline` the money is already in hand, so the order is confirmed inside
   * the same transaction and an offline Payment row records how it arrived. Otherwise it is left
   * awaiting payment with a link token for the customer to pay online.
   */
  async createManualOrder(
    admin: User,
    dto: CreateManualOrderDto,
  ): Promise<Order> {
    const customer = await this.resolveManualCustomer(dto.customer);

    // Reject a method that is not offered for the destination city, and snapshot its label —
    // exactly as the storefront checkout does.
    const shippingMethod = await this.shippingMethodsService.resolveForCheckout(
      dto.shippingMethod,
      dto.shippingAddress.city,
    );

    const offline = dto.payment.mode === ManualOrderPaymentMode.OFFLINE;
    if (offline && !dto.payment.method) {
      throw new BadRequestException("روش پرداخت را انتخاب کنید");
    }
    // Checked before anything is written: an order whose link cannot be built would reserve
    // stock for a customer who has no way to pay.
    if (!offline) this.assertStorefrontConfigured();

    const createdOrder = await this.dataSource.transaction(async (manager) => {
      const { items, totalAmount } = await this.buildAndReserveLines(
        manager,
        dto.items,
      );

      // A discount larger than the order itself would mean a negative amount to pay.
      const discountAmount = Math.min(
        Math.max(dto.discountAmount ?? 0, 0),
        totalAmount,
      );
      const finalAmount = totalAmount - discountAmount;

      const orderNumber = await this.nextOrderNumber(manager);
      const now = new Date();
      // An offline order is already paid and needs no link.
      const token = offline
        ? null
        : await this.allocatePaymentLinkToken(manager);

      const order = await manager.save(
        manager.create(Order, {
          userId: customer.id,
          orderNumber,
          totalAmount,
          discountAmount,
          finalAmount,
          pointsRedeemed: 0,
          source: OrderSource.ADMIN,
          createdById: admin.id,
          adminNote: dto.adminNote?.trim() || undefined,
          shippingAddress: dto.shippingAddress,
          shippingMethod: shippingMethod?.slug,
          shippingMethodLabel: shippingMethod?.label,
          items: items as OrderItem[],
          // The link is minted with the order so the admin can send it straight away.
          ...(token
            ? {
                paymentLinkToken: token,
                paymentLinkExpiresAt: paymentDeadline(now),
              }
            : {}),
        }),
      );

      if (offline) {
        await this.recordOfflinePayment(manager, order, {
          method: dto.payment.method!,
          note: dto.payment.note,
          adminId: admin.id,
        });
      }

      return order;
    });

    if (offline) this.recordPurchaseInBackground(createdOrder);

    // Same fire-and-forget bookkeeping as a storefront order: the pet the food is for.
    const petName = dto.shippingAddress.petName;
    if (typeof petName === "string" && petName.trim()) {
      void this.petsService
        .ensureByName(customer.id, petName)
        .catch((e) => this.logger.warn(`ensureByName failed: ${e}`));
    }

    return this.findByIdAdmin(createdOrder.id);
  }

  /**
   * The customer an admin-placed order belongs to: an existing account picked by id, or the
   * account behind a phone number — created on the spot when the shop has never seen it.
   */
  private async resolveManualCustomer(
    dto: ManualOrderCustomerDto,
  ): Promise<User> {
    if (dto.userId) {
      return this.usersService.findById(dto.userId);
    }
    if (!dto.phone) {
      throw new BadRequestException(
        "مشتری را انتخاب کنید یا شماره موبایل او را وارد کنید",
      );
    }
    return this.usersService.findOrCreateByPhone(dto.phone, {
      firstName: dto.firstName,
      lastName: dto.lastName,
    });
  }

  /**
   * Issues (or rotates) the payment link of an unpaid order and returns the URL to share.
   *
   * The expiry always follows the order's own payment window, never the moment the link was
   * made: past that deadline the expiry job cancels the order and gives the stock back, and a
   * link that outlived its order would send the customer to pay for goods already released.
   * Re-issuing replaces the token, so an old link — wherever it was forwarded — stops working.
   */
  async issuePaymentLink(
    orderId: string,
  ): Promise<{ token: string; url: string; expiresAt: Date }> {
    this.assertStorefrontConfigured();
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
    });
    if (!order) throw new NotFoundException("سفارش یافت نشد");
    if (order.status !== OrderStatus.AWAITING_PAYMENT) {
      throw new BadRequestException("این سفارش قابل پرداخت نیست");
    }
    const expiresAt = paymentDeadline(order.createdAt);
    if (expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException(
        "مهلت پرداخت این سفارش گذشته است؛ سفارش تازه‌ای ثبت کنید",
      );
    }

    const token = await this.allocatePaymentLinkToken();
    await this.orderRepository.update(order.id, {
      paymentLinkToken: token,
      paymentLinkExpiresAt: expiresAt,
    });
    return { token, url: this.paymentLinkUrl(token), expiresAt };
  }

  /**
   * Texts the customer the payment link of their order, minting one if the order has none yet.
   *
   * Reports what actually happened instead of failing silently the way status messages do: an
   * admin who pressed "send" is waiting to hear whether the customer got anything, and a missing
   * Kavenegar template is a setup problem they have to be told about.
   */
  async sendPaymentLinkSms(
    orderId: string,
  ): Promise<{ sent: boolean; url: string; phone: string }> {
    this.assertStorefrontConfigured();
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
      relations: { user: true },
    });
    if (!order) throw new NotFoundException("سفارش یافت نشد");
    if (order.status !== OrderStatus.AWAITING_PAYMENT) {
      throw new BadRequestException("این سفارش قابل پرداخت نیست");
    }
    if (!order.user?.phone) {
      throw new BadRequestException("شماره موبایل مشتری ثبت نشده است");
    }

    let token = order.paymentLinkToken;
    if (!token || (order.paymentLinkExpiresAt ?? new Date(0)) <= new Date()) {
      token = (await this.issuePaymentLink(order.id)).token;
    }

    const sent = await this.smsNotifications.sendPaymentLink(order, token);
    if (!sent) {
      throw new BadRequestException(
        "قالب پیامکِ لینک پرداخت فعال نیست؛ از بخش پیامک‌ها آن را بسازید و فعال کنید",
      );
    }
    return { sent, url: this.paymentLinkUrl(token), phone: order.user.phone };
  }

  /**
   * A payment link token that no other order holds.
   *
   * The token is 69 bits of CSPRNG output, so a clash is not something that happens in practice
   * — but `payment_link_token` is UNIQUE, and a clash there would surface as a failed order
   * rather than a wrong one. Re-drawing costs one indexed lookup and removes the failure mode
   * entirely. Giving up after a handful of attempts is deliberate: at that point the cause is a
   * broken random source, not luck, and looping forever would hide it.
   */
  private async allocatePaymentLinkToken(
    manager?: EntityManager,
  ): Promise<string> {
    const repo = manager ? manager.getRepository(Order) : this.orderRepository;
    for (let attempt = 1; attempt <= 5; attempt++) {
      const token = newPaymentLinkToken();
      if (!(await repo.existsBy({ paymentLinkToken: token }))) return token;
      this.logger.warn(`payment link token collision (attempt ${attempt})`);
    }
    throw new InternalServerErrorException("ساخت لینک پرداخت ممکن نشد");
  }

  /**
   * Storefront origin the customer-facing links are built on (`FRONTEND_URL`).
   *
   * It is the shop, never the dashboard: this is what a customer opens, and the same value the
   * gateway sends them back to after paying.
   */
  private storefrontBaseUrl(): string {
    return (this.config.get<string>("app.frontendUrl") ?? "")
      .trim()
      .replace(/\/$/, "");
  }

  /** Public URL of a payment link token, or "" when no storefront address is configured. */
  paymentLinkUrl(token: string): string {
    const base = this.storefrontBaseUrl();
    return base ? `${base}/p/${token}` : "";
  }

  /**
   * Refuses to hand out a link the customer could not open. Without `FRONTEND_URL` the URL would
   * be a bare path, which is worse than an error: the admin would send it to a customer before
   * noticing it goes nowhere.
   */
  private assertStorefrontConfigured(): void {
    if (!this.storefrontBaseUrl()) {
      throw new BadRequestException(
        "آدرس فروشگاه (FRONTEND_URL) در تنظیمات سرور ثبت نشده است؛ لینک پرداخت ساخته نمی‌شود",
      );
    }
  }

  /**
   * Records a payment that happened outside the gateway (cash on collection, card transfer, POS)
   * and confirms the order.
   *
   * This is the one path that sets an order to PAID without Zarinpal, which is why it is an
   * endpoint of its own rather than a status the dashboard can pick: `updateStatus` still
   * refuses PAID, so no ordinary status edit can fake a payment. The admin who recorded it is
   * stored on the payment row.
   */
  async markPaidOffline(
    orderId: string,
    input: { method: PaymentMethod; note?: string },
    adminId: string,
  ): Promise<Order> {
    await this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(Order, {
        where: { id: orderId },
        lock: { mode: "pessimistic_write" },
      });
      if (!order) throw new NotFoundException("سفارش یافت نشد");
      if (order.status !== OrderStatus.AWAITING_PAYMENT) {
        throw new BadRequestException(
          "فقط سفارش در انتظار پرداخت را می‌توان پرداخت‌شده ثبت کرد",
        );
      }
      await this.recordOfflinePayment(manager, order, { ...input, adminId });
      // The link must stop working the moment the order is settled.
      await manager.update(Order, order.id, {
        paymentLinkToken: null,
        paymentLinkExpiresAt: null,
      });
    });

    const paid = await this.findByIdAdmin(orderId);
    this.recordPurchaseInBackground(paid);
    // The same status SMS every other status change sends; its failure must not undo the payment.
    try {
      await this.smsNotifications.sendOrderStatus(paid);
    } catch {
      /* noop */
    }
    return paid;
  }

  /**
   * Feeds a paid order into the customer's RFM figures — the same bookkeeping the gateway does
   * after a successful payment, which an offline payment must not skip or the customer would
   * look like they never bought anything. Fire-and-forget: the payment is already recorded and
   * must not be undone by a reporting failure.
   */
  private recordPurchaseInBackground(order: Order): void {
    void this.crmService
      .recordPurchase(order.userId, Number(order.finalAmount), new Date())
      .catch((e) => this.logger.warn(`recordPurchase failed: ${e}`));
  }

  /**
   * Writes the offline Payment row and confirms the order, inside the caller's transaction.
   * Kept here rather than in PaymentService because PaymentModule already depends on this one;
   * the gateway flow stays entirely PaymentService's.
   */
  private async recordOfflinePayment(
    manager: EntityManager,
    order: Order,
    input: { method: PaymentMethod; note?: string; adminId: string },
  ): Promise<void> {
    const paidAt = new Date();
    await manager.save(
      manager.create(Payment, {
        orderId: order.id,
        userId: order.userId,
        amount: Number(order.finalAmount),
        gateway: "offline",
        source: PaymentSource.OFFLINE,
        method: input.method,
        note: input.note?.trim() || undefined,
        createdById: input.adminId,
        status: PaymentStatus.PAID,
      }),
    );
    await this.confirmPaidOrder(manager, order, paidAt);
  }

  /** Copies the order's shipping address into the user's address book. */
  private async saveAddressBookEntry(
    userId: string,
    dto: CreateOrderDto,
  ): Promise<void> {
    const sa = dto.shippingAddress;
    if (!sa) return;
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const city = str(sa.city);
    const address = str(sa.address);
    if (!city || !address) return;
    await this.addressesService.create(userId, {
      label: dto.addressLabel?.trim() || city,
      province: str(sa.province),
      city,
      address,
      plaque: str(sa.plaque),
      postalCode: str(sa.postalCode) || undefined,
    });
  }

  /**
   * Resource consumption after a successful payment — recording coupon usage, spending points,
   * clearing the cart, and setting the order to PAID. Must run inside the caller's transaction
   * (payment verify) so it forms a single atomic unit with the payment becoming PAID.
   *
   * Stock is NOT touched here: it was already reserved (decremented) at order creation
   * (createFromCart). On unpaid cancellation it is returned via cancelUnpaidOrder.
   */
  async confirmPaidOrder(
    manager: EntityManager,
    order: Order,
    paidAt: Date = new Date(),
  ): Promise<void> {
    // 1) Record coupon usage (coupon discount = total discount minus the spent-points equivalent)
    if (order.couponCode) {
      const coupon = await manager.findOne(Coupon, {
        where: { code: order.couponCode, isActive: true },
      });
      if (coupon) {
        const couponDiscount =
          Number(order.discountAmount) - (order.pointsRedeemed ?? 0) / 100;
        await manager.save(
          manager.create(CouponUsage, {
            couponId: coupon.id,
            userId: order.userId,
            orderId: order.id,
            discountApplied: couponDiscount,
          }),
        );
      }
    }

    // 2) Spend loyalty points
    if (order.pointsRedeemed && order.pointsRedeemed > 0) {
      const loyalty = await manager.findOne(UserLoyalty, {
        where: { userId: order.userId },
      });
      if (loyalty && loyalty.availablePoints >= order.pointsRedeemed) {
        await manager.update(UserLoyalty, loyalty.id, {
          availablePoints: loyalty.availablePoints - order.pointsRedeemed,
          totalPoints: loyalty.totalPoints - order.pointsRedeemed,
        });
        await manager.save(
          manager.create(PointTransaction, {
            userId: order.userId,
            points: -order.pointsRedeemed,
            type: PointTransactionType.REDEEM,
            reason: "Points redeemed on order",
          }),
        );
      }
    }

    // 3) Finalize the order (cart was already cleared at order creation)
    await manager.update(Order, order.id, {
      status: OrderStatus.PAID,
      paidAt,
    });
  }

  /**
   * Cancels an unpaid order and returns its reserved stock to inventory. Used by the
   * auto-cancel job (payment not completed within the TTL) and by admin cancellation of an
   * unpaid order. Transactional and idempotent: it only acts while the order is still
   * AWAITING_PAYMENT, so a duplicate run is a no-op. When no reasonId is given (the expiry
   * job), the cancellation is attributed to the built-in "non-payment" reason.
   */
  async cancelUnpaidOrder(orderId: string, reasonId?: string): Promise<void> {
    const cancellationReasonId =
      reasonId ?? (await this.reasonsService.getNonPaymentReasonId());

    await this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(Order, {
        where: { id: orderId },
        lock: { mode: "pessimistic_write" },
      });
      if (!order || order.status !== OrderStatus.AWAITING_PAYMENT) return;

      const items = await manager.find(OrderItem, {
        where: { orderId: order.id },
      });
      // Return the reserved stock (mirror of the reservation in createFromCart).
      for (const item of items) {
        if (!item.productId) continue;
        await manager.increment(
          Product,
          { id: item.productId },
          "stock",
          item.quantity,
        );
      }

      await manager.update(Order, order.id, {
        status: OrderStatus.CANCELLED,
        cancellationReasonId,
        cancelledAt: new Date(),
      });
    });
  }

  async findUserOrders(userId: string, page = 1, limit = 20) {
    const [orders, total] = await this.orderRepository.findAndCount({
      where: { userId },
      relations: { items: true },
      order: { createdAt: "DESC" },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(orders, total, page, limit);
  }

  /** List of all orders (admin) */
  async findAllOrders(page = 1, limit = 20) {
    const [orders, total] = await this.orderRepository.findAndCount({
      relations: { items: true, user: true, cancellationReason: true },
      order: { createdAt: "DESC" },
      skip: (page - 1) * limit,
      take: limit,
    });
    await this.attachProfit(orders);
    this.attachPaymentUrl(orders);
    return paginated(orders, total, page, limit);
  }

  /**
   * Order detail for the admin panel: the same order the customer sees, plus the cost
   * price and profit of every line. Kept separate from `findById` on purpose — that one
   * also serves the customer's own order page, which must never see either number.
   */
  async findByIdAdmin(id: string): Promise<Order> {
    const order = await this.findById(id);
    await this.attachProfit([order]);
    this.attachPaymentUrl([order]);
    return order;
  }

  /** Fills in the shareable payment URL of every order that still has a live link. */
  private attachPaymentUrl(orders: Order[]): void {
    for (const order of orders) {
      if (!order.paymentLinkToken) continue;
      const url = this.paymentLinkUrl(order.paymentLinkToken);
      if (url) order.paymentUrl = url;
    }
  }

  async findById(id: string, userId?: string): Promise<Order> {
    const where: { id: string; userId?: string } = { id };
    if (userId) where.userId = userId;

    const order = await this.orderRepository.findOne({
      where,
      relations: { items: true, user: true, cancellationReason: true },
    });
    if (!order) throw new NotFoundException("سفارش یافت نشد");
    await this.attachProductImages(order);
    return order;
  }

  /**
   * Fills in the cost price and profit of every line, and the order totals — admin only.
   *
   * `unit_purchase_price` is a select:false column, so it takes an explicit projection to
   * read; that is exactly what keeps it off the customer's own order responses, which go
   * through the same `findById`. One query covers every order in the page.
   */
  private async attachProfit(orders: Order[]): Promise<void> {
    const withItems = orders.filter((order) => order.items?.length);
    if (!withItems.length) return;

    const itemIds = withItems.flatMap((order) =>
      order.items.map((it) => it.id),
    );
    const rows = await this.dataSource
      .getRepository(OrderItem)
      .createQueryBuilder("oi")
      .select("oi.id", "id")
      .addSelect("oi.unitPurchasePrice", "unitPurchasePrice")
      .where("oi.id IN (:...itemIds)", { itemIds })
      .getRawMany<{ id: string; unitPurchasePrice: string | null }>();

    const costByItem = new Map(
      rows.map((row) => [
        row.id,
        row.unitPurchasePrice == null ? null : Number(row.unitPurchasePrice),
      ]),
    );

    for (const order of withItems) {
      for (const item of order.items) {
        item.unitPurchasePrice = costByItem.get(item.id) ?? null;
      }
      order.profit = computeOrderProfit(order.items, order.discountAmount);
    }
  }

  /**
   * Reads each product's featured image (for items that have a productId) from the
   * product_images table and sets it on item.productImage. Order items are
   * snapshots and do not store the image; this only fills it in for display.
   */
  private async attachProductImages(order: Order): Promise<void> {
    const productIds = [
      ...new Set(
        (order.items ?? [])
          .map((it) => it.productId)
          .filter((id): id is string => !!id),
      ),
    ];
    if (productIds.length === 0) return;

    const images = await this.dataSource.getRepository(ProductImage).find({
      where: { productId: In(productIds) },
      order: { isPrimary: "DESC", order: "ASC" },
    });

    const byProduct = new Map<string, string>();
    for (const img of images) {
      // The first image of each product (featured or lowest order) is kept
      if (!byProduct.has(img.productId)) {
        byProduct.set(
          img.productId,
          img.thumbnailUrl ?? img.mediumUrl ?? img.url,
        );
      }
    }

    for (const item of order.items ?? []) {
      if (item.productId) {
        const url = byProduct.get(item.productId);
        if (url) item.productImage = url;
      }
    }
  }

  async updateStatus(
    id: string,
    status: OrderStatus,
    reasonId?: string,
  ): Promise<Order> {
    const order = await this.findById(id);

    // The payment state is owned by the gateway, not the dashboard: admins may never
    // set an order to PAID or AWAITING_PAYMENT manually.
    if (
      status === OrderStatus.PAID ||
      status === OrderStatus.AWAITING_PAYMENT
    ) {
      throw new BadRequestException(
        "وضعیت پرداخت فقط توسط درگاه پرداخت تعیین می‌شود",
      );
    }
    // A manual cancellation must carry a reason (admins pick one in the dashboard).
    if (status === OrderStatus.CANCELLED && !reasonId) {
      throw new BadRequestException("انتخاب دلیل لغو الزامی است");
    }
    // An unpaid order can't be advanced through the fulfillment flow; it may only be cancelled.
    if (order.status === OrderStatus.AWAITING_PAYMENT) {
      if (status !== OrderStatus.CANCELLED) {
        throw new BadRequestException(
          "این سفارش هنوز پرداخت نشده است؛ فقط قابل لغو است",
        );
      }
      // Cancelling an unpaid order must return its reserved stock to inventory.
      await this.cancelUnpaidOrder(id, reasonId);
      const cancelled = await this.findById(id);
      try {
        await this.smsNotifications.sendOrderStatus(cancelled);
      } catch {
        /* noop */
      }
      return cancelled;
    }

    const patch =
      status === OrderStatus.CANCELLED
        ? { status, cancellationReasonId: reasonId, cancelledAt: new Date() }
        : { status };
    await this.orderRepository.update(id, patch);
    const updated = await this.findById(id);
    // Status-change SMS — its failure must not break the status update
    try {
      await this.smsNotifications.sendOrderStatus(updated);
    } catch {
      /* noop */
    }
    return updated;
  }
}
