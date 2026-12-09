import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Order } from "../orders/entities/order.entity";
import { Payment } from "./entities/payment.entity";
import { PaymentController } from "./payment.controller";
import { PaymentService } from "./payment.service";
import { ZarinpalService } from "./zarinpal.service";
import { TorobPayService } from "./torobpay.service";
import { SnappPayService } from "./snapppay.service";
import { InstallmentReconcileService } from "./installment-reconcile.service";
import { CrmModule } from "../crm/crm.module";
import { SmsModule } from "../sms/sms.module";
import { OrdersModule } from "../orders/orders.module";
import { SettingsModule } from "../settings/settings.module";
import { IntegrationsModule } from "../integrations/integrations.module";

@Module({
  imports: [
    TypeOrmModule.forFeature([Payment, Order]),
    CrmModule,
    SmsModule,
    OrdersModule,
    // Reads `orders.requireLogin` to decide whether guest checkout is open.
    SettingsModule,
    IntegrationsModule,
  ],
  controllers: [PaymentController],
  providers: [
    PaymentService,
    ZarinpalService,
    TorobPayService,
    SnappPayService,
    InstallmentReconcileService,
  ],
  exports: [PaymentService],
})
export class PaymentModule {}
