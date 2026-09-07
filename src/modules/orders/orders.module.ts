import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrdersExpiryService } from './orders-expiry.service';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { Cart } from '../cart/entities/cart.entity';
import { CartItem } from '../cart/entities/cart-item.entity';
import { Product } from '../products/entities/product.entity';
import { Coupon } from '../coupons/entities/coupon.entity';
import { CouponUsage } from '../coupons/entities/coupon-usage.entity';
import { UserLoyalty } from '../loyalty/entities/user-loyalty.entity';
import { PointTransaction } from '../loyalty/entities/point-transaction.entity';
import { Payment } from '../payment/entities/payment.entity';
import { PetsModule } from '../pets/pets.module';
import { SmsModule } from '../sms/sms.module';
import { CartModule } from '../cart/cart.module';
import { AddressesModule } from '../addresses/addresses.module';
import { CancellationReasonsModule } from '../cancellation-reasons/cancellation-reasons.module';
import { ShippingMethodsModule } from '../shipping-methods/shipping-methods.module';
import { UsersModule } from '../users/users.module';
import { CrmModule } from '../crm/crm.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Order, OrderItem, Cart, CartItem, Product,
      Coupon, CouponUsage, UserLoyalty, PointTransaction,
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
  ],
  controllers: [OrdersController],
  providers: [OrdersService, OrdersExpiryService],
  exports: [OrdersService],
})
export class OrdersModule {}
