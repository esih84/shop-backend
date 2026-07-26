import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, DataSource, EntityManager, In } from "typeorm";
import { Order, OrderStatus } from "./entities/order.entity";
import { OrderItem } from "./entities/order-item.entity";
import { Cart } from "../cart/entities/cart.entity";
import { CartItem } from "../cart/entities/cart-item.entity";
import { CartService } from "../cart/cart.service";
import { Product } from "../products/entities/product.entity";
import { Discount } from "../products/entities/discount.entity";
import { computeEffectivePrice } from "../products/product-pricing.util";
import { ProductImage } from "../products/entities/product-image.entity";
import { Coupon } from "../coupons/entities/coupon.entity";
import { CouponUsage } from "../coupons/entities/coupon-usage.entity";
import { UserLoyalty } from "../loyalty/entities/user-loyalty.entity";
import {
  PointTransaction,
  PointTransactionType,
} from "../loyalty/entities/point-transaction.entity";
import { CreateOrderDto } from "./dto/order.dto";
import { User } from "../users/entities/user.entity";
import { paginated } from "../../common/dto/paginated-result";
import { PetsService } from "../pets/pets.service";
import { SmsNotificationsService } from "../sms/sms-notifications.service";
import { CancellationReasonsService } from "../cancellation-reasons/cancellation-reasons.service";
import { toJalaliYmd } from "../../common/utils/jalali";

@Injectable()
export class OrdersService {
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
  ) {}

  async createFromCart(user: User, dto: CreateOrderDto): Promise<Order> {
    const cart = await this.cartService.getOrCreateCart(user.id);

    if (!cart?.items?.length) {
      throw new BadRequestException("سبد خرید خالی است");
    }

    const createdOrder = await this.dataSource.transaction(async (manager) => {
      let totalAmount = 0;
      let discountAmount = 0;
      const orderItems: Partial<OrderItem>[] = [];

      // Reserve stock at order creation: lock the product rows (no relation joins, since
      // Postgres FOR UPDATE can't join the discounts side), validate, snapshot the effective
      // price onto each OrderItem, and decrement (reserve) stock. If the order stays unpaid
      // it is cancelled later and this reserved stock is returned (see cancelUnpaidOrder).
      const productIds = cart.items.map((it) => it.productId);
      const products = await manager.find(Product, {
        where: { id: In(productIds) },
        lock: { mode: "pessimistic_write" },
      });
      const productById = new Map(products.map((p) => [p.id, p]));

      // Discounts are read separately (pricing only) so the locked query stays join-free.
      const discountRows = await manager.find(Discount, {
        where: { productId: In(productIds) },
      });
      const discountsByProduct = new Map<string, Discount[]>();
      for (const d of discountRows) {
        const arr = discountsByProduct.get(d.productId) ?? [];
        arr.push(d);
        discountsByProduct.set(d.productId, arr);
      }

      for (const item of cart.items) {
        const product = productById.get(item.productId);
        if (!product || !product.isActive) {
          throw new BadRequestException(
            "یکی از محصولات سبد خرید دیگر در دسترس نیست",
          );
        }
        if (product.stock < item.quantity) {
          throw new BadRequestException(
            `موجودی «${product.name}» کافی نیست`,
          );
        }

        // Effective price with product discount (single source of truth) — snapshotted onto the OrderItem.
        const originalUnitPrice = Number(product.basePrice);
        const { price: unitPrice } = computeEffectivePrice(
          originalUnitPrice,
          discountsByProduct.get(product.id),
        );
        const itemTotal = unitPrice * item.quantity;
        totalAmount += itemTotal;

        orderItems.push({
          productId: product.id,
          productName: product.name,
          quantity: item.quantity,
          unitPrice,
          originalUnitPrice,
          totalPrice: itemTotal,
        });

        // Reserve stock (returned via cancelUnpaidOrder if the order is later cancelled unpaid).
        await manager.decrement(
          Product,
          { id: product.id },
          "stock",
          item.quantity,
        );
      }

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

      // Human-readable order number: PL-<Jalali date>-<sequence number> (e.g. PL-14050416-1001)
      const seqRows = (await manager.query(
        "SELECT nextval('orders_number_seq') AS n",
      )) as Array<{ n: string }>;
      const orderNumber = `PL-${toJalaliYmd()}-${seqRows[0].n}`;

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
          shippingMethod: dto.shippingMethod,
          items: orderItems as OrderItem[],
        }),
      );

      // Save the recipient's first/last name on the user profile to pre-fill future orders
      const sa = dto.shippingAddress;
      if (sa) {
        const patch: Partial<User> = {};
        if (typeof sa.firstName === "string" && sa.firstName.trim())
          patch.firstName = sa.firstName.trim();
        if (typeof sa.lastName === "string" && sa.lastName.trim())
          patch.lastName = sa.lastName.trim();
        if (Object.keys(patch).length) {
          await manager.update(User, user.id, patch);
        }
      }

      // Clear the cart right after the order is created (stock is already reserved).
      await manager.delete(CartItem, { cartId: cart.id });
      return order;
    });

    // Save the pet name in the pets table; a failure here must not break order placement
    const petName = dto.shippingAddress?.petName;
    if (typeof petName === "string" && petName.trim()) {
      try {
        await this.petsService.ensureByName(user.id, petName);
      } catch {}
    }

    return createdOrder;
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
    return paginated(orders, total, page, limit);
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
