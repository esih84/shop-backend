import { User } from "../modules/users/entities/user.entity";
import { Otp } from "../modules/auth/entities/otp.entity";
import { Category } from "../modules/categories/entities/category.entity";
import { Brand } from "../modules/brands/entities/brand.entity";
import { Product } from "../modules/products/entities/product.entity";
import { ProductImage } from "../modules/products/entities/product-image.entity";
import { ProductAttribute } from "../modules/products/entities/product-attribute.entity";
import { Discount } from "../modules/products/entities/discount.entity";
import { ProductRelatedProduct } from "../modules/products/entities/product-related-product.entity";
import { Review } from "../modules/reviews/entities/review.entity";
import { ReviewVote } from "../modules/reviews/entities/review-vote.entity";
import { Cart } from "../modules/cart/entities/cart.entity";
import { CartItem } from "../modules/cart/entities/cart-item.entity";
import { Order } from "../modules/orders/entities/order.entity";
import { OrderItem } from "../modules/orders/entities/order-item.entity";
import { Blog } from "../modules/blogs/entities/blog.entity";
import { Banner } from "../modules/banners/entities/banner.entity";
import { Collection } from "../modules/collections/entities/collection.entity";
import { LoyaltyTier } from "../modules/loyalty/entities/loyalty-tier.entity";
import { UserLoyalty } from "../modules/loyalty/entities/user-loyalty.entity";
import { PointTransaction } from "../modules/loyalty/entities/point-transaction.entity";
import { Coupon } from "../modules/coupons/entities/coupon.entity";
import { CouponUsage } from "../modules/coupons/entities/coupon-usage.entity";
import { Wishlist } from "../modules/wishlist/entities/wishlist.entity";
import { Referral } from "../modules/referrals/entities/referral.entity";
import { AbandonedCart } from "../modules/campaigns/entities/abandoned-cart.entity";
import { ProductView } from "../modules/analytics/entities/product-view.entity";
import { Address } from "../modules/addresses/entities/address.entity";
import { Pet } from "../modules/pets/entities/pet.entity";
import { Payment } from "../modules/payment/entities/payment.entity";
import { SmsTemplate } from "../modules/sms/entities/sms-template.entity";
import { SmsMessage } from "../modules/sms/entities/sms-message.entity";
import { SmsCampaign } from "../modules/sms/entities/sms-campaign.entity";
import { CancellationReason } from "../modules/cancellation-reasons/entities/cancellation-reason.entity";
import { RfmSegment } from "../modules/crm/entities/rfm-segment.entity";
import { ShippingMethod } from "../modules/shipping-methods/entities/shipping-method.entity";
import { SiteSetting } from "../modules/settings/entities/site-setting.entity";

/**
 * Single source of truth for the entity list.
 *
 * Both the running app (AppModule) and the migration CLI load this array, so a
 * generated migration can never be based on a different set of entities than
 * the one the app actually uses.
 */
export const entities = [
  User,
  Otp,
  Category,
  Brand,
  Product,
  ProductImage,
  ProductAttribute,
  Discount,
  ProductRelatedProduct,
  Review,
  ReviewVote,
  Cart,
  CartItem,
  Order,
  OrderItem,
  Blog,
  Banner,
  Collection,
  LoyaltyTier,
  UserLoyalty,
  PointTransaction,
  Coupon,
  CouponUsage,
  Wishlist,
  Referral,
  AbandonedCart,
  ProductView,
  Address,
  Pet,
  Payment,
  SmsTemplate,
  SmsMessage,
  SmsCampaign,
  CancellationReason,
  RfmSegment,
  ShippingMethod,
  SiteSetting,
];
