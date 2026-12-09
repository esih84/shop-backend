import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { Cart } from "./entities/cart.entity";
import { CartItem } from "./entities/cart-item.entity";
import { Product } from "../products/entities/product.entity";
import { Discount } from "../products/entities/discount.entity";
import { computeEffectivePrice } from "../products/product-pricing.util";
import {
  AddCartItemDto,
  UpdateCartItemDto,
  MergeCartDto,
  ValidateCartDto,
} from "./dto/cart.dto";
import { User } from "../users/entities/user.entity";

/** Live availability of one cart line, as reported by POST /cart/validate. */
export interface CartLineAvailability {
  productId: string;
  /** null when the product no longer exists at all. */
  name: string | null;
  stock: number;
  available: boolean;
  /** Orderable quantity for this line; 0 when it cannot be ordered. */
  maxQuantity: number;
  reason: 'missing' | 'inactive' | 'out_of_stock' | null;
}

/**
 * Message for a line that cannot be added at the requested quantity. It never mentions the
 * remaining count: the number is noise to the customer (and reads badly as "only 0 left"),
 * while the stepper already caps them at what is orderable.
 */
function stockMessage(stock: number): string {
  return stock <= 0
    ? "این محصول در حال حاضر موجود نیست"
    : "موجودی این محصول کمتر از تعداد درخواستی شماست";
}

@Injectable()
export class CartService {
  constructor(
    @InjectRepository(Cart)
    private readonly cartRepository: Repository<Cart>,
    @InjectRepository(CartItem)
    private readonly cartItemRepository: Repository<CartItem>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
  ) {}

  /** When cart items change, the applied coupon is invalidated so the stored amount does not go stale. */
  private async invalidateCoupon(cart: Cart): Promise<void> {
    // Skip the write when there is no coupon to clear (the common case on every add/update/remove).
    if (!cart.couponCode && Number(cart.discountAmount) === 0) return;
    await this.cartRepository.update(cart.id, {
      couponCode: null,
      discountAmount: 0,
    });
  }

  /** Lightweight cart row (no relations) used for validation on mutations; creates the cart if missing. */
  private async getCartRow(userId: string): Promise<Cart> {
    let cart = await this.cartRepository.findOne({ where: { userId } });
    if (!cart) {
      cart = await this.cartRepository.save(
        this.cartRepository.create({
          userId,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
        }),
      );
    }
    return cart;
  }


  /**
   * Everything order placement needs from the cart, in a single query: the cart's own id and
   * coupon state plus each line's product id and quantity.
   *
   * Deliberately built with a QueryBuilder rather than `find`: `CartItem.product` is an eager
   * relation, so any `find` drags whole product rows along, and `getOrCreateCart` additionally
   * pulls images and discounts — none of which order placement uses (it re-reads the products
   * under a row lock anyway). Returns null when the user has no cart row yet.
   */
  async getCheckoutSnapshot(userId: string): Promise<{
    id: string;
    warehouseId?:string;
    couponCode: string | null;
    discountAmount: number;
    items: { productId: string; quantity: number }[];
  } | null> {
    const rows = await this.cartRepository
      .createQueryBuilder("cart")
      .leftJoin("cart.items", "item")
      .select("cart.id", "cart_id")
      .addSelect("cart.warehouseId", "warehouse_id")
      .addSelect("cart.couponCode", "coupon_code")
      .addSelect("cart.discountAmount", "discount_amount")
      .addSelect("item.productId", "product_id")
      .addSelect("item.quantity", "quantity")
      .where("cart.userId = :userId", { userId })
      .getRawMany<{
        cart_id: string;
        warehouse_id?:string;
        coupon_code: string | null;
        discount_amount: string | number | null;
        product_id: string | null;
        quantity: number | null;
      }>();

    if (rows.length === 0) return null;
    return {
      id: rows[0].cart_id,
      warehouseId:rows[0].warehouse_id,
      couponCode: rows[0].coupon_code,
      discountAmount: Number(rows[0].discount_amount ?? 0),
      // The left join yields one all-null item row for an empty cart.
      items: rows
        .filter((r) => r.product_id != null)
        .map((r) => ({ productId: r.product_id!, quantity: Number(r.quantity) })),
    };
  }

  async selectWarehouse(userId:string, warehouseId:string) {
    const cart=await this.getCartRow(userId);
    await this.cartRepository.update(cart.id,{warehouseId});
    return {warehouseId};
  }

  async getOrCreateCart(userId: string): Promise<Cart> {
    let cart = await this.cartRepository.findOne({
      where: { userId },
      relations: {
        items: {
          product: { images: true, discounts: true },
        },
      },
      // Load each OneToMany with a separate query instead of joining images x discounts
      // together, which would produce a Cartesian row explosion that TypeORM de-dups in memory.
      relationLoadStrategy: "query",
    });

    if (!cart) {
      cart = await this.cartRepository.save(
        this.cartRepository.create({
          userId,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
        }),
      );
    }

    // We set the effective price (with product discount) on each item so the frontend shows the correct price.
    for (const item of cart.items ?? []) {
      if (!item.product) continue;
      const { price, activeDiscount } = computeEffectivePrice(
        Number(item.product.basePrice),
        item.product.discounts,
      );
      (item.product as Product & { discountedPrice: number }).discountedPrice =
        price;
      (
        item.product as Product & { activeDiscount: Discount | null }
      ).activeDiscount = activeDiscount;
    }
    return cart;
  }

