import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { WalletWithdrawalsService } from './wallet-withdrawals.service';
import { Wallet } from './entities/wallet.entity';
import { WalletTransaction, WalletTransactionType } from './entities/wallet-transaction.entity';
import { WalletWithdrawal, WalletWithdrawalStatus } from './entities/wallet-withdrawal.entity';
import { User } from '../users/entities/user.entity';
import { maskIban, normalizeIban } from './iban';
import type { SettingsService } from '../settings/settings.service';
import type { AuditLogService } from '../audit-log/audit-log.service';
import type { SmsService } from '../sms/sms.service';

const IBAN = 'IR490170000000001234567890';

describe('normalizeIban', () => {
  it('accepts the usual ways of typing it', () => {
    expect(normalizeIban(IBAN)).toBe(IBAN);
    expect(normalizeIban('ir49 0170 0000 0000 1234 5678 90')).toBe(IBAN);
    expect(normalizeIban('490170000000001234567890')).toBe(IBAN);
    expect(normalizeIban('IR۴۹۰۱۷۰۰۰۰۰۰۰۰۰۱۲۳۴۵۶۷۸۹۰')).toBe(IBAN);
  });

  it('rejects a wrong check digit or length', () => {
    expect(normalizeIban('IR480170000000001234567890')).toBeNull();
    expect(normalizeIban('IR49017000000000123456789')).toBeNull();
    expect(normalizeIban('DE89370400440532013000')).toBeNull();
  });

  it('masks all but the last four digits', () => {
    expect(maskIban(IBAN)).toBe('IR••••7890');
  });
});

/** In-memory stand-in for the EntityManager/repository calls the service makes. */
function setup(values: Record<string, unknown> = {}) {
  const tables = new Map<unknown, Record<string, unknown>[]>([
    [Wallet, [{ userId: 'u1', balance: 300_000, held: 0 }]],
    [WalletTransaction, []],
    [WalletWithdrawal, []],
    [User, [{ id: 'u1', phone: '09120000000' }]],
  ]);
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => row[k] === v);
  const keyOf = (entity: unknown) => (entity === Wallet ? 'userId' : 'id');
  let seq = 0;
  const manager = {
    findOne: async (entity: unknown, opts: { where: Record<string, unknown> }) =>
      tables.get(entity)!.find((r) => matches(r, opts.where)) ?? null,
    exists: async (entity: unknown, opts: { where: Record<string, unknown> }) =>
      tables.get(entity)!.some((r) => matches(r, opts.where)),
    create: (_entity: unknown, values: Record<string, unknown>) => ({ ...values }),
    save: async (row: Record<string, unknown>) => {
      const saved = {
        id: `w${++seq}`,
        status: WalletWithdrawalStatus.PENDING,
        createdAt: new Date(),
        ...row,
      };
      tables.get(WalletWithdrawal)!.push(saved);
      return saved;
    },
    insert: async (entity: unknown, values: Record<string, unknown>) => {
      tables.get(entity)!.push({ id: `t${++seq}`, ...values });
    },
    update: async (entity: unknown, id: string, patch: Record<string, unknown>) => {
      const row = tables.get(entity)!.find((r) => r[keyOf(entity)] === id);
      if (!row) throw new Error('row missing');
      if (entity === Wallet) {
        const next = { ...row, ...patch } as { balance: number; held: number };
        if (!(next.held >= 0 && next.balance >= next.held)) throw new Error('CHECK violated');
      }
      Object.assign(row, patch);
    },
  } as unknown as EntityManager;
  const dataSource = {
    transaction: async (cb: (m: EntityManager) => Promise<unknown>) => cb(manager),
    getRepository: (entity: unknown) => ({
      findOne: async (opts: { where: Record<string, unknown> }) =>
        tables.get(entity)!.find((r) => matches(r, opts.where)) ?? null,
    }),
  } as unknown as DataSource;
  const repo = {
    findOneByOrFail: async (where: Record<string, unknown>) =>
      tables.get(WalletWithdrawal)!.find((r) => matches(r, where)),
    find: async (opts: { where: Record<string, unknown> }) =>
      tables.get(WalletWithdrawal)!.filter((r) => matches(r, opts.where)),
    findOne: async (opts: { where: Record<string, unknown> }) => {
      const row = tables.get(WalletWithdrawal)!.find((r) => matches(r, opts.where));
      return row ? { ...row, user: { id: 'u1', phone: '09120000000' } } : null;
    },
  };
  const settings = {
    getFlat: async () => ({
      'wallet.enabled': true,
      'wallet.withdrawEnabled': true,
      'wallet.withdrawMin': 50_000,
      'wallet.withdrawSms': true,
      ...values,
    }),
  } as unknown as SettingsService;
  const sms = {
    formatAmountToken: (n: number) => String(n),
    sanitizeToken: (v: string) => v,
    sendTemplatedMessage: jest.fn().mockResolvedValue({}),
  };
  const service = new WalletWithdrawalsService(
    repo as never,
    dataSource,
    settings,
    { record: jest.fn() } as unknown as AuditLogService,
    sms as unknown as SmsService,
  );
  const wallet = () => tables.get(Wallet)![0] as { balance: number; held: number };
  const ledger = () => tables.get(WalletTransaction)! as unknown as WalletTransaction[];
  return { service, wallet, ledger, sms };
}

