import { InventoryService } from "../inventory/inventory.service";
import { holdInventoryMode, inventoryEnabled } from "../inventory/inventory-mode";
import { ConflictException } from "@nestjs/common";
import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import {
  Repository,
  DataSource,
  EntityManager,
  In,
  IsNull,
  Not,
  Brackets,
  MoreThanOrEqual,
  SelectQueryBuilder,
} from "typeorm";
import {
  Order,
  OrderSource,
  OrderStatus,
  ShippingAddressSnapshot,
} from "./entities/order.entity";
import { ShippingMethod } from "../shipping-methods/entities/shipping-method.entity";
import { OrderItem } from "./entities/order-item.entity";
import {
  OrderRevision,
  RevisionLineChange,
  RevisionSettlement,
} from "./entities/order-revision.entity";
import {
  computeEditTotals,
  diffLines,
  NewLinePrice,
  summarizeForCustomer,
} from "./order-edit.util";
import { EditOrderItemsDto, PreviewOrderEditDto } from "./dto/order-edit.dto";
import { WarehouseInventory } from "../inventory/inventory.entities";
import { randomUUID } from "crypto";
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
import { CreateOrderDto, GuestCheckoutDto } from "./dto/order.dto";
import { ListAdminOrdersDto } from "./dto/list-admin-orders.dto";
import {
  CreateManualOrderDto,
  ManualOrderCustomerDto,
  ManualOrderPaymentMode,
} from "./dto/manual-order.dto";
import {
  Payment,
  PaymentGateway,
  PaymentMethod,
  PaymentPurpose,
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
import { CouponsService } from "../coupons/coupons.service";
import { ConfigService } from "@nestjs/config";
import { toJalaliYmd } from "../../common/utils/jalali";
import { AuditLogService } from "../audit-log/audit-log.service";
import {
  ATTRIBUTION_PORT,
  EMPTY_ATTRIBUTION,
  type AttributionPort,
  type OrderAttributionResult,
} from "../../common/contracts/attribution.contract";
import {
  ORDER_CREATED,
  ORDER_ITEMS_CHANGED,
  ORDER_PAID,
  ORDER_STATUS_CHANGED,
} from "../../common/contracts/order-events.contract";
import { EventBus } from "../../common/events/event-bus";
import {
  LOYALTY_PORT,
  type LoyaltyPort,
} from "../../common/contracts/loyalty.contract";
import {
  WALLET_PORT,
  type WalletPort,
} from "../../common/contracts/wallet.contract";
import { ProductsService } from "../products/products.service";

/**
 * The checkout never waits longer than this on attribution: past it the order is placed with no
 * channel rather than delayed on its way to the payment gateway.
 */
const ATTRIBUTION_TIMEOUT_MS = 1500;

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

/**
 * The warehouse a shipping method is checked against: undefined while warehouse inventory is off
 * (origins not in play), otherwise the chosen warehouse or null. The reservation later re-checks
 * that warehouse inside the order transaction, so this pre-check cannot be used to skip it.
 */
function shippingOrigin(warehouseId: string | null | undefined): string | null | undefined {
  return inventoryEnabled() ? (warehouseId ?? null) : undefined;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(OrderRevision)
    private readonly revisionRepository: Repository<OrderRevision>,
    private readonly cartService: CartService,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(Coupon)
    private readonly couponRepository: Repository<Coupon>,
    @InjectRepository(CouponUsage)
    private readonly couponUsageRepository: Repository<CouponUsage>,
    private readonly dataSource: DataSource,
    private readonly petsService: PetsService,
    private readonly smsNotifications: SmsNotificationsService,
    private readonly reasonsService: CancellationReasonsService,
    private readonly addressesService: AddressesService,
    private readonly shippingMethodsService: ShippingMethodsService,
    private readonly usersService: UsersService,
    private readonly crmService: CrmService,
    private readonly config: ConfigService,
    private readonly auditLog: AuditLogService,
    @Inject(ATTRIBUTION_PORT) private readonly attribution: AttributionPort,
    private readonly events: EventBus,
    private readonly couponsService: CouponsService,
    @Inject(LOYALTY_PORT) private readonly loyalty: LoyaltyPort,
    @Inject(WALLET_PORT) private readonly wallet: WalletPort,
    private readonly productsService: ProductsService,
    private readonly inventory:InventoryService,
  ) {}

  /**
   * Stock just changed in the database (reserved by a new order or returned by a cancelled one);
   * drops the cached products so the product pages stop showing the old number. Runs after the
   * transaction commits and is not awaited: a cache miss must never fail or slow the order.
   */
  private refreshProductCaches(productIds: (string | null | undefined)[]): void {
    const ids = productIds.filter((id): id is string => !!id);
    void this.productsService.invalidateProductsById(ids).catch((error) => {
      this.logger.warn(
        `Product cache refresh after a stock change failed: ${(error as Error).message}`,
      );
    });
  }

  async createFromCart(user: User, dto: CreateOrderDto): Promise<Order> {
    // Started first and awaited only before the transaction, so it overlaps the cart and
    // shipping reads instead of adding to them. It never rejects.
    const attributionPromise = this.resolveAttribution(dto.visitorId, user.id);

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
      shippingOrigin(dto.warehouseId ?? cart.warehouseId),
    );
    if (dto.shippingAddress) {
      assertDeliveryAddress(dto.shippingAddress, shippingMethod, {
        requirePostalCode: true,
      });
    }

    const attribution = await attributionPromise;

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

      // Club points: the club decides whether they are accepted and what they are worth. Only
      // the accepted points are stored, so a refused redemption is never charged at payment.
      // Spending them is deferred to confirmPaidOrder (after a successful payment).
      const points = await this.loyalty.quoteCheckoutRedemption(
        manager,
        user.id,
        dto.pointsToRedeem ?? 0,
      );
      discountAmount += points.amount;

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
          pointsRedeemed: points.points,
          pointsDiscountAmount: points.amount,
          shippingAddress: dto.shippingAddress,
          shippingMethod: shippingMethod?.slug,
          shippingMethodLabel: shippingMethod?.label,
          channel: attribution.channel,
          firstChannel: attribution.firstChannel,
          campaign: attribution.campaign,
          items: orderItems as OrderItem[],
        }),
      );

      await this.inventory.reserve(manager,order,dto.warehouseId ?? cart.warehouseId);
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

      // Wallet: set aside what the balance covers, in this transaction, so the same money cannot
      // also go to another order before this one is paid. The gateway is asked only for the rest.
      if (dto.useWallet && finalAmount > 0) {
        const held = await this.wallet.holdForOrder(manager, {
          userId: user.id,
          orderId: order.id,
          orderNumber,
          amount: finalAmount,
        });
        if (held > 0) {
          await manager.update(Order, order.id, { walletAmount: held });
          order.walletAmount = held;
        }
      }

      // Clear the cart right after the order is created (stock is already reserved).
      await manager.delete(CartItem, { cartId: cart.id });
      return order;
    });

    this.refreshProductCaches((createdOrder.items ?? []).map((i) => i.productId));
    this.publishCreated(createdOrder, attribution);

    // Save the pet name in the pets table. Fire-and-forget: its result is unused and its failure
    // was already ignored, so awaiting it only delayed the redirect to the payment gateway.
    const petName = dto.shippingAddress?.petName;
    if (typeof petName === "string" && petName.trim()) {
      void this.petsService
        .ensureByName(user.id, petName, dto.shippingAddress?.petType)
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
   * A storefront order placed without signing in (allowed only while `orders.requireLogin` is
   * off — PaymentService checks that before calling this).
   *
   * It mirrors `createFromCart` — same pricing, stock reservation, shipping checks, attribution
   * and payment window — except that the lines come from the browser (a guest's cart is not on
   * the server) and the owner is the account behind the typed phone, created on the spot when
   * there is none. Nobody has proven they own that number, so an existing account gains the order
   * and nothing else: its names, address book and pets are left alone, and no points are spent.
   *
   * The order carries a payment-link token from the start: the guest has no session to reach the
   * signed-in order page with, so `/p/<token>` is where they follow and, if needed, re-pay it.
   *
   * `beforeCreate` runs once the owner is known and before anything is reserved — the caller's
   * own admission rules (PaymentService caps unpaid orders per phone there).
   */
  async createGuestOrder(
    dto: GuestCheckoutDto,
    beforeCreate?: (userId: string) => Promise<void>,
  ): Promise<{ order: Order; customer: User }> {
    // Checked before anything is written: without a storefront address the guest could never
    // get back to an order that is holding stock.
    this.assertStorefrontConfigured();

    const customer = await this.usersService.findOrCreateByPhone(
      dto.phone,
      {
        firstName: dto.shippingAddress.firstName,
        lastName: dto.shippingAddress.lastName,
      },
      { newAccountsOnly: true },
    );
    if (!customer.isActive) {
      throw new BadRequestException(
        "ثبت سفارش با این شماره ممکن نیست؛ با پشتیبانی تماس بگیرید",
      );
    }
    await beforeCreate?.(customer.id);

    const attributionPromise = this.resolveAttribution(
      dto.visitorId,
      customer.id,
    );

    const shippingMethod = await this.shippingMethodsService.resolveForCheckout(
      dto.shippingMethod,
      dto.shippingAddress.city,
      shippingOrigin(dto.warehouseId),
    );
    assertDeliveryAddress(dto.shippingAddress, shippingMethod, {
      requirePostalCode: true,
    });

    // Quoted before the transaction, the way a signed-in cart stores its coupon when it is
    // applied; usage is recorded only once the order is paid (confirmPaidOrder).
    const coupon = dto.couponCode?.trim()
      ? await this.couponsService.quoteForGuest(
          dto.couponCode.trim(),
          customer.id,
          dto.items,
        )
      : null;

    const attribution = await attributionPromise;

    const createdOrder = await this.dataSource.transaction(async (manager) => {
      const { items, totalAmount } = await this.buildAndReserveLines(
        manager,
        dto.items,
      );
      const discountAmount = Math.min(coupon?.discount ?? 0, totalAmount);
      const orderNumber = await this.nextOrderNumber(manager);
      const token = await this.allocatePaymentLinkToken(manager);

      const order = await manager.save(
        manager.create(Order, {
          userId: customer.id,
          orderNumber,
          totalAmount,
          discountAmount,
          finalAmount: Math.max(0, totalAmount - discountAmount),
          couponCode: discountAmount > 0 ? coupon?.code : undefined,
          pointsRedeemed: 0,
          source: OrderSource.GUEST,
          shippingAddress: dto.shippingAddress,
          shippingMethod: shippingMethod?.slug,
          shippingMethodLabel: shippingMethod?.label,
          channel: attribution.channel,
          firstChannel: attribution.firstChannel,
          campaign: attribution.campaign,
          items: items as OrderItem[],
          paymentLinkToken: token,
          paymentLinkExpiresAt: paymentDeadline(new Date()),
        }),
      );

      await this.inventory.reserve(manager,order,dto.warehouseId);
      // Same invariant as createFromCart: only the admin paths ever hand out a cost price.
      for (const item of order.items ?? []) delete item.unitPurchasePrice;
      return order;
    });

    this.refreshProductCaches((createdOrder.items ?? []).map((i) => i.productId));
    this.publishCreated(createdOrder, attribution);
    return { order: createdOrder, customer };
  }

  /**
   * Unpaid guest orders placed for one phone within the last hour. A guest checkout needs no
   * proof of the number, so this caps how much stock one number can hold up, and how many texts
   * it can be sent, before anyone pays.
   */
  async countRecentUnpaidGuestOrders(userId: string): Promise<number> {
    return this.orderRepository.count({
      where: {
        userId,
        source: OrderSource.GUEST,
        status: OrderStatus.AWAITING_PAYMENT,
        createdAt: MoreThanOrEqual(new Date(Date.now() - 60 * 60 * 1000)),
      },
    });
  }

  /** Where the order is credited to. Bounded in time and never throws (see ATTRIBUTION_TIMEOUT_MS). */
  private async resolveAttribution(
    visitorId: string | undefined,
    userId: string,
  ): Promise<OrderAttributionResult> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.attribution.resolveForOrder({ visitorId, userId }),
        new Promise<OrderAttributionResult>((resolve) => {
          timer = setTimeout(() => resolve(EMPTY_ATTRIBUTION), ATTRIBUTION_TIMEOUT_MS);
        }),
      ]);
    } catch (e) {
      this.logger.warn(`attribution failed: ${e}`);
      return EMPTY_ATTRIBUTION;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private publishCreated(order: Order, attribution: OrderAttributionResult): void {
    this.events.publish(ORDER_CREATED, {
      orderId: order.id,
      userId: order.userId,
      channel: attribution.channel,
      firstChannel: attribution.firstChannel,
      campaign: attribution.campaign,
      creditedVisitId: attribution.creditedVisitId,
      firstVisitId: attribution.firstVisitId,
      amount: Number(order.finalAmount),
      createdAt: order.createdAt ?? new Date(),
    });
  }

  /**
   * Announces a payment, once it is committed. Reads the order back because the gateway path
   * only holds its id; whether it is the customer's first purchase is decided here, where the
   * orders live, so subscribers never query this table. Never throws.
   */
  async publishPaid(orderId: string): Promise<void> {
    try {
      const order = await this.orderRepository.findOne({
        where: { id: orderId },
        select: {
          id: true,
          userId: true,
          finalAmount: true,
          paidAt: true,
          channel: true,
          firstChannel: true,
        },
      });
      if (!order?.paidAt) return;
      const paidBefore = await this.orderRepository.exists({
        where: { userId: order.userId, id: Not(order.id), paidAt: Not(IsNull()) },
      });
      this.events.publish(ORDER_PAID, {
        orderId: order.id,
        userId: order.userId,
        amount: Number(order.finalAmount),
        paidAt: order.paidAt,
        channel: order.channel ?? null,
        firstChannel: order.firstChannel ?? null,
        isFirstPurchase: !paidBefore,
      });
    } catch (e) {
      this.logger.warn(`publishing order.paid failed: ${e}`);
    }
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
   * Locks the given products FOR UPDATE and reads what pricing a line needs: the product, its
   * cost snapshot and its discounts. Shared by every path that prices lines (checkout, manual
   * orders, edits), so a line is priced the same way whoever adds it.
   *
   * The lock is join-free (Postgres cannot lock across a join), taken in id order so two orders
   * locking the same products never deadlock; costs and discounts are read separately — the cost
   * because `purchase_price` is a select:false column that needs an explicit projection.
   */
  private async lockAndLoadPricing(
    manager: EntityManager,
    productIds: string[],
    lock = true,
  ) {
    const products = await manager.find(Product, {
      where: { id: In(productIds) },
      order: { id: "ASC" },
      ...(lock ? { lock: { mode: "pessimistic_write" as const } } : {}),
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
    return { productById, costByProduct, discountsByProduct };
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

    // Stock goes to the warehouses or the product depending on the switch; it must not flip
    // until this order is in.
    await holdInventoryMode(manager);
    const { productById, costByProduct, discountsByProduct } =
      await this.lockAndLoadPricing(manager, productIds);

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
      if (!inventoryEnabled() && product.stock < quantity) {
        throw new BadRequestException(
          product.stock <= 0
            ? `«${product.name}» در حال حاضر موجود نیست`
            : `موجودی «${product.name}» کمتر از تعداد درخواستی شماست`,
        );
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

    if (inventoryEnabled()) return {items,totalAmount};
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
      shippingOrigin(dto.warehouseId),
    );
    // Postal code stays optional for admins, who often take the order before they have it.
    assertDeliveryAddress(dto.shippingAddress, shippingMethod, {
      requirePostalCode: false,
    });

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
          channel: dto.channel ?? "manual",
          firstChannel: dto.channel ?? "manual",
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

      await this.inventory.reserve(manager,order,dto.warehouseId);
      if (offline) {
        await this.recordOfflinePayment(manager, order, {
          method: dto.payment.method!,
          note: dto.payment.note,
          adminId: admin.id,
        });
      }

      return order;
    });

    this.refreshProductCaches((createdOrder.items ?? []).map((i) => i.productId));
    if (offline) this.recordPurchaseInBackground(createdOrder);

    this.publishCreated(createdOrder, {
      ...EMPTY_ATTRIBUTION,
      channel: createdOrder.channel ?? null,
      firstChannel: createdOrder.firstChannel ?? null,
    });
    if (offline) void this.publishPaid(createdOrder.id);

    this.auditLog.record({
      action: "order.manual_create",
      entityType: "order",
      entityId: createdOrder.id,
      entityLabel: createdOrder.orderNumber,
      meta: {
        customerId: customer.id,
        customerPhone: customer.phone,
        itemsCount: dto.items.length,
        totalAmount: Number(createdOrder.totalAmount),
        discountAmount: Number(createdOrder.discountAmount),
        finalAmount: Number(createdOrder.finalAmount),
        paymentMode: dto.payment.mode,
        ...(offline ? { paymentMethod: dto.payment.method } : {}),
      },
    });

    // Same fire-and-forget bookkeeping as a storefront order: the pet the food is for.
    const petName = dto.shippingAddress.petName;
    if (typeof petName === "string" && petName.trim()) {
      void this.petsService
        .ensureByName(customer.id, petName, dto.shippingAddress.petType)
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
  ): Promise<{ token: string; url: string; expiresAt: Date | null }> {
    this.assertStorefrontConfigured();
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
    });
    if (!order) throw new NotFoundException("سفارش یافت نشد");
    const balanceDue = Number(order.balanceDue) > 0;
    if (order.status !== OrderStatus.AWAITING_PAYMENT && !balanceDue) {
      throw new BadRequestException("این سفارش قابل پرداخت نیست");
    }
    // A paid order's balance has no payment window: nothing is cancelled if it stays unpaid.
    const expiresAt = balanceDue ? null : paymentDeadline(order.createdAt);
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException(
        "مهلت پرداخت این سفارش گذشته است؛ سفارش تازه‌ای ثبت کنید",
      );
    }

    const token = await this.allocatePaymentLinkToken();
    await this.orderRepository.update(order.id, {
      paymentLinkToken: token,
      paymentLinkExpiresAt: expiresAt,
    });
    this.auditLog.record({
      action: "order.payment_link_issue",
      entityType: "order",
      entityId: order.id,
      entityLabel: order.orderNumber,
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
    if (
      order.status !== OrderStatus.AWAITING_PAYMENT &&
      !(Number(order.balanceDue) > 0)
    ) {
      throw new BadRequestException("این سفارش قابل پرداخت نیست");
    }
    if (!order.user?.phone) {
      throw new BadRequestException("شماره موبایل مشتری ثبت نشده است");
    }

    let token = order.paymentLinkToken;
    const linkExpired =
      !!order.paymentLinkExpiresAt && order.paymentLinkExpiresAt <= new Date();
    if (!token || linkExpired) {
      token = (await this.issuePaymentLink(order.id)).token;
    }

    const sent = await this.smsNotifications.sendPaymentLink(order, token);
    if (!sent) {
      throw new BadRequestException(
        "قالب پیامکِ لینک پرداخت فعال نیست؛ از بخش پیامک‌ها آن را بسازید و فعال کنید",
      );
    }
    this.auditLog.record({
      action: "order.payment_link_sms",
      entityType: "order",
      entityId: order.id,
      entityLabel: order.orderNumber,
      meta: { phone: order.user.phone },
    });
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
    void this.publishPaid(paid.id);
    this.auditLog.record({
      action: "order.mark_paid_offline",
      entityType: "order",
      entityId: paid.id,
      entityLabel: paid.orderNumber,
      changes: {
        status: { from: OrderStatus.AWAITING_PAYMENT, to: paid.status },
      },
      meta: {
        method: input.method,
        note: input.note,
        amount: Number(paid.finalAmount),
      },
    });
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
        gateway: PaymentGateway.OFFLINE,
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
          Number(order.discountAmount) - Number(order.pointsDiscountAmount ?? 0);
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

    // 2) Spend club points (in this transaction, so they go exactly when the order is paid)
    if (order.pointsRedeemed && order.pointsRedeemed > 0) {
      await this.loyalty.spendForOrder(manager, {
        userId: order.userId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        points: order.pointsRedeemed,
      });
    }

    // 3) Charge the wallet share held at order creation, and record it as a payment of its own so
    //    the order's payments add up to what it cost.
    const walletAmount = Number(order.walletAmount ?? 0);
    if (walletAmount > 0) {
      await this.wallet.captureForOrder(manager, {
        userId: order.userId,
        orderId: order.id,
        orderNumber: order.orderNumber,
      });
      await manager.save(
        manager.create(Payment, {
          orderId: order.id,
          userId: order.userId,
          amount: walletAmount,
          gateway: PaymentGateway.WALLET,
          source: PaymentSource.STOREFRONT,
          status: PaymentStatus.PAID,
        }),
      );
    }

    // 4) Finalize the order (cart was already cleared at order creation)
    await manager.update(Order, order.id, {
      status: OrderStatus.PAID,
      paidAt,
    });
  }

  /**
   * Marks an order shipped from the panel, with an optional tracking code. With a warehouse the
   * shipment takes the stock off its shelf exactly once per idempotency key, so a double click or
   * a retried request does not ship twice.
   */
  async shipOrder(id: string, actorId: string, key: string, trackingCode?: string) {
    const order = await this.orderRepository.findOne({ where: { id }, select: { id: true, warehouseId: true } });
    if (!order) throw new NotFoundException("سفارش یافت نشد");
    return this.updateStatus(
      id,
      OrderStatus.SHIPPED,
      undefined,
      undefined,
      actorId,
      order.warehouseId ? { warehouseId: order.warehouseId, key, trackingCode: trackingCode?.trim() || undefined } : undefined,
    );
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

    const cancelled = await this.dataSource.transaction(async (manager) => {
      await holdInventoryMode(manager);
      const order = await manager.findOne(Order, {
        where: { id: orderId },
        lock: { mode: "pessimistic_write" },
      });
      if (!order || order.status !== OrderStatus.AWAITING_PAYMENT) return null;

      const items = await manager.find(OrderItem, {
        where: { orderId: order.id },
      });
      if (order.warehouseId) await this.inventory.orderChange(manager,order,'release');
      else for (const item of items) {
        if (!item.productId) continue;
        await manager.increment(
          Product,
          { id: item.productId },
          "stock",
          item.quantity,
        );
      }

      // Wallet money set aside for it is spendable again.
      await this.wallet.releaseForOrder(manager, order.id);

      const now = new Date();
      await manager.update(Order, order.id, {
        status: OrderStatus.CANCELLED,
        cancellationReasonId,
        cancelledAt: now,
      });
      return {
        at: now,
        userId: order.userId,
        productIds: items.map((item) => item.productId),
      };
    });

    if (cancelled) {
      this.refreshProductCaches(cancelled.productIds);
      this.events.publish(ORDER_STATUS_CHANGED, {
        orderId,
        userId: cancelled.userId,
        status: OrderStatus.CANCELLED,
        at: cancelled.at,
      });
    }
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

  /**
   * The customer's newest unpaid order, for the storefront's payment reminder. No age filter:
   * orders past the payment window are cancelled by `OrdersExpiryService`.
   */
  async findPendingPayment(userId: string) {
    const order = await this.orderRepository.findOne({
      where: { userId, status: OrderStatus.AWAITING_PAYMENT },
      select: { id: true, orderNumber: true, finalAmount: true, createdAt: true },
      order: { createdAt: "DESC" },
    });
    if (!order) return null;
    return {
      id: order.id,
      orderNumber: order.orderNumber ?? null,
      finalAmount: Number(order.finalAmount),
      payableUntil: paymentDeadline(order.createdAt),
    };
  }

  /**
   * Shared predicates of the admin order list. Kept apart from the query itself so the count,
   * the id page and the hydration all filter on exactly the same set.
   *
   * `o.user` is joined without being selected: the search matches the customer's phone and name,
   * and a ManyToOne join adds no extra rows, so it is safe inside a counted or limited query.
   */
  private applyAdminOrderFilters(
    qb: SelectQueryBuilder<Order>,
    dto: ListAdminOrdersDto,
  ): void {
    qb.leftJoin("o.user", "customer");
    if (dto.status) qb.andWhere("o.status = :status", { status: dto.status });
    if (dto.warehouseId) qb.andWhere("o.warehouseId = :warehouseId", { warehouseId: dto.warehouseId });
    if (dto.from) qb.andWhere("o.createdAt >= :from", { from: dto.from });
    if (dto.to) qb.andWhere("o.createdAt <= :to", { to: dto.to });
    if (dto.channel === "unknown") qb.andWhere("o.channel IS NULL");
    else if (dto.channel) qb.andWhere("o.channel = :channel", { channel: dto.channel });
    const search = dto.search?.trim();
    if (!search) return;
    // Full names are matched as "first last" so a search for the whole name still hits.
    qb.andWhere(
      new Brackets((w) =>
        w
          .where("o.orderNumber ILIKE :q")
          .orWhere("customer.phone ILIKE :q")
          .orWhere(
            "concat_ws(' ', o.shipping_address->>'firstName', o.shipping_address->>'lastName') ILIKE :q",
          )
          .orWhere(
            "concat_ws(' ', customer.firstName, customer.lastName) ILIKE :q",
          ),
      ),
      { q: `%${search}%` },
    );
  }

  /** One page of order ids, newest first — one row per order, never per order line. */
  private async findAdminOrderIds(
    dto: ListAdminOrdersDto,
    page: number,
    limit: number,
  ): Promise<string[]> {
    const qb = this.orderRepository
      .createQueryBuilder("o")
      .select("o.id", "id")
      .offset((page - 1) * limit)
      .limit(limit);
    this.applyAdminOrderFilters(qb, dto);
    // The id breaks the tie: orders created in the same instant would otherwise come back in an
    // arbitrary order and could repeat across pages or never show up at all.
    qb.orderBy("o.createdAt", "DESC").addOrderBy("o.id", "DESC");
    const rows = await qb.getRawMany<{ id: string }>();
    return rows.map((row) => row.id);
  }

  /**
   * List of all orders (admin).
   *
   * Counting and paging happen on a query that joins nothing multiplying rows, so both work in
   * orders rather than order lines; only the hydration below joins `items`, and it is bounded to
   * the ids of this page. Paginating the joined query instead — as this used to — spent a page
   * slot per order line, so a filtered list came back as many pages holding one or two orders.
   */
  async findAllOrders(dto: ListAdminOrdersDto) {
    let page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const countQb = this.orderRepository
      .createQueryBuilder("o")
      .select("COUNT(1)", "count");
    this.applyAdminOrderFilters(countQb, dto);

    const [countRow, firstIds] = await Promise.all([
      countQb.getRawOne<{ count: string }>(),
      this.findAdminOrderIds(dto, page, limit),
    ]);
    const total = Number(countRow?.count ?? 0);

    // A page number left over from a wider filter would hand back an empty table; the last page
    // of the narrowed result is shown instead, and the response says which page it really is.
    const totalPages = limit > 0 ? Math.ceil(total / limit) : 1;
    let ids = firstIds;
    if (total > 0 && page > totalPages) {
      page = totalPages;
      ids = await this.findAdminOrderIds(dto, page, limit);
    }

    let orders: Order[] = [];
    if (ids.length) {
      orders = await this.orderRepository
        .createQueryBuilder("o")
        .leftJoinAndSelect("o.items", "items")
        .leftJoinAndSelect("o.user", "customer")
        .leftJoinAndSelect("o.cancellationReason", "cancellationReason")
        .whereInIds(ids)
        .orderBy("o.createdAt", "DESC")
        .addOrderBy("o.id", "DESC")
        .getMany();
      await this.attachProfit(orders);
      await this.attachAdminOrderFields(orders);
      this.attachPaymentUrl(orders);
    }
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
    await this.attachAdminOrderFields([order]);
    await this.attachRevisions(order);
    this.attachPaymentUrl([order]);
    return order;
  }

  /**
   * Replaces the internal note of an order. An empty note clears it: the null is written
   * explicitly, since `update()` would skip an undefined value and keep the old text.
   */
  async updateAdminNote(
    id: string,
    note: string | null | undefined,
  ): Promise<{ id: string; adminNote: string | null }> {
    const adminNote = note?.trim() || null;
    const result = await this.orderRepository.update(id, { adminNote });
    if (!result.affected) throw new NotFoundException("سفارش یافت نشد");
    // The previous note is a select:false column and is not loaded here; only the new text is kept.
    this.auditLog.record({
      action: "order.note_update",
      entityType: "order",
      entityId: id,
      changes: { adminNote: { to: adminNote } },
    });
    return { id, adminNote };
  }

  /**
   * Read the hidden note and successful payment methods together, outside the item join.
   */
  private async attachAdminOrderFields(orders: Order[]): Promise<void> {
    if (!orders.length) return;
    const ids = orders.map((order) => order.id);
    const rows = await this.orderRepository
      .createQueryBuilder("o")
      .select("o.id", "id")
      .addSelect("o.adminNote", "adminNote")
      .leftJoin(Payment, "p", "p.orderId = o.id AND p.status = :paidStatus", {
        paidStatus: PaymentStatus.PAID,
      })
      .addSelect("p.gateway", "gateway")
      .addSelect("p.method", "method")
      .where("o.id IN (:...ids)", { ids })
      .orderBy("p.createdAt", "ASC")
      .addOrderBy("p.id", "ASC")
      .getRawMany<{
        id: string;
        adminNote: string | null;
        gateway: PaymentGateway | null;
        method: PaymentMethod | null;
      }>();

    const noteByOrder = new Map(rows.map((row) => [row.id, row.adminNote]));
    const methodsByOrder = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!row.gateway) continue;
      const method = row.gateway === PaymentGateway.OFFLINE
        ? row.method ?? PaymentGateway.OFFLINE
        : row.gateway;
      const methods = methodsByOrder.get(row.id) ?? new Set<string>();
      methods.add(method);
      methodsByOrder.set(row.id, methods);
    }
    for (const order of orders) {
      order.adminNote = noteByOrder.get(order.id) ?? null;
      order.paymentMethods = Array.from(methodsByOrder.get(order.id) ?? []);
    }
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
    await Promise.all([
      this.attachProductImages(order),
      this.attachChangeSummary(order),
    ]);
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

  // ---------------------------------------------------------------- Editing a placed order

  /**
   * What the order would look like after an edit, without changing anything: the per-product
   * changes, the new totals, and which settlements fit the difference. Feeds the panel's live
   * summary while the admin is still editing.
   */
  async previewEdit(orderId: string, dto: PreviewOrderEditDto) {
    return this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(Order, { where: { id: orderId } });
      if (!order) throw new NotFoundException("سفارش یافت نشد");
      await this.assertEditable(manager, order);
      const plan = await this.planEdit(manager, order, dto, { lock: false });
      return {
        changes: plan.changes,
        stockProblems: plan.stockProblems,
        paid: plan.paid,
        totalAmount: plan.totals.totalAmount,
        discountAmount: plan.totals.discountAmount,
        finalAmount: plan.totals.finalAmount,
        currentFinalAmount: Number(order.finalAmount),
        owed: plan.totals.owed,
        allowedSettlements: plan.totals.allowedSettlements,
        walletEnabled: await this.wallet.isEnabled(),
      };
    });
  }

  /**
   * Changes the lines of a placed order: quantities, removed lines, new products, swaps.
   *
   * Everything happens in one transaction on the locked order, so it either all lands or none of
   * it does: only the stock difference is reserved or given back, `order_items` is rewritten to
   * the new lines (it always holds the current ones), the totals are recomputed, the money
   * difference is settled, and a revision row records who changed what and why. A paid order
   * settles against what the customer already paid; an unpaid one is simply paid at its new total.
   *
   * `expectedUpdatedAt` keeps two admins from editing on top of each other: the second one is
   * refused and has to reload.
   */
  async editItems(
    orderId: string,
    dto: EditOrderItemsDto,
    admin: User,
  ): Promise<Order> {
    const revisionId = randomUUID();
    const outcome = await this.dataSource.transaction(async (manager) => {
      await holdInventoryMode(manager);
      const order = await manager.findOne(Order, {
        where: { id: orderId },
        lock: { mode: "pessimistic_write" },
      });
      if (!order) throw new NotFoundException("سفارش یافت نشد");
      if (order.updatedAt.getTime() !== new Date(dto.expectedUpdatedAt).getTime()) {
        throw new ConflictException(
          "این سفارش از وقتی آن را باز کردید تغییر کرده است؛ دوباره بازش کنید و ویرایش را تکرار کنید",
        );
      }
      await this.assertEditable(manager, order);
      if (
        dto.settlement === RevisionSettlement.WALLET_REFUND &&
        !(await this.wallet.isEnabled())
      ) {
        throw new BadRequestException(
          "کیف پول در این فروشگاه خاموش است؛ «برگشت دستی» را انتخاب کنید",
        );
      }

      const plan = await this.planEdit(manager, order, dto, {
        lock: true,
        settlement: dto.settlement,
      });
      if (plan.stockProblems.length) {
        throw new BadRequestException(plan.stockProblems[0].message);
      }

      await this.moveStockForEdit(manager, order, plan.changes, admin.id, revisionId);
      await this.writeEditedLines(manager, order, plan);

      const t = plan.totals;
      const patch: Partial<Order> = {
        totalAmount: t.totalAmount,
        discountAmount: t.discountAmount,
        finalAmount: t.finalAmount,
        balanceDue: t.balanceDue,
        editedAt: new Date(),
      };
      if (!plan.paid) {
        // Wallet money set aside beyond the new total goes back to the customer's balance.
        if (Number(order.walletAmount) > t.finalAmount) {
          patch.walletAmount = await this.wallet.shrinkHoldForOrder(
            manager,
            order.id,
            t.finalAmount,
          );
        }
      } else if (t.settlement === RevisionSettlement.WALLET_REFUND) {
        await this.wallet.refundOrderEdit(manager, {
          userId: order.userId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          amount: t.settlementAmount,
          revisionId,
        });
      } else if (t.settlement === RevisionSettlement.OFFLINE_PAYMENT) {
        await manager.save(
          manager.create(Payment, {
            orderId: order.id,
            userId: order.userId,
            amount: t.settlementAmount,
            gateway: PaymentGateway.OFFLINE,
            source: PaymentSource.OFFLINE,
            purpose: PaymentPurpose.BALANCE,
            method: dto.paymentMethod,
            note: `مابه‌التفاوت ویرایش سفارش`,
            createdById: admin.id,
            status: PaymentStatus.PAID,
          }),
        );
      } else if (t.settlement === RevisionSettlement.PAYMENT_LINK) {
        // The customer pays the balance through the order's public page. A guest order already
        // has one (it is their order page) and keeps it; the balance never expires.
        if (!order.paymentLinkToken) {
          patch.paymentLinkToken = await this.allocatePaymentLinkToken(manager);
        }
        patch.paymentLinkExpiresAt = null;
      }

      await manager.update(Order, order.id, patch);
      await manager.insert(OrderRevision, {
        id: revisionId,
        orderId: order.id,
        actorId: admin.id,
        lines: plan.changes,
        totalBefore: Number(order.finalAmount),
        totalAfter: t.finalAmount,
        discountBefore: Number(order.discountAmount),
        discountAfter: t.discountAmount,
        settlement: t.settlement,
        settlementAmount: t.settlementAmount,
        customerReason: dto.customerReason.trim(),
        internalNote: dto.internalNote?.trim() || null,
      });
      return { order, plan };
    });

    const { order, plan } = outcome;
    const t = plan.totals;
    this.refreshProductCaches(plan.changes.map((c) => c.productId));
    this.events.publish(ORDER_ITEMS_CHANGED, {
      orderId: order.id,
      userId: order.userId,
      amountBefore: Number(order.finalAmount),
      amountAfter: t.finalAmount,
      paid: plan.paid,
      at: new Date(),
    });
    // Money that actually changed hands moves the customer's lifetime spend; an owed balance
    // counts once it is paid, an absorbed difference never does.
    const spentDelta =
      t.settlement === RevisionSettlement.OFFLINE_PAYMENT
        ? t.settlementAmount
        : t.settlement === RevisionSettlement.WALLET_REFUND ||
            t.settlement === RevisionSettlement.MANUAL_REFUND
          ? -t.settlementAmount
          : 0;
    if (plan.paid && spentDelta) {
      void this.crmService
        .adjustTotalSpent(order.userId, spentDelta)
        .catch((e) => this.logger.warn(`adjustTotalSpent failed: ${e}`));
    }
    this.auditLog.record({
      action: "order.items_change",
      entityType: "order",
      entityId: order.id,
      entityLabel: order.orderNumber,
      changes: {
        finalAmount: { from: Number(order.finalAmount), to: t.finalAmount },
        ...(Number(order.discountAmount) !== t.discountAmount
          ? { discountAmount: { from: Number(order.discountAmount), to: t.discountAmount } }
          : {}),
      },
      meta: {
        revisionId,
        lines: plan.changes.map((c) => ({
          product: c.productName,
          from: c.fromQuantity,
          to: c.toQuantity,
        })),
        settlement: t.settlement,
        settlementAmount: t.settlementAmount,
        ...(dto.paymentMethod ? { paymentMethod: dto.paymentMethod } : {}),
        customerReason: dto.customerReason.trim(),
      },
    });

    const updated = await this.findByIdAdmin(order.id);
    // The customer hears about it; a failed SMS must not undo the edit.
    void this.smsNotifications
      .sendOrderEdited(
        updated,
        Number(updated.balanceDue) > 0 ? updated.paymentLinkToken ?? undefined : undefined,
      )
      .catch((e) => this.logger.warn(`order edited SMS failed: ${e}`));
    return updated;
  }

  /**
   * Records the balance of an edited order as paid outside the gateway (cash to the courier,
   * card transfer, POS) — the "paid in cash" button next to an owed balance.
   */
  async markBalancePaidOffline(
    orderId: string,
    input: { method: PaymentMethod; note?: string },
    adminId: string,
  ): Promise<Order> {
    const amount = await this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(Order, {
        where: { id: orderId },
        lock: { mode: "pessimistic_write" },
      });
      if (!order) throw new NotFoundException("سفارش یافت نشد");
      const due = Number(order.balanceDue);
      if (!(due > 0)) {
        throw new BadRequestException("این سفارش مابه‌التفاوت پرداخت‌نشده‌ای ندارد");
      }
      await manager.save(
        manager.create(Payment, {
          orderId: order.id,
          userId: order.userId,
          amount: due,
          gateway: PaymentGateway.OFFLINE,
          source: PaymentSource.OFFLINE,
          purpose: PaymentPurpose.BALANCE,
          method: input.method,
          note: input.note?.trim() || undefined,
          createdById: adminId,
          status: PaymentStatus.PAID,
        }),
      );
      await manager.update(Order, order.id, { balanceDue: 0 });
      return due;
    });

    const updated = await this.findByIdAdmin(orderId);
    void this.crmService
      .adjustTotalSpent(updated.userId, amount)
      .catch((e) => this.logger.warn(`adjustTotalSpent failed: ${e}`));
    this.auditLog.record({
      action: "order.balance_mark_paid",
      entityType: "order",
      entityId: updated.id,
      entityLabel: updated.orderNumber,
      changes: { balanceDue: { from: amount, to: 0 } },
      meta: { method: input.method, note: input.note, amount },
    });
    return updated;
  }

  /**
   * Applies a gateway payment of an edited order's balance, inside the payment transaction.
   * Returns false when there is nothing left to pay (an admin recorded it as paid meanwhile);
   * the caller then treats the money as needing a manual refund.
   */
  async applyBalancePayment(
    manager: EntityManager,
    orderId: string,
    amount: number,
  ): Promise<boolean> {
    const order = await manager.findOne(Order, {
      where: { id: orderId },
      lock: { mode: "pessimistic_write" },
    });
    const due = Number(order?.balanceDue ?? 0);
    if (!order || !(due > 0)) return false;
    if (amount > due) {
      this.logger.error(
        `balance payment of ${amount} on order ${order.orderNumber ?? order.id} exceeds the ${due} owed — the difference needs a manual refund`,
      );
    }
    await manager.update(Order, order.id, { balanceDue: Math.max(0, due - amount) });
    return true;
  }

  /** Statuses whose lines may still change: nothing has left the warehouse yet. */
  private static readonly EDITABLE_STATUSES = new Set<OrderStatus>([
    OrderStatus.AWAITING_PAYMENT,
    OrderStatus.PAID,
    OrderStatus.PROCESSING,
    OrderStatus.PACKED,
  ]);

  /**
   * How long a started gateway payment blocks an edit. Within it the customer may still come
   * back paid at the old amount; Zarinpal sessions are long dead after it.
   */
  private static readonly EDIT_PENDING_PAYMENT_GRACE_MS = 20 * 60 * 1000;

  private async assertEditable(manager: EntityManager, order: Order): Promise<void> {
    if (!OrdersService.EDITABLE_STATUSES.has(order.status) || order.shippedAt) {
      throw new BadRequestException(
        "اقلام سفارش فقط تا پیش از ارسال قابل تغییر است",
      );
    }
    const payments = await manager.find(Payment, {
      where: { orderId: order.id, status: PaymentStatus.PAID },
      select: { id: true, gateway: true, status: true },
    });
    const installment = new Set<PaymentGateway>([
      PaymentGateway.TOROBPAY,
      PaymentGateway.SNAPPPAY,
    ]);
    // An instalment plan is fixed at the gateway; changing the amount here would not change it there.
    if (payments.some((p) => p.status === PaymentStatus.PAID && installment.has(p.gateway))) {
      throw new BadRequestException(
        "سفارش‌هایی که با پرداخت اقساطی (ترب‌پی، اسنپ‌پی) پرداخت شده‌اند قابل ویرایش نیستند",
      );
    }
    // Compared in SQL: `payments.created_at` is a timestamp without time zone, written with the
    // database's clock, so a JS Date read back from it is off by the zone difference between the
    // database session and this process (3.5 hours between UTC and Tehran).
    const paymentInFlight = await manager
      .createQueryBuilder(Payment, "p")
      .where("p.orderId = :orderId", { orderId: order.id })
      .andWhere("p.status = :pending", { pending: PaymentStatus.PENDING })
      .andWhere(
        `p.createdAt > LOCALTIMESTAMP - make_interval(secs => :graceSeconds)`,
        { graceSeconds: OrdersService.EDIT_PENDING_PAYMENT_GRACE_MS / 1000 },
      )
      .getExists();
    if (paymentInFlight) {
      throw new ConflictException(
        "مشتری همین حالا در حال پرداخت این سفارش است؛ چند دقیقه دیگر دوباره تلاش کنید",
      );
    }
  }

  /**
   * Works out an edit without writing anything: prices the products new to the order, diffs the
   * lines, checks stock for every increase, and computes the totals. Shared by the preview
   * (`lock: false`) and the edit itself, so the admin is shown exactly what will be applied.
   */
  private async planEdit(
    manager: EntityManager,
    order: Order,
    dto: PreviewOrderEditDto,
    opts: { lock: boolean; settlement?: RevisionSettlement },
  ) {
    const items = await manager.find(OrderItem, {
      where: { orderId: order.id },
      order: { id: "ASC" },
    });
    const currentIds = new Set(
      items.map((i) => i.productId).filter((id): id is string => !!id),
    );
    const productIds = [
      ...new Set([...currentIds, ...dto.items.map((i) => i.productId)]),
    ].sort();
    const { productById, costByProduct, discountsByProduct } =
      await this.lockAndLoadPricing(manager, productIds, opts.lock);

    const newPrices = new Map<
      string,
      NewLinePrice & { basePrice: number; cost: number | null }
    >();
    for (const line of dto.items) {
      if (currentIds.has(line.productId)) continue;
      const product = productById.get(line.productId);
      if (!product) {
        throw new BadRequestException("یکی از محصولات انتخاب‌شده یافت نشد");
      }
      if (!product.isActive) {
        throw new BadRequestException(`محصول «${product.name}» دیگر در دسترس نیست`);
      }
      const basePrice = Number(product.basePrice);
      const { price } = computeEffectivePrice(
        basePrice,
        discountsByProduct.get(product.id),
      );
      newPrices.set(product.id, {
        productName: product.name,
        unitPrice: line.unitPrice ?? price,
        basePrice,
        cost: costByProduct.get(product.id) ?? null,
      });
    }

    const changes = diffLines(items, dto.items, newPrices);

    // A product listed on two lines at two prices cannot be re-quantified as one.
    for (const change of changes) {
      const rows = items.filter((i) => i.productId === change.productId);
      if (
        rows.length > 1 &&
        change.toQuantity > 0 &&
        new Set(rows.map((r) => Number(r.unitPrice))).size > 1
      ) {
        throw new BadRequestException(
          `«${change.productName}» با دو قیمت در سفارش آمده و تعدادش قابل تغییر نیست؛ می‌توانید حذفش کنید و دوباره اضافه کنید`,
        );
      }
    }
    // A swap must point at a product this edit actually takes out.
    const removed = new Set(
      changes.filter((c) => c.toQuantity === 0).map((c) => c.productId),
    );
    for (const change of changes) {
      if (change.replacesProductId && !removed.has(change.replacesProductId)) {
        change.replacesProductId = null;
      }
    }

    const discountChanged =
      dto.discountAmount !== undefined &&
      Math.round(dto.discountAmount) !== Math.round(Number(order.discountAmount));
    if (!changes.length && !discountChanged) {
      throw new BadRequestException("تغییری در سفارش ایجاد نشده است");
    }

    const stockProblems = await this.findStockProblems(
      manager,
      order,
      changes,
      productById,
    );

    const itemsTotal =
      items.reduce((sum, i) => sum + Number(i.totalPrice), 0) +
      changes.reduce(
        (sum, c) => sum + (c.toQuantity - c.fromQuantity) * c.unitPrice,
        0,
      );
    const paid = order.status !== OrderStatus.AWAITING_PAYMENT;
    const totals = computeEditTotals(
      {
        paid,
        finalAmount: Number(order.finalAmount),
        discountAmount: Number(order.discountAmount),
        pointsDiscountAmount: Number(order.pointsDiscountAmount ?? 0),
        balanceDue: Number(order.balanceDue ?? 0),
      },
      itemsTotal,
      { discountAmount: dto.discountAmount, settlement: opts.settlement },
    );
    return { items, changes, newPrices, stockProblems, totals, paid };
  }

  /**
   * Every increase the stock cannot cover: the warehouse's free quantity for a warehouse order,
   * the product's own stock otherwise. Inactive products cannot grow either.
   */
  private async findStockProblems(
    manager: EntityManager,
    order: Order,
    changes: RevisionLineChange[],
    productById: Map<string, Product>,
  ): Promise<{ productId: string; message: string }[]> {
    const increases = changes.filter((c) => c.productId && c.toQuantity > c.fromQuantity);
    if (!increases.length) return [];

    let freeByProduct: Map<string, number> | null = null;
    if (order.warehouseId) {
      const rows = await manager.find(WarehouseInventory, {
        where: {
          warehouseId: order.warehouseId,
          productId: In(increases.map((c) => c.productId!)),
        },
      });
      freeByProduct = new Map(rows.map((r) => [r.productId, r.onHand - r.reserved]));
    }

    const problems: { productId: string; message: string }[] = [];
    for (const change of increases) {
      const product = productById.get(change.productId!);
      const more = change.toQuantity - change.fromQuantity;
      if (!product || !product.isActive) {
        problems.push({
          productId: change.productId!,
          message: `محصول «${change.productName}» دیگر در دسترس نیست`,
        });
        continue;
      }
      const free = freeByProduct
        ? freeByProduct.get(product.id) ?? 0
        : product.stock;
      if (free < more) {
        problems.push({
          productId: product.id,
          message:
            free <= 0
              ? `«${product.name}» موجود نیست`
              : `از «${product.name}» فقط ${free} عدد دیگر موجود است`,
        });
      }
    }
    return problems;
  }

  /**
   * Reserves or gives back only what the edit changed. Mirrors `cancelUnpaidOrder`: an order
   * placed against a warehouse moves that warehouse's reservation, any other the product's stock.
   */
  private async moveStockForEdit(
    manager: EntityManager,
    order: Order,
    changes: RevisionLineChange[],
    actorId: string,
    revisionId: string,
  ): Promise<void> {
    const deltas = changes
      .filter((c): c is RevisionLineChange & { productId: string } => !!c.productId)
      .map((c) => ({ productId: c.productId, delta: c.toQuantity - c.fromQuantity }))
      .filter((d) => d.delta !== 0)
      .sort((a, b) => a.productId.localeCompare(b.productId));
    if (!deltas.length) return;

    if (order.warehouseId) {
      try {
        await this.inventory.adjustOrder(manager, order, deltas, actorId, revisionId);
      } catch (e) {
        if (e instanceof ConflictException) {
          throw new BadRequestException(
            "موجودی انبار این سفارش برای این تغییر کافی نیست",
          );
        }
        throw e;
      }
      return;
    }
    for (const { productId, delta } of deltas) {
      if (delta > 0) {
        await manager.decrement(Product, { id: productId }, "stock", delta);
      } else {
        await manager.increment(Product, { id: productId }, "stock", -delta);
      }
    }
  }

  /** Rewrites `order_items` to the edited lines, one product at a time. */
  private async writeEditedLines(
    manager: EntityManager,
    order: Order,
    plan: Awaited<ReturnType<OrdersService["planEdit"]>>,
  ): Promise<void> {
    for (const change of plan.changes) {
      if (!change.productId) continue;
      const rows = plan.items.filter((i) => i.productId === change.productId);
      if (change.toQuantity === 0) {
        await manager.delete(OrderItem, { orderId: order.id, productId: change.productId });
        continue;
      }
      if (!rows.length) {
        const priced = plan.newPrices.get(change.productId)!;
        await manager.insert(OrderItem, {
          orderId: order.id,
          productId: change.productId,
          productName: change.productName,
          quantity: change.toQuantity,
          unitPrice: change.unitPrice,
          // Same rule as a new order: never advertise a discount that was not given.
          originalUnitPrice: Math.max(priced.basePrice, change.unitPrice),
          unitPurchasePrice: priced.cost,
          totalPrice: change.unitPrice * change.toQuantity,
        });
        continue;
      }
      // Same product on several rows (all at one price, see planEdit): kept as one row.
      const [first, ...rest] = rows;
      await manager.update(OrderItem, first.id, {
        quantity: change.toQuantity,
        totalPrice: Number(first.unitPrice) * change.toQuantity,
      });
      if (rest.length) {
        await manager.delete(OrderItem, { id: In(rest.map((r) => r.id)) });
      }
    }
  }

  /** The customer's view of the edits, on an order that has any. */
  private async attachChangeSummary(order: Order): Promise<void> {
    if (!order.editedAt) return;
    const revisions = await this.revisionRepository.find({
      where: { orderId: order.id },
      order: { createdAt: "ASC" },
    });
    order.changeSummary = summarizeForCustomer(revisions) ?? undefined;
  }

  /** Every edit with its author and internal note, newest first — the panel's history. */
  private async attachRevisions(order: Order): Promise<void> {
    if (!order.editedAt) {
      order.revisions = [];
      return;
    }
    order.revisions = await this.revisionRepository
      .createQueryBuilder("r")
      .addSelect("r.internalNote")
      .leftJoin("r.actor", "actor")
      .addSelect(["actor.id", "actor.firstName", "actor.lastName", "actor.phone"])
      .where("r.orderId = :orderId", { orderId: order.id })
      .orderBy("r.createdAt", "DESC")
      .getMany();
  }

  /**
   * Runs before a paid order is cancelled or refunded, so a gateway that has to be told (Torob Pay
   * keeps charging instalments otherwise) can refuse the change by throwing. Registered by the
   * payment module, which depends on this one and so cannot be injected here.
   */
  private readonly paidOrderCancelHooks: ((orderId: string) => Promise<void>)[] = [];

  registerPaidOrderCancelHook(hook: (orderId: string) => Promise<void>): void {
    this.paidOrderCancelHooks.push(hook);
  }

  async updateStatus(
    id: string,
    status: OrderStatus,
    reasonId?: string,
    walletRefund?: { amount?: number },
    actorId?:string,
    shipment?:{warehouseId:string;key:string;trackingCode?:string},
  ): Promise<Order> {
    const order = await this.findById(id);
    if (shipment && order.warehouseId!==shipment.warehouseId) throw new NotFoundException();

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
      this.recordStatusChange(order, status, reasonId);
      try {
        await this.smsNotifications.sendOrderStatus(cancelled);
      } catch {
        /* noop */
      }
      return cancelled;
    }

    const leavesPaidOrder =
      (status === OrderStatus.CANCELLED || status === OrderStatus.REFUNDED) &&
      order.status !== OrderStatus.CANCELLED &&
      order.status !== OrderStatus.REFUNDED;
    // Money back to the wallet only when the order is leaving the paid states, and never more
    // than the customer paid for it.
    const refundAmount = walletRefund
      ? Math.round(walletRefund.amount ?? Number(order.finalAmount))
      : 0;
    if (walletRefund) {
      if (!leavesPaidOrder) {
        throw new BadRequestException(
          "برگشت وجه به کیف پول فقط هنگام لغو یا مرجوعی سفارش پرداخت‌شده ممکن است",
        );
      }
      if (!(refundAmount > 0) || refundAmount > Number(order.finalAmount)) {
        throw new BadRequestException(
          "مبلغ برگشت به کیف پول باید بیشتر از صفر و حداکثر برابر مبلغ سفارش باشد",
        );
      }
    }

    if (leavesPaidOrder) {
      for (const hook of this.paidOrderCancelHooks) await hook(id);
    }

    const patch =
      status === OrderStatus.CANCELLED
        ? { status, cancellationReasonId: reasonId, cancelledAt: new Date() }
        : { status };
    const changed = await this.dataSource.transaction(async manager => {
      await holdInventoryMode(manager);
      const current=await manager.findOne(Order,{where:{id},lock:{mode:'pessimistic_write'}});
      if(!current || (shipment && current.warehouseId!==shipment.warehouseId)) throw new NotFoundException();
      if(shipment && await this.inventory.checkShipmentReplay(manager,current,actorId!,shipment)) return false;
      if(current.status!==order.status) throw new ConflictException('ORDER_STATE_CONFLICT');
      if(current.warehouseId) {
        const terminal=[OrderStatus.CANCELLED,OrderStatus.REFUNDED];
        if(current.status===status && !walletRefund) return false;
        if(terminal.includes(current.status) || (current.shippedAt && ![OrderStatus.DELIVERED,...terminal].includes(status)) ||
            (status===OrderStatus.DELIVERED && !current.shippedAt)) throw new ConflictException('ORDER_STATE_CONFLICT');
        if(status===OrderStatus.SHIPPED) {
          if(!actorId || current.shippedAt) throw new ConflictException('ORDER_STATE_CONFLICT');
          await this.inventory.orderChange(manager,current,'ship',actorId,shipment?.key);
          await manager.update(Order,id,{shippedAt:new Date(),shippedBy:actorId,trackingCode:shipment?.trackingCode});
        } else if(terminal.includes(status) && !current.shippedAt) {
          await this.inventory.orderChange(manager,current,'release',actorId);
        }
      }
      await manager.update(Order,id,patch);
      if(refundAmount>0) await this.wallet.refundOrder(manager,{userId:order.userId,orderId:id,orderNumber:order.orderNumber,amount:refundAmount});
      return true;
    });
    if(!changed) return this.findById(id);
    if(order.warehouseId) this.refreshProductCaches((order.items??[]).map(i=>i.productId));
    this.events.publish(ORDER_STATUS_CHANGED, {
      orderId: id,
      userId: order.userId,
      status,
      at: new Date(),
    });
    const updated = await this.findById(id);
    this.recordStatusChange(order, status, reasonId, refundAmount);
    // Status-change SMS — its failure must not break the status update
    try {
      await this.smsNotifications.sendOrderStatus(updated);
    } catch {
      /* noop */
    }
    return updated;
  }

  /**
   * Activity-log entry of a manual status change. Written here rather than in
   * `cancelUnpaidOrder`, which the expiry job also calls — an automatic cancellation is not an
   * admin action.
   */
  private recordStatusChange(
    order: Order,
    status: OrderStatus,
    reasonId?: string,
    walletRefundAmount?: number,
  ): void {
    this.auditLog.record({
      action: "order.status_change",
      entityType: "order",
      entityId: order.id,
      entityLabel: order.orderNumber,
      changes: { status: { from: order.status, to: status } },
      meta:
        reasonId || walletRefundAmount
          ? {
              ...(reasonId ? { cancellationReasonId: reasonId } : {}),
              ...(walletRefundAmount ? { walletRefundAmount } : {}),
            }
          : null,
    });
  }
}

/**
 * Rejects an order whose address is missing the parts its shipping method needs. A method with
 * `requiresAddress` off (e.g. freight-terminal pickup) needs only the recipient and the city;
 * every other method — and an order with no method at all — needs the street address and plaque,
 * and the postal code when `requirePostalCode` is set.
 */
function assertDeliveryAddress(
  sa: ShippingAddressSnapshot,
  method: ShippingMethod | null,
  opts: { requirePostalCode: boolean },
): void {
  if (method && method.requiresAddress === false) return;
  if (!sa.address?.trim() || !sa.plaque?.trim()) {
    throw new BadRequestException("آدرس کامل و پلاک برای این روش ارسال الزامی است");
  }
  if (opts.requirePostalCode && !/^\d{10}$/.test(sa.postalCode ?? "")) {
    throw new BadRequestException("کد پستی باید ۱۰ رقم باشد");
  }
}
