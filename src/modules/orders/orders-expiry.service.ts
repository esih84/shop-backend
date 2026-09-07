import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { InjectRepository } from "@nestjs/typeorm";
import { LessThan, Repository } from "typeorm";
import { Order, OrderStatus } from "./entities/order.entity";
import { OrdersService } from "./orders.service";
import { paymentTtlHours } from "./order-payment-window";

/**
 * Auto-cancels orders that were never paid. An order reserves stock at creation
 * (createFromCart); if the customer does not complete payment within the TTL, this job
 * cancels the order and returns the reserved stock to inventory (cancelUnpaidOrder).
 */
@Injectable()
export class OrdersExpiryService {
  private readonly logger = new Logger(OrdersExpiryService.name);

  /** Payment window in hours before an unpaid order is auto-cancelled (default 24h). */
  private readonly ttlHours = paymentTtlHours();

  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    private readonly ordersService: OrdersService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, {
    name: "cancel_expired_unpaid_orders",
  })
  async cancelExpiredUnpaidOrders(): Promise<void> {
    const cutoff = new Date(Date.now() - this.ttlHours * 60 * 60 * 1000);
    const stale = await this.orderRepo.find({
      where: {
        status: OrderStatus.AWAITING_PAYMENT,
        createdAt: LessThan(cutoff),
      },
      select: { id: true },
    });
    if (stale.length === 0) return;

    let cancelled = 0;
    for (const { id } of stale) {
      try {
        await this.ordersService.cancelUnpaidOrder(id);
        cancelled++;
      } catch (e) {
        this.logger.warn(`cancelUnpaidOrder ${id} failed: ${e}`);
      }
    }
    this.logger.log(
      `Auto-cancelled ${cancelled}/${stale.length} unpaid order(s) older than ${this.ttlHours}h`,
    );
  }
}
