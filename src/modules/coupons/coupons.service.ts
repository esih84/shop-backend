import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Coupon, CouponScope } from './entities/coupon.entity';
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

  async findAll(page = 1, limit = 20) {
    const [coupons, total] = await this.couponRepository.findAndCount({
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
}
