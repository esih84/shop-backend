import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomInt } from 'crypto';
import { EntityManager, In, IsNull, Repository } from 'typeorm';
import { Coupon, CouponScope, CouponType } from './entities/coupon.entity';
import { CouponUsage } from './entities/coupon-usage.entity';
import { Cart } from '../cart/entities/cart.entity';
import { Product } from '../products/entities/product.entity';
import { Category } from '../categories/entities/category.entity';
import { CreateCouponDto } from './dto/coupon.dto';
import { calcCouponDiscount, eligibleSubtotal, CouponLine } from './coupon-calc';
import { computeEffectivePrice } from '../products/product-pricing.util';
import { paginated } from '../../common/dto/paginated-result';

@Injectable()
export class CouponsService {
  constructor(
    @InjectRepository(Coupon)
    private readonly couponRepository: Repository<Coupon>,
    @InjectRepository(CouponUsage)
    private readonly usageRepository: Repository<CouponUsage>,
    @InjectRepository(Cart)
    private readonly cartRepository: Repository<Cart>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
  ) {}

  /** Sets the products/categories relations on the coupon instance from their ids. */
  private applyRelations(coupon: Coupon, dto: Partial<CreateCouponDto>): void {
    if (dto.productIds) {
      coupon.products = dto.productIds.map((id) => ({ id }) as Product);
    }
    if (dto.categoryIds) {
      coupon.categories = dto.categoryIds.map((id) => ({ id }) as Category);
    }
  }

  async create(dto: CreateCouponDto): Promise<Coupon> {
    const coupon = this.couponRepository.create({
      ...dto,
      scope: dto.scope ?? CouponScope.CART,
    });
    this.applyRelations(coupon, dto);
    return this.couponRepository.save(coupon);
  }

  /**
   * The admin's coupon list. Personal codes (club rewards, one per claim) are left out: they
   * would bury the store's own codes, and the club pages list them per customer.
   */
  async findAll(page = 1, limit = 20) {
    const [coupons, total] = await this.couponRepository.findAndCount({
      where: { userId: IsNull() },
      relations: { products: true, categories: true },
      skip: (page - 1) * limit,
      take: limit,
      order: { createdAt: 'DESC' },
    });
    // Attach each coupon's usage count (purchase history)
    const withCounts = await Promise.all(
      coupons.map(async (c) => ({
        ...c,
        usedCount: await this.usageRepository.count({
          where: { couponId: c.id },
        }),
      })),
    );
    return paginated(withCounts, total, page, limit);
  }

