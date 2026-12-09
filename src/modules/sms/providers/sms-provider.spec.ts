import { OrderStatus } from '../../orders/entities/order.entity';
import {
  WITHDRAWAL_PAID_TEMPLATE,
  WITHDRAWAL_REJECTED_TEMPLATE,
} from '../../wallet/wallet-withdrawals.service';
import { PAYMENT_LINK_TEMPLATE, PURCHASE_PAID_TEMPLATE } from '../sms.service';
import { isSmsProviderKey, SMS_TEMPLATE_NAMES } from './sms-provider';

describe('SMS_TEMPLATE_NAMES', () => {
  it('lists exactly the template names the shop sends with', () => {
    const sent = [
      PURCHASE_PAID_TEMPLATE,
      PAYMENT_LINK_TEMPLATE,
      ...Object.values(OrderStatus),
      WITHDRAWAL_PAID_TEMPLATE,
      WITHDRAWAL_REJECTED_TEMPLATE,
    ];
    expect([...SMS_TEMPLATE_NAMES].sort()).toEqual([...sent].sort());
  });
});

describe('isSmsProviderKey', () => {
  it('accepts only the enum values', () => {
    expect(isSmsProviderKey('kavenegar')).toBe(true);
    expect(isSmsProviderKey('melipayamak')).toBe(true);
    expect(isSmsProviderKey('Kavenegar')).toBe(false);
    expect(isSmsProviderKey('')).toBe(false);
    expect(isSmsProviderKey(undefined)).toBe(false);
  });
});