  async addItem(user: User, dto: AddCartItemDto): Promise<Cart> {
    const product = await this.productRepository.findOne({
      where: { id: dto.productId, isActive: true },
    });
    if (!product) throw new NotFoundException("محصول یافت نشد");
    if (product.stock < dto.quantity) {
      throw new BadRequestException(stockMessage(product.stock));
    }

    const cart = await this.getCartRow(user.id);

    const existingItem = await this.cartItemRepository.findOne({
      where: { cartId: cart.id, productId: dto.productId },
    });
    if (existingItem) {
      const newQty = existingItem.quantity + dto.quantity;
      if (product.stock < newQty) {
        throw new BadRequestException(stockMessage(product.stock));
      }
      await this.cartItemRepository.update(existingItem.id, {
        quantity: newQty,
      });
    } else {
      await this.cartItemRepository.save(
        this.cartItemRepository.create({ cartId: cart.id, ...dto }),
      );
    }

    await this.invalidateCoupon(cart);
    return this.getOrCreateCart(user.id);
  }

  /**
   * Checks cart lines against live product data. The guest cart lives in localStorage and freezes
   * each product's stock at the moment it was added, so an item can sit there long after it went
   * out of stock or was deactivated — and the customer would only find out when the order is
   * placed. This lets the storefront show that on the cart and checkout pages instead.
   *
   * Public: guests have no session but need exactly this check.
   */
  async validateItems(
    dto: ValidateCartDto,
  ): Promise<CartLineAvailability[]> {
    const productIds = [...new Set(dto.items.map((it) => it.productId))];
    if (productIds.length === 0) return [];

    const products = await this.productRepository.find({
      where: { id: In(productIds) },
      select: { id: true, name: true, stock: true, isActive: true },
    });
    const productById = new Map(products.map((p) => [p.id, p]));

    return dto.items.map((line) => {
      const product = productById.get(line.productId);
      // Mirrors what mergeItems and createFromCart accept, so the storefront and the order
      // path can never disagree about what "available" means.
      const available = !!product && product.isActive && product.stock > 0;
      return {
        productId: line.productId,
        name: product?.name ?? null,
        stock: product?.stock ?? 0,
        available,
        // Zero means the line cannot be ordered at all.
        maxQuantity: available ? Math.min(line.quantity, product!.stock) : 0,
        reason: !product
          ? "missing"
          : !product.isActive
            ? "inactive"
            : product.stock <= 0
              ? "out_of_stock"
              : null,
      };
    });
  }

  /**
   * Folds the guest cart into the server cart in a single request: batches the product and existing-item
   * lookups, sums quantities (capped at stock), skips unavailable items, and reloads the full cart once.
   */
  async mergeItems(user: User, dto: MergeCartDto): Promise<Cart> {
    const cart = await this.getCartRow(user.id);

    // Collapse duplicate incoming lines by product, then load all products/existing items in one query each.
    const wanted = new Map<string, number>();
    for (const it of dto.items) {
      wanted.set(it.productId, (wanted.get(it.productId) ?? 0) + it.quantity);
    }
    const productIds = [...wanted.keys()];
    if (productIds.length === 0) return this.getOrCreateCart(user.id);

    const [products, existingItems] = await Promise.all([
      this.productRepository.find({
        where: { id: In(productIds), isActive: true },
      }),
      this.cartItemRepository.find({
        where: { cartId: cart.id, productId: In(productIds) },
      }),
    ]);
    const productById = new Map(products.map((p) => [p.id, p]));
    const existingByProduct = new Map(
      existingItems.map((i) => [i.productId, i]),
    );

    const toSave: CartItem[] = [];
    for (const [productId, addQty] of wanted) {
      const product = productById.get(productId);
      if (!product || product.stock <= 0) continue; // Skip unavailable/out-of-stock items.
      const existing = existingByProduct.get(productId);
      const desired = (existing?.quantity ?? 0) + addQty;
      const quantity = Math.min(desired, product.stock); // Cap at available stock.
      if (existing) {
        existing.quantity = quantity;
        toSave.push(existing);
      } else {
        toSave.push(this.cartItemRepository.create({ cartId: cart.id, productId, quantity }));
      }
    }

    if (toSave.length) {
      await this.cartItemRepository.save(toSave);
      await this.invalidateCoupon(cart);
    }
    return this.getOrCreateCart(user.id);
  }

  async updateItem(
    user: User,
    itemId: string,
    dto: UpdateCartItemDto,
  ): Promise<Cart> {
    // Fetch just this item (verifying ownership via the cart) instead of loading the whole cart.
    // The product is eager-loaded on CartItem, so the stock check needs no extra query.
    const item = await this.cartItemRepository.findOne({
      where: { id: itemId, cart: { userId: user.id } },
      relations: { cart: true },
    });
    if (!item) throw new NotFoundException("این کالا در سبد خرید یافت نشد");

    if (item.product && item.product.stock < dto.quantity) {
      throw new BadRequestException(stockMessage(item.product.stock));
    }

    await this.cartItemRepository.update(itemId, { quantity: dto.quantity });
    await this.invalidateCoupon(item.cart);
    return this.getOrCreateCart(user.id);
  }

  async removeItem(user: User, itemId: string): Promise<Cart> {
    const item = await this.cartItemRepository.findOne({
      where: { id: itemId, cart: { userId: user.id } },
      relations: { cart: true },
    });
    if (!item) throw new NotFoundException("این کالا در سبد خرید یافت نشد");
    const cart = item.cart;
    await this.cartItemRepository.remove(item);
    await this.invalidateCoupon(cart);
    return this.getOrCreateCart(user.id);
  }

  async clearCart(userId: string): Promise<void> {
    const cart = await this.cartRepository.findOne({
      where: { userId },
      relations: { items: true },
    });
    if (cart?.items?.length) {
      await this.cartItemRepository.remove(cart.items);
    }
  }
}