const input = { amount: 120_000, iban: IBAN, holderName: 'سارا نمونه' };

describe('WalletWithdrawalsService', () => {
  it('holds the amount of a new request', async () => {
    const { service, wallet } = setup();
    const w = await service.request('u1', input);
    expect(w).toMatchObject({ amount: 120_000, iban: IBAN, status: 'pending' });
    expect(wallet()).toMatchObject({ balance: 300_000, held: 120_000 });
  });

  it('refuses while switched off, below the minimum, a bad IBAN or a second pending one', async () => {
    await expect(setup({ 'wallet.withdrawEnabled': false }).service.request('u1', input)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const { service } = setup();
    await expect(service.request('u1', { ...input, amount: 10_000 })).rejects.toThrow(/حداقل/);
    await expect(service.request('u1', { ...input, iban: 'IR00123' })).rejects.toThrow(/شبا/);
    await service.request('u1', input);
    await expect(service.request('u1', input)).rejects.toThrow(/در انتظار/);
  });

  it('refuses more than the spendable balance', async () => {
    const { service } = setup();
    await expect(service.request('u1', { ...input, amount: 400_000 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('pays once: the money leaves the balance and the hold is cleared', async () => {
    const { service, wallet, ledger, sms } = setup();
    const w = await service.request('u1', input);
    await service.markPaid(w.id, 'admin', 'TRK-123');
    await expect(service.markPaid(w.id, 'admin', 'TRK-123')).rejects.toThrow(/قبلاً/);

    expect(wallet()).toMatchObject({ balance: 180_000, held: 0 });
    expect(ledger()).toHaveLength(1);
    expect(ledger()[0]).toMatchObject({ type: WalletTransactionType.WITHDRAWAL, amount: -120_000 });
    await new Promise((r) => setImmediate(r));
    expect(sms.sendTemplatedMessage).toHaveBeenCalledWith(
      '09120000000',
      'wallet_withdrawal_paid',
      expect.objectContaining({ token: '120000', token2: 'TRK-123' }),
      expect.anything(),
    );
  });

  it('gives the hold back on reject or cancel', async () => {
    const a = setup();
    const w1 = await a.service.request('u1', input);
    await a.service.reject(w1.id, 'admin', 'نام صاحب حساب با شبا نمی‌خواند');
    expect(a.wallet()).toMatchObject({ balance: 300_000, held: 0 });

    const b = setup();
    const w2 = await b.service.request('u1', input);
    await b.service.cancel('u1', w2.id);
    expect(b.wallet()).toMatchObject({ balance: 300_000, held: 0 });
    await expect(b.service.cancel('u1', w2.id)).rejects.toThrow(/لغو نیست/);
  });

  it('sends no SMS while its switch is off', async () => {
    const { service, sms } = setup({ 'wallet.withdrawSms': false });
    const w = await service.request('u1', input);
    await service.markPaid(w.id, 'admin', 'TRK-9');
    await new Promise((r) => setImmediate(r));
    expect(sms.sendTemplatedMessage).not.toHaveBeenCalled();
  });
});
