import { Warehouse, WarehouseInventory, InventoryMovement, UserPermissionGrant } from "../modules/inventory/inventory.entities";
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
import { OrderRevision } from "../modules/orders/entities/order-revision.entity";
import { Blog } from "../modules/blogs/entities/blog.entity";
import { BlogCategory } from "../modules/blogs/entities/blog-category.entity";
import { BlogTag } from "../modules/blogs/entities/blog-tag.entity";
import { Banner } from "../modules/banners/entities/banner.entity";
import { Collection } from "../modules/collections/entities/collection.entity";
import { CollectionProduct } from "../modules/collections/entities/collection-product.entity";
import { LoyaltyTier } from "../modules/loyalty/entities/loyalty-tier.entity";
import { UserLoyalty } from "../modules/loyalty/entities/user-loyalty.entity";
import { PointTransaction } from "../modules/loyalty/entities/point-transaction.entity";
import { LoyaltyProgramPeriod } from "../modules/loyalty/entities/loyalty-program-period.entity";
import { LoyaltyReward } from "../modules/loyalty/entities/loyalty-reward.entity";
import { LoyaltyRewardClaim } from "../modules/loyalty/entities/loyalty-reward-claim.entity";
import { Wallet } from "../modules/wallet/entities/wallet.entity";
import { WalletTransaction } from "../modules/wallet/entities/wallet-transaction.entity";
import { WalletHold } from "../modules/wallet/entities/wallet-hold.entity";
import { WalletReason } from "../modules/wallet/entities/wallet-reason.entity";
import { WalletWithdrawal } from "../modules/wallet/entities/wallet-withdrawal.entity";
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
import { CustomerTag } from "../modules/crm/entities/customer-tag.entity";
import { ShippingMethod } from "../modules/shipping-methods/entities/shipping-method.entity";
import { SiteSetting } from "../modules/settings/entities/site-setting.entity";
import { Integration } from "../modules/integrations/entities/integration.entity";
import { AdminActivityLog } from "../modules/audit-log/entities/admin-activity-log.entity";
import { Visit } from "../modules/attribution/entities/visit.entity";
import { VisitDailyStat } from "../modules/attribution/entities/visit-daily-stat.entity";
import { OrderAttribution } from "../modules/attribution/entities/order-attribution.entity";
import { ShortLink } from "../modules/attribution/entities/short-link.entity";
import { ProfitCalculation } from "../modules/profit-calculations/entities/profit-calculation.entity";

/**
 * Single source of truth for the entity list.
 *
 * Both the running app (AppModule) and the migration CLI load this array, so a
 * generated migration can never be based on a different set of entities than
 * the one the app actually uses.
 */
export const entities = [
  Warehouse, WarehouseInventory, InventoryMovement, UserPermissionGrant,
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
  OrderRevision,
  Blog,
  BlogCategory,
  BlogTag,
  Banner,
  Collection,
  CollectionProduct,
  LoyaltyTier,
  UserLoyalty,
  PointTransaction,
  LoyaltyProgramPeriod,
  LoyaltyReward,
  LoyaltyRewardClaim,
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
  CustomerTag,
  ShippingMethod,
  SiteSetting,
  Integration,
  AdminActivityLog,
  Visit,
  VisitDailyStat,
  OrderAttribution,
  ShortLink,
  ProfitCalculation,
  Wallet,
  WalletTransaction,
  WalletHold,
  WalletReason,
  WalletWithdrawal,
];
