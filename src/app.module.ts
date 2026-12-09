import { InventoryModule } from "./modules/inventory/inventory.module";
import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ThrottlerModule } from "@nestjs/throttler";
import { CacheModule } from "@nestjs/cache-manager";
import { ScheduleModule } from "@nestjs/schedule";
import { BullModule } from "@nestjs/bullmq";
import { createKeyv } from "@keyv/redis";
import { ClsModule } from "nestjs-cls";

// Redis is optional: without REDIS_ENABLED=true, queues are not registered and cache is in-memory.
const REDIS_ENABLED = process.env.REDIS_ENABLED === "true";

import appConfig from "./config/app.config";
import databaseConfig from "./config/database.config";
import redisConfig from "./config/redis.config";
import jwtConfig from "./config/jwt.config";
import awsConfig from "./config/aws.config";
import zarinpalConfig from "./config/zarinpal.config";
import torobpayConfig from "./config/torobpay.config";
import snapppayConfig from "./config/snapppay.config";

// Connection options (incl. the entity list) are shared with the migration CLI.
import { buildDataSourceOptions } from "./database/data-source-options";

// Modules
import { AuthModule } from "./modules/auth/auth.module";
import { UsersModule } from "./modules/users/users.module";
import { CategoriesModule } from "./modules/categories/categories.module";
import { BrandsModule } from "./modules/brands/brands.module";
import { ProductsModule } from "./modules/products/products.module";
import { ReviewsModule } from "./modules/reviews/reviews.module";
import { CartModule } from "./modules/cart/cart.module";
import { OrdersModule } from "./modules/orders/orders.module";
import { BlogsModule } from "./modules/blogs/blogs.module";
import { BannersModule } from "./modules/banners/banners.module";
import { CollectionsModule } from "./modules/collections/collections.module";
import { LoyaltyModule } from "./modules/loyalty/loyalty.module";
import { WalletModule } from "./modules/wallet/wallet.module";
import { CouponsModule } from "./modules/coupons/coupons.module";
import { WishlistModule } from "./modules/wishlist/wishlist.module";
import { ReferralsModule } from "./modules/referrals/referrals.module";
import { AnalyticsModule } from "./modules/analytics/analytics.module";
import { UploadModule } from "./modules/upload/upload.module";
import { AddressesModule } from "./modules/addresses/addresses.module";
import { PetsModule } from "./modules/pets/pets.module";
import { PaymentModule } from "./modules/payment/payment.module";
import { SmsModule } from "./modules/sms/sms.module";
import { CrmModule } from "./modules/crm/crm.module";
import { CancellationReasonsModule } from "./modules/cancellation-reasons/cancellation-reasons.module";
import { DiagnosticsModule } from "./modules/diagnostics/diagnostics.module";
import { ShippingMethodsModule } from "./modules/shipping-methods/shipping-methods.module";
import { LocationsModule } from "./modules/locations/locations.module";
import { SettingsModule } from "./modules/settings/settings.module";
import { IntegrationsModule } from "./modules/integrations/integrations.module";
import { AuditLogModule } from "./modules/audit-log/audit-log.module";
import { AttributionModule } from "./modules/attribution/attribution.module";
import { ProfitCalculationsModule } from "./modules/profit-calculations/profit-calculations.module";
import { EventBusModule } from "./common/events/event-bus";

@Module({
  imports: [
    // Per-request context (the current request) so services can tell which admin acted
    // without the user being threaded through every call — used by the activity log.
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        setup: (cls, req) => cls.set("req", req),
      },
    }),
    // In-process domain events (order created/paid/status changed) between feature modules.
    EventBusModule,
    // Scheduled jobs (e.g. auto-cancel of unpaid orders). Independent of Redis.
    ScheduleModule.forRoot(),
    // Config
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        appConfig,
        databaseConfig,
        redisConfig,
        jwtConfig,
        awsConfig,
        zarinpalConfig,
        torobpayConfig,
        snapppayConfig,
      ],
      envFilePath: [".env.local", ".env"],
    }),

    // Database. The schema is owned by the migrations in src/database/migrations
    // (synchronize is off inside buildDataSourceOptions) — see `npm run migration:*`.
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        ...buildDataSourceOptions(),
        logging: config.get("app.nodeEnv") === "development",
      }),
    }),

    // Cache — uses Redis if enabled, otherwise local memory
    CacheModule.registerAsync({
      isGlobal: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService): any => {
        if (config.get("redis.enabled")) {
          return {
            stores: [
              createKeyv(
                `redis://${config.get("redis.password") ? `:${config.get("redis.password")}@` : ""}${config.get("redis.host")}:${config.get("redis.port")}/${config.get("redis.db")}`,
              ),
            ],
            ttl: 3600000,
          };
        }
        // Local memory (no Redis required)
        return { ttl: 3600000 };
      },
    }),

    // Bull Queue — only when Redis is enabled (no queue is consumed currently)
    ...(REDIS_ENABLED
      ? [
          BullModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
              connection: {
                host: config.get("redis.host"),
                port: config.get<number>("redis.port"),
                password: config.get("redis.password") || undefined,
                db: config.get<number>("redis.db"),
              },
              defaultJobOptions: {
                removeOnComplete: 100,
                removeOnFail: 50,
                attempts: 3,
                backoff: { type: "exponential", delay: 1000 },
              },
            }),
          }),
        ]
      : []),

    // Rate Limiting
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            ttl: config.get<number>("app.throttleTtl", 60) * 1000,
            limit: config.get<number>("app.throttleLimit", 100),
          },
        ],
      }),
    }),

    // Feature Modules
    AuthModule,
    InventoryModule,
    UsersModule,
    CategoriesModule,
    BrandsModule,
    ProductsModule,
    ReviewsModule,
    CartModule,
    OrdersModule,
    BlogsModule,
    BannersModule,
    CollectionsModule,
    LoyaltyModule,
    WalletModule,
    CouponsModule,
    WishlistModule,
    ReferralsModule,
    AnalyticsModule,
    UploadModule,
    AddressesModule,
    PetsModule,
    PaymentModule,
    CrmModule,
    SmsModule,
    CancellationReasonsModule,
    DiagnosticsModule,
    ShippingMethodsModule,
    LocationsModule,
    SettingsModule,
    IntegrationsModule,
    AuditLogModule,
    AttributionModule,
    ProfitCalculationsModule,
  ],
})
export class AppModule {}
