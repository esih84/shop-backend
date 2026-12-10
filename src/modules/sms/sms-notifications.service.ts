import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { Pet } from '../pets/entities/pet.entity';
import { User } from '../users/entities/user.entity';
import {
  LookupTokens,
  ORDER_EDITED_TEMPLATE,
  PAYMENT_LINK_TEMPLATE,
  SmsService,
} from './sms.service';
import {
  SmsEvent,
  SmsTemplate,
  TokenField,
} from './entities/sms-template.entity';
import { SmsMessageType } from './entities/sms-message.entity';

/** Persian label of the order status for the SMS body. */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  [OrderStatus.AWAITING_PAYMENT]: 'در انتظار پرداخت',
  [OrderStatus.PAID]: 'پرداخت‌شده',
  [OrderStatus.PROCESSING]: 'در حال آماده‌سازی',
  [OrderStatus.PACKED]: 'بسته‌بندی شد',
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

  /** Resolve a mapped token field to its raw value for a given order/user/pet. */
  private resolveField(
    field: TokenField,
    ctx: {
      order: Order;
      user: User;
      petName?: string;
      /** Only set when sending a payment link. */
      paymentCode?: string;
    },
  ): string {
    switch (field) {
      case TokenField.FIRST_NAME:
        return ctx.user.firstName ?? '';
      case TokenField.FULL_NAME:
        return [ctx.user.firstName, ctx.user.lastName]
          .filter(Boolean)
          .join(' ');
      case TokenField.PET_NAME:
        return ctx.petName ?? '';
      case TokenField.ORDER_NUMBER:
        return ctx.order.orderNumber ?? '';
      case TokenField.AMOUNT:
        return this.smsService.formatAmountToken(Number(ctx.order.finalAmount));
      case TokenField.STATUS_LABEL:
        return ORDER_STATUS_LABELS[ctx.order.status] ?? '';
      case TokenField.PAYMENT_CODE:
        return ctx.paymentCode ?? '';
      default:
        return '';
    }
  }

  /** Build Lookup tokens from the template's configurable field→slot map. */
  private buildOrderTokens(
    template: SmsTemplate,
    order: Order,
    user: User,
    petName?: string,
    paymentCode?: string,
  ): LookupTokens {
    return this.smsService.buildTokensFromMap(template.tokenMap, (field) =>
      this.resolveField(field, { order, user, petName, paymentCode }),
    );
  }

  /** Readable text stored in the message log (Kavenegar holds the real body). */
  private logBodyFor(
    template: SmsTemplate,
    order: Order,
    petName?: string,
  ): string {
    if (template.body) {
      return this.smsService.renderTemplate(template.body, {
        name: order.user?.firstName ?? '',
        pet: petName ?? '',
        orderNumber: order.orderNumber ?? '',
        status: ORDER_STATUS_LABELS[order.status] ?? '',
        amount: this.formatAmount(Number(order.finalAmount)),
      });
    }
    return `${ORDER_STATUS_LABELS[order.status] ?? ''} — سفارش ${order.orderNumber ?? ''}`.trim();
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
    // Kavenegar template name is the order status value (processing/shipped/...).
    await this.smsService.sendTemplatedMessage(
      user.phone,
      order.status,
      this.buildOrderTokens(template, order, user, petName),
      {
        userId: order.userId,
        templateId: template.id,
        type: SmsMessageType.TRANSACTIONAL,
        logBody: this.logBodyFor(template, order, petName),
      },
    );
  }

  /**
   * Texts the customer the payment link of an order an admin placed for them.
   *
   * Only the link code travels as a token: a Lookup token cannot hold a URL, so the address
   * around it (`petmeal.ir/p/…`) belongs to the approved Kavenegar template. Returns whether a
   * message was actually sent — unlike a status SMS, the admin is waiting on the answer and has
   * to be told when no active template exists.
   */
  async sendPaymentLink(order: Order, paymentCode: string): Promise<boolean> {
    const template = await this.smsService.findActiveTemplate(
      SmsEvent.PAYMENT_LINK,
    );
    if (!template) return false;

    const user = order.user;
    if (!user?.phone) return false;

    const petName = await this.firstPetName(order.userId);
    await this.smsService.sendTemplatedMessage(
      user.phone,
      PAYMENT_LINK_TEMPLATE,
      this.buildOrderTokens(template, order, user, petName, paymentCode),
      {
        userId: order.userId,
        templateId: template.id,
        type: SmsMessageType.TRANSACTIONAL,
        logBody: `لینک پرداخت سفارش ${order.orderNumber ?? ''} — کد ${paymentCode}`,
      },
    );
    return true;
  }

  /**
   * Tells the customer the shop changed their order. `paymentCode` is the link code when the
   * edit left something to pay; a template that maps the payment-code slot then carries it.
   * Safe like the status SMS: without an active template it does nothing.
   */
  async sendOrderEdited(order: Order, paymentCode?: string): Promise<void> {
    const template = await this.smsService.findActiveTemplate(
      SmsEvent.ORDER_EDITED,
    );
    if (!template) return;

    const user = order.user;
    if (!user?.phone) return;

    const petName = await this.firstPetName(order.userId);
    await this.smsService.sendTemplatedMessage(
      user.phone,
      ORDER_EDITED_TEMPLATE,
      this.buildOrderTokens(template, order, user, petName, paymentCode),
      {
        userId: order.userId,
        templateId: template.id,
        type: SmsMessageType.TRANSACTIONAL,
        logBody: `ویرایش سفارش ${order.orderNumber ?? ''}`.trim(),
      },
    );
  }
}
