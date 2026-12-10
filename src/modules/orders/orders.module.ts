import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrdersExpiryService } from './orders-expiry.service';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { OrderRevision } from './entities/order-revision.entity';
import { Cart } from '../cart/entities/cart.entity';
import { CartItem } from '../cart/entities/cart-item.entity';
import { Product } from '../products/entities/product.entity';
import { Coupon } from '../coupons/entities/coupon.entity';
import { CouponUsage } from '../coupons/entities/coupon-usage.entity';
import { Payment } from '../payment/entities/payment.entity';
import { PetsModule } from '../pets/pets.module';
import { SmsModule } from '../sms/sms.module';
import { CartModule } from '../cart/cart.module';
import { AddressesModule } from '../addresses/addresses.module';
import { CancellationReasonsModule } from '../cancellation-reasons/cancellation-reasons.module';
import { ShippingMethodsModule } from '../shipping-methods/shipping-methods.module';
import { UsersModule } from '../users/users.module';
import { CrmModule } from '../crm/crm.module';
import { AttributionModule } from '../attribution/attribution.module';
import { CouponsModule } from '../coupons/coupons.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { WalletModule } from '../wallet/wallet.module';
import { ProductsModule } from '../products/products.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Order, OrderItem, OrderRevision, Cart, CartItem, Product,
      Coupon, CouponUsage,
      // Offline payments (cash / card transfer) are recorded here: the gateway flow lives in
      // PaymentModule, which already depends on this module, so it cannot be the other way round.
      Payment,
    ]),
    PetsModule,
    SmsModule,
    CartModule,
    AddressesModule,
    CancellationReasonsModule,
    ShippingMethodsModule,
    UsersModule,
    // An offline payment is a purchase like any other: it has to reach the RFM figures the
    // gateway flow already updates.
    CrmModule,
    // Only for ATTRIBUTION_PORT: the checkout asks it which channel to credit the order to.
    AttributionModule,
    // A guest checkout has no server cart holding its coupon, so the discount is quoted there.
    CouponsModule,
    // Only for LOYALTY_PORT: points spent at checkout leave the balance in the payment transaction.
    LoyaltyModule,
    // Only for WALLET_PORT: wallet money is held, charged, released and refunded with the order.
    WalletModule,
    // Only to drop the cached product after a stock reservation or its release.
    ProductsModule,
  ],
  controllers: [OrdersController],
  providers: [OrdersService, OrdersExpiryService],
  exports: [OrdersService],
})
export class OrdersModule {}
