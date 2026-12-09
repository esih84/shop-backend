import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { EventBus } from '../../common/events/event-bus';
import {
  ORDER_PAID,
  OrderPaidEvent,
} from '../../common/contracts/order-events.contract';

/**
 * Records which channel brought each customer in: the first channel of their first paid order.
 * Driven by the `order.paid` event, so the CRM learns it without asking the orders or the
 * attribution module. The `IS NULL` guard makes a replayed event a no-op.
 */
@Injectable()
export class AcquisitionChannelListener implements OnModuleInit {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly events: EventBus,
  ) {}

  onModuleInit() {
    this.events.subscribe(ORDER_PAID, (e) => this.onPaid(e));
  }

  private async onPaid(e: OrderPaidEvent): Promise<void> {
    if (!e.isFirstPurchase) return;
    const channel = e.firstChannel ?? e.channel;
    if (!channel) return;
    await this.users.update(
      { id: e.userId, acquisitionChannel: IsNull() },
      { acquisitionChannel: channel },
    );
  }
}
