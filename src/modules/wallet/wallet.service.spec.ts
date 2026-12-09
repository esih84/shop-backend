import { BadRequestException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { WalletService } from './wallet.service';
import { Wallet } from './entities/wallet.entity';
import { WalletTransaction, WalletTransactionType } from './entities/wallet-transaction.entity';
import { WalletHold, WalletHoldStatus } from './entities/wallet-hold.entity';
import { WalletReason, WalletReasonDirection } from './entities/wallet-reason.entity';
import { User } from '../users/entities/user.entity';
import type { SettingsService } from '../settings/settings.service';
import type { AuditLogService } from '../audit-log/audit-log.service';

/**
 * A tiny in-memory stand-in for the EntityManager calls the wallet makes. Rows are plain objects
 * per entity; `where` matches on equality. Enough to check the money arithmetic and idempotency.
 */
function memoryStore() {
  const tables = new Map<unknown, Record<string, unknown>[]>([
    [Wallet, []],
    [WalletTransaction, []],
    [WalletHold, []],
    [User, [{ id: 'u1', phone: '09120000000' }]],
    [
      WalletReason,
      [
        { id: 'r-credit', label: 'جبران تأخیر ارسال', direction: WalletReasonDirection.CREDIT, isActive: true },
        { id: 'r-debit', label: 'اصلاح خطای ثبت', direction: WalletReasonDirection.DEBIT, isActive: true },
        { id: 'r-off', label: 'قدیمی', direction: WalletReasonDirection.BOTH, isActive: false },
      ],
    ],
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
    insert: async (entity: unknown, values: Record<string, unknown>) => {
      tables.get(entity)!.push({ id: `id${++seq}`, createdAt: new Date(), ...values });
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
    createQueryBuilder: () => {
      let values: Record<string, unknown> = {};
      const qb = {
        insert: () => qb,
        into: () => qb,
        values: (v: Record<string, unknown>) => ((values = v), qb),
        orIgnore: () => qb,
        execute: async () => {
          const wallets = tables.get(Wallet)!;
          if (!wallets.some((w) => w.userId === values.userId)) wallets.push({ ...values });
        },
      };
      return qb;
    },
  } as unknown as EntityManager;

  const dataSource = {
    transaction: async (cb: (m: EntityManager) => Promise<unknown>) => cb(manager),
    getRepository: (entity: unknown) => ({
      findOne: async (opts: { where: Record<string, unknown> }) =>
        tables.get(entity)!.find((r) => matches(r, opts.where)) ?? null,
    }),
  } as unknown as DataSource;

  return { tables, manager, dataSource };
}

function setup(enabled = true) {
  const store = memoryStore();
  const settings = { getFlat: async () => ({ 'wallet.enabled': enabled }) } as unknown as SettingsService;
  const auditLog = { record: jest.fn() } as unknown as AuditLogService;
  // Only the read-back after `adjust` touches the repositories; it is not under test here.
  const repo = {
    findOne: jest.fn().mockResolvedValue(null),
    findAndCount: jest.fn().mockResolvedValue([[], 0]),
  };
  const service = new WalletService(
    repo as never,
    repo as never,
    store.dataSource,
    settings,
    auditLog,
  );
  const wallet = () => store.tables.get(Wallet)!.find((w) => w.userId === 'u1') as
    | { balance: number; held: number }
    | undefined;
  const ledger = () => store.tables.get(WalletTransaction)! as unknown as WalletTransaction[];
  const hold = (orderId: string) =>
    store.tables.get(WalletHold)!.find((h) => h.orderId === orderId) as unknown as WalletHold;
  return { service, store, wallet, ledger, hold };
}

const order = { userId: 'u1', orderId: 'o1', orderNumber: '1001' };

describe('WalletService', () => {
  it('holds nothing while the wallet is switched off', async () => {
    const { service, store } = setup(false);
    await service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-credit', amount: 50_000 });
    expect(await service.holdForOrder(store.manager, { ...order, amount: 30_000 })).toBe(0);
  });

  it('holds what the balance covers, once per order', async () => {
    const { service, store, wallet } = setup();
    await service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-credit', amount: 50_000 });

    expect(await service.holdForOrder(store.manager, { ...order, amount: 80_000 })).toBe(50_000);
    expect(wallet()).toMatchObject({ balance: 50_000, held: 50_000 });
    // A repeat for the same order returns the same hold instead of holding again.
    expect(await service.holdForOrder(store.manager, { ...order, amount: 80_000 })).toBe(50_000);
    // Nothing left for another order.
    expect(
      await service.holdForOrder(store.manager, { ...order, orderId: 'o2', amount: 10_000 }),
    ).toBe(0);
  });

  it('charges the hold on payment, exactly once', async () => {
    const { service, store, wallet, ledger, hold } = setup();
    await service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-credit', amount: 100_000 });
    await service.holdForOrder(store.manager, { ...order, amount: 40_000 });

    await service.captureForOrder(store.manager, order);
    await service.captureForOrder(store.manager, order);

    expect(wallet()).toMatchObject({ balance: 60_000, held: 0 });
    const payments = ledger().filter((t) => t.type === WalletTransactionType.ORDER_PAYMENT);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ amount: -40_000, balanceAfter: 60_000 });
    expect(hold('o1').status).toBe(WalletHoldStatus.CAPTURED);
  });

  it('refuses to confirm an order whose hold is gone', async () => {
    const { service, store } = setup();
    await expect(service.captureForOrder(store.manager, order)).rejects.toThrow(/missing/);
  });

  it('gives a cancelled order’s hold back', async () => {
    const { service, store, wallet, hold } = setup();
    await service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-credit', amount: 70_000 });
    await service.holdForOrder(store.manager, { ...order, amount: 70_000 });

    await service.releaseForOrder(store.manager, 'o1');
    await service.releaseForOrder(store.manager, 'o1');

    expect(wallet()).toMatchObject({ balance: 70_000, held: 0 });
    expect(hold('o1').status).toBe(WalletHoldStatus.RELEASED);
    await expect(service.captureForOrder(store.manager, order)).rejects.toThrow(/released/);
  });

  it('refunds an order once, creating the wallet if needed', async () => {
    const { service, store, wallet, ledger } = setup();
    await service.refundOrder(store.manager, { ...order, amount: 120_000 });
    await service.refundOrder(store.manager, { ...order, amount: 120_000 });

    expect(wallet()).toMatchObject({ balance: 120_000, held: 0 });
    expect(ledger().filter((t) => t.type === WalletTransactionType.ORDER_REFUND)).toHaveLength(1);
  });

  it('does not let an admin debit money that is held or missing', async () => {
    const { service, store, wallet } = setup();
    await service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-credit', amount: 50_000 });
    await service.holdForOrder(store.manager, { ...order, amount: 30_000 });

    await expect(
      service.adjust('u1', 'admin', { direction: 'debit', reasonId: 'r-debit', amount: 30_000 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.adjust('u1', 'admin', { direction: 'debit', reasonId: 'r-debit', amount: 20_000 });
    expect(wallet()).toMatchObject({ balance: 30_000, held: 30_000 });
  });

  it('treats a repeated admin request as one movement', async () => {
    const { service, wallet } = setup();
    const requestId = '7c9f2a3e-1111-4222-8333-944455556666';
    await service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-credit', amount: 10_000, requestId });
    await service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-credit', amount: 10_000, requestId });
    expect(wallet()).toMatchObject({ balance: 10_000 });
  });

  it('records the reason, and uses its label when no description is given', async () => {
    const { service, ledger } = setup();
    await service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-credit', amount: 15_000 });
    await service.adjust('u1', 'admin', {
      direction: 'credit',
      reasonId: 'r-credit',
      amount: 5_000,
      description: 'هدیه‌ی تولد',
    });
    expect(ledger().map((t) => [t.reasonId, t.description])).toEqual([
      ['r-credit', 'جبران تأخیر ارسال'],
      ['r-credit', 'هدیه‌ی تولد'],
    ]);
  });

  it('refuses a reason for the other direction, or one that is switched off', async () => {
    const { service, wallet } = setup();
    await expect(
      service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-debit', amount: 1_000 }),
    ).rejects.toThrow(/فقط برای کسر/);
    await expect(
      service.adjust('u1', 'admin', { direction: 'credit', reasonId: 'r-off', amount: 1_000 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(wallet()).toBeUndefined();
  });
});