  /** Coupon usage history (purchases placed with a discount code) — admin. */
  async findUsages(page = 1, limit = 20, couponId?: string) {
    const [usages, total] = await this.usageRepository.findAndCount({
      where: couponId ? { couponId } : {},
      relations: { coupon: true, user: true },
      order: { usedAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(usages, total, page, limit);
  }

  /** Finds an active coupon by code, or throws. */
  private async findActiveCoupon(code: string): Promise<Coupon> {
    const coupon = await this.couponRepository.findOne({
      where: { code, isActive: true },
      relations: { products: true, categories: true },
    });
    if (!coupon) throw new NotFoundException('کد تخفیف یافت نشد یا غیرفعال است');
    return coupon;
  }

  /** Validates the coupon's active date window and its global usage capacity. */
  private assertActiveAndCapacity(coupon: Coupon, totalUsage: number): void {
    const now = new Date();
    if (coupon.startDate && coupon.startDate > now)
      throw new BadRequestException('این کد تخفیف هنوز فعال نشده است');
    if (coupon.endDate && coupon.endDate < now)
      throw new BadRequestException('این کد تخفیف منقضی شده است');
    if (coupon.usageLimit && totalUsage >= coupon.usageLimit) {
      throw new BadRequestException('ظرفیت استفاده از این کد تخفیف تکمیل شده است');
    }
  }

  /**
   * Computes the coupon discount for the given lines, asserting scope eligibility and minimum purchase.
   * Returns the discount amount and the eligible subtotal it was based on.
   */
  private computeForLines(
    coupon: Coupon,
    lines: CouponLine[],
  ): { discount: number; eligibleSubtotal: number } {
    const base = eligibleSubtotal(coupon, lines);
    if (base <= 0) {
      throw new BadRequestException('این کد تخفیف برای اقلام سبد شما معتبر نیست');
    }
    if (base < Number(coupon.minPurchase)) {
      throw new BadRequestException(
        `حداقل خرید مشمول این کد ${Number(coupon.minPurchase).toLocaleString('fa-IR')} تومان است`,
      );
    }
    return { discount: calcCouponDiscount(coupon, lines), eligibleSubtotal: base };
  }

  /**
   * Public/pre-login coupon validation. Checks existence, active window and global capacity, and — when
   * guest cart lines are provided — computes a provisional discount. Per-user limits and user-bound
   * coupons are only fully enforced at apply time (after login), so a personal coupon reports requiresLogin.
   */
  async validatePublic(
    code: string,
    lines?: CouponLine[],
  ): Promise<{
    valid: boolean;
    requiresLogin?: boolean;
    coupon?: { code: string; type: Coupon['type']; scope: Coupon['scope']; value: number };
    discount?: number;
    eligibleSubtotal?: number;
  }> {
    const coupon = await this.findActiveCoupon(code);
    const totalUsage = await this.usageRepository.count({
      where: { couponId: coupon.id },
    });
    this.assertActiveAndCapacity(coupon, totalUsage);

    // A user-bound coupon can only be validated for its owner, which requires login.
    if (coupon.userId) {
      return { valid: false, requiresLogin: true };
    }

    const summary = {
      code: coupon.code,
      type: coupon.type,
      scope: coupon.scope,
      value: Number(coupon.value),
    };
    if (!lines?.length) {
      return { valid: true, coupon: summary };
    }
    const { discount, eligibleSubtotal: base } = this.computeForLines(coupon, lines);
    return { valid: true, coupon: summary, discount, eligibleSubtotal: base };
  }

  /**
   * Apply/validate a coupon against the user's real cart (Digikala model).
   * The discount is computed only on the eligible items subtotal (based on scope).
   */
  async applyForUser(
    userId: string,
    code: string,
  ): Promise<{ coupon: Coupon; discount: number; eligibleSubtotal: number }> {
    const coupon = await this.findActiveCoupon(code);

    // These reads are independent once we have the coupon, so run them together.
    const [totalUsage, userUsage, cart] = await Promise.all([
      this.usageRepository.count({ where: { couponId: coupon.id } }),
      this.usageRepository.count({ where: { couponId: coupon.id, userId } }),
      this.cartRepository.findOne({
        where: { userId },
        relations: { items: { product: { discounts: true } } },
        relationLoadStrategy: 'query',
      }),
    ]);

    // A personal code (a club reward) is its owner's alone; to anyone else it does not exist.
    if (coupon.userId && coupon.userId !== userId) {
      throw new NotFoundException('کد تخفیف یافت نشد یا غیرفعال است');
    }
    this.assertActiveAndCapacity(coupon, totalUsage);
    if (userUsage >= coupon.perUserLimit) {
      throw new BadRequestException('شما قبلاً از این کد تخفیف استفاده کرده‌اید');
    }
    if (!cart?.items?.length) {
      throw new BadRequestException('سبد خرید شما خالی است');
    }

    const lines: CouponLine[] = cart.items.map((item) => {
      const { price, activeDiscount } = computeEffectivePrice(
        Number(item.product?.basePrice ?? 0),
        item.product?.discounts,
      );
      return {
        productId: item.productId,
        categoryId: item.product?.categoryId,
        unitPrice: price,
        quantity: item.quantity,
        hasProductDiscount: activeDiscount != null,
      };
    });

    const { discount, eligibleSubtotal: base } = this.computeForLines(coupon, lines);

    // Store the coupon on the cart (Digikala model): it is not recomputed again when placing the order.
    await this.cartRepository.update(cart.id, {
      couponCode: coupon.code,
      discountAmount: discount,
    });

    return { coupon, discount, eligibleSubtotal: base };
  }

  /**
   * The coupon discount for a guest checkout, which has no server cart to store it on. Lines are
   * priced from the catalogue here, never from the browser, and every rule `applyForUser`
   * enforces holds — the per-user limit is counted against the account behind the typed phone.
   *
   * A personal coupon is refused outright: the phone is not verified, so honouring it would let
   * anyone who knows a customer's number spend that customer's code.
   */
  async quoteForGuest(
    code: string,
    userId: string,
    items: { productId: string; quantity: number }[],
  ): Promise<{ code: string; discount: number }> {
    const coupon = await this.findActiveCoupon(code);
    if (coupon.userId) {
      throw new BadRequestException('برای استفاده از این کد تخفیف ابتدا وارد حساب خود شوید');
    }

    const productIds = [...new Set(items.map((item) => item.productId))];
    const [totalUsage, userUsage, products] = await Promise.all([
      this.usageRepository.count({ where: { couponId: coupon.id } }),
      this.usageRepository.count({ where: { couponId: coupon.id, userId } }),
      this.productRepository.find({
        where: { id: In(productIds) },
        relations: { discounts: true },
        relationLoadStrategy: 'query',
      }),
    ]);

    this.assertActiveAndCapacity(coupon, totalUsage);
    if (userUsage >= coupon.perUserLimit) {
      throw new BadRequestException('شما قبلاً از این کد تخفیف استفاده کرده‌اید');
    }

    const productById = new Map(products.map((p) => [p.id, p]));
    const lines: CouponLine[] = items.flatMap((item) => {
      const product = productById.get(item.productId);
      // A missing product is rejected by the order itself; it just earns no discount here.
      if (!product) return [];
      const { price, activeDiscount } = computeEffectivePrice(
        Number(product.basePrice),
        product.discounts,
      );
      return [
        {
          productId: product.id,
          categoryId: product.categoryId,
          unitPrice: price,
          quantity: item.quantity,
          hasProductDiscount: activeDiscount != null,
        },
      ];
    });

    const { discount } = this.computeForLines(coupon, lines);
    return { code: coupon.code, discount };
  }

  /** Remove the applied coupon from the user's cart. */
  async removeCoupon(userId: string): Promise<void> {
    const cart = await this.cartRepository.findOne({ where: { userId } });
    if (cart) {
      await this.cartRepository.update(cart.id, {
        couponCode: null,
        discountAmount: 0,
      });
    }
  }

  async update(id: string, dto: Partial<CreateCouponDto>): Promise<Coupon> {
    const coupon = await this.couponRepository.findOne({
      where: { id },
      relations: { products: true, categories: true },
    });
    if (!coupon) throw new NotFoundException('کد تخفیف یافت نشد');
    Object.assign(coupon, dto);
    this.applyRelations(coupon, dto);
    return this.couponRepository.save(coupon);
  }

  async remove(id: string): Promise<void> {
    await this.couponRepository.delete(id);
  }

  /**
   * A single-use code for one customer (the club's rewards), written in the caller's transaction
   * so it exists exactly when the points paying for it are gone.
   */
  async issuePersonal(
    manager: EntityManager,
    input: {
      userId: string;
      type: CouponType;
      value: number;
      maxDiscount?: number | null;
      minPurchase?: number | null;
      endDate?: Date | null;
    },
  ): Promise<{ id: string; code: string }> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = `${PERSONAL_CODE_PREFIX}${randomCode(PERSONAL_CODE_LENGTH)}`;
      // The unique index on `code` is the real guard; checking first keeps a collision from
      // aborting the caller's transaction.
      if (await manager.exists(Coupon, { where: { code } })) continue;
      const saved = await manager.save(
        manager.create(Coupon, {
          code,
          type: input.type,
          scope: CouponScope.CART,
          value: input.value,
          maxDiscount: input.maxDiscount ?? undefined,
          minPurchase: input.minPurchase ?? 0,
          usageLimit: 1,
          perUserLimit: 1,
          endDate: input.endDate ?? undefined,
          isActive: true,
          userId: input.userId,
        }),
      );
      return { id: saved.id, code: saved.code };
    }
    throw new InternalServerErrorException('ساخت کد تخفیف ممکن نشد؛ دوباره تلاش کنید');
  }

  /** Which of these coupons have been used on an order. */
  async usedCouponIds(couponIds: string[]): Promise<Set<string>> {
    if (!couponIds.length) return new Set();
    const rows = await this.usageRepository.find({
      where: { couponId: In(couponIds) },
      select: { couponId: true },
    });
    return new Set(rows.map((r) => r.couponId));
  }

  /**
   * Gives back the use an order made of the given coupons, once that order is cancelled or
   * refunded. Limited to the ids passed in: the club returns its own reward codes this way,
   * while an ordinary code's use stays spent as before.
   */
  async releaseUsagesForOrder(orderId: string, couponIds: string[]): Promise<number> {
    if (!couponIds.length) return 0;
    const result = await this.usageRepository.delete({
      orderId,
      couponId: In(couponIds),
    });
    return result.affected ?? 0;
  }

  /** The coupons an order used. */
  async couponIdsUsedByOrder(orderId: string): Promise<string[]> {
    const rows = await this.usageRepository.find({
      where: { orderId },
      select: { couponId: true },
    });
    return rows.map((r) => r.couponId);
  }
}

const PERSONAL_CODE_PREFIX = 'CLUB-';
const PERSONAL_CODE_LENGTH = 6;
/** No 0/O or 1/I: the code is read off a phone screen and typed in by hand. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}
