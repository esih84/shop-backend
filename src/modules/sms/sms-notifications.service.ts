import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { Pet } from '../pets/entities/pet.entity';
import { SmsService } from './sms.service';
import { SmsEvent } from './entities/sms-template.entity';
import { SmsMessageType } from './entities/sms-message.entity';

/** Persian label of the order status for the SMS body. */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  [OrderStatus.AWAITING_PAYMENT]: 'در انتظار پرداخت',
  [OrderStatus.PAID]: 'پرداخت‌شده',
  [OrderStatus.PROCESSING]: 'در حال آماده‌سازی',
  [OrderStatus.SHIPPED]: 'ارسال شد',
  [OrderStatus.DELIVERED]: 'تحویل شد',
  [OrderStatus.CANCELLED]: 'لغو شد',
  [OrderStatus.REFUNDED]: 'مرجوع شد',
};

/**
 * Transactional SMS triggers. All methods are safe and, if no active template exists, simply
 * return (without error) so they do not break the main order/payment flow.
 */
@Injectable()
export class SmsNotificationsService {
  private readonly logger = new Logger(SmsNotificationsService.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    @InjectRepository(Pet)
    private readonly petRepo: Repository<Pet>,
    private readonly smsService: SmsService,
  ) {}

  private async firstPetName(userId: string): Promise<string | undefined> {
    const pet = await this.petRepo.findOne({
      where: { userId },
      order: { createdAt: 'ASC' },
    });
    return pet?.name;
  }

  private formatAmount(amount: number): string {
    return Number(amount).toLocaleString('fa-IR');
  }

  /** Purchase-confirmation SMS after a successful payment. */
  async sendPurchaseConfirmation(orderId: string): Promise<void> {
    const template = await this.smsService.findActiveTemplate(
      SmsEvent.PURCHASE_PAID,
    );
    if (!template) return;

    const order = await this.orderRepo.findOne({
      where: { id: orderId },
      relations: { user: true },
    });
    if (!order?.user?.phone) return;

    const petName = await this.firstPetName(order.userId);
    const message = this.smsService.renderTemplate(template.body, {
      name: order.user.firstName ?? '',
      pet: petName ?? '',
      orderNumber: order.orderNumber ?? '',
      status: ORDER_STATUS_LABELS[order.status] ?? '',
      amount: this.formatAmount(Number(order.finalAmount)),
    });

    await this.smsService.sendMessage(order.user.phone, message, {
      userId: order.userId,
      templateId: template.id,
      type: SmsMessageType.TRANSACTIONAL,
    });
  }

  /** SMS after an order status change. order must be loaded with the user relation. */
  async sendOrderStatus(order: Order): Promise<void> {
    const template = await this.smsService.findActiveTemplate(
      SmsEvent.ORDER_STATUS,
      order.status,
    );
    if (!template) return;

    const user = order.user;
    if (!user?.phone) return;

    const petName = await this.firstPetName(order.userId);
    const message = this.smsService.renderTemplate(template.body, {
      name: user.firstName ?? '',
      pet: petName ?? '',
      orderNumber: order.orderNumber ?? '',
      status: ORDER_STATUS_LABELS[order.status] ?? '',
      amount: this.formatAmount(Number(order.finalAmount)),
    });

    await this.smsService.sendMessage(user.phone, message, {
      userId: order.userId,
      templateId: template.id,
      type: SmsMessageType.TRANSACTIONAL,
    });
  }
}
