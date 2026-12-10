import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import type { WalletOrderRef, WalletPort } from '../../common/contracts/wallet.contract';
import { SettingsService } from '../settings/settings.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { User } from '../users/entities/user.entity';
import { Wallet } from './entities/wallet.entity';
import { WalletTransaction, WalletTransactionType } from './entities/wallet-transaction.entity';
import { WalletHold, WalletHoldStatus } from './entities/wallet-hold.entity';
import { WalletReason, WalletReasonDirection } from './entities/wallet-reason.entity';
import { lockWallet, postMovement, toman } from './wallet-ledger';


export interface WalletAdjustInput {
  direction: 'credit' | 'debit';
  amount: number;
  /** Why the money moves; an active reason allowed for this direction. */
  reasonId: string;
  /** What the customer reads in their history; the reason's label when empty. */
  description?: string;
  /** Internal note, panel only. */
  note?: string;
  /** Generated once per dialog in the panel, so a double click is one movement. */
  requestId?: string;
}

export interface WalletMovement {
  id: string;
  type: WalletTransactionType;
  /** Only on admin reads, for manual movements. */
  reason?: { id: string; label: string } | null;
  amount: number;
  balanceAfter: number;
  description: string;
  orderId: string | null;
  createdAt: Date;
}

@Injectable()
export class WalletService implements WalletPort {
  constructor(
    @InjectRepository(Wallet) private readonly walletRepo: Repository<Wallet>,
    @InjectRepository(WalletTransaction) private readonly txRepo: Repository<WalletTransaction>,
    private readonly dataSource: DataSource,
    private readonly settings: SettingsService,
    private readonly auditLog: AuditLogService,
  ) {}

  /** The panel's master switch (`wallet.enabled`); off by default. */
  async isEnabled(): Promise<boolean> {
    const values = await this.settings.getFlat();
    return values['wallet.enabled'] === true;
  }

  // ------------------------------------------------------------------ port (order flow)

  async holdForOrder(
    manager: EntityManager,
    input: WalletOrderRef & { amount: number },
  ): Promise<number> {
    const wanted = Math.floor(Number(input.amount));
    if (!(wanted > 0) || !(await this.isEnabled())) return 0;

    const existing = await manager.findOne(WalletHold, { where: { orderId: input.orderId } });
    if (existing) return existing.status === WalletHoldStatus.ACTIVE ? toman(existing.amount) : 0;

    // No row means no money yet; nothing to lock or create.
    const wallet = await manager.findOne(Wallet, {
      where: { userId: input.userId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!wallet) return 0;

    const take = Math.min(toman(wallet.balance) - toman(wallet.held), wanted);
    if (take <= 0) return 0;

    await manager.insert(WalletHold, {
      userId: input.userId,
      orderId: input.orderId,
      amount: take,
      status: WalletHoldStatus.ACTIVE,
    });
    await manager.update(Wallet, wallet.userId, { held: toman(wallet.held) + take });
    return take;
  }

  async captureForOrder(manager: EntityManager, input: WalletOrderRef): Promise<void> {
    const hold = await manager.findOne(WalletHold, {
      where: { orderId: input.orderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (hold?.status === WalletHoldStatus.CAPTURED) return;
    // The order was priced with this money off; confirming it without the hold would give it away.
    if (!hold || hold.status !== WalletHoldStatus.ACTIVE) {
      throw new Error(`wallet hold for order ${input.orderId} is ${hold?.status ?? 'missing'}`);
    }

    const wallet = await lockWallet(manager, hold.userId);
    const amount = toman(hold.amount);
    await postMovement(
      manager,
      wallet,
      {
        type: WalletTransactionType.ORDER_PAYMENT,
        amount: -amount,
        description: `پرداخت سفارش ${input.orderNumber ?? ''}`.trim(),
        idempotencyKey: `order:${input.orderId}:pay`,
        orderId: input.orderId,
      },
      -amount,
    );
    await manager.update(WalletHold, hold.id, { status: WalletHoldStatus.CAPTURED });
  }

  async releaseForOrder(manager: EntityManager, orderId: string): Promise<void> {
    const hold = await manager.findOne(WalletHold, {
      where: { orderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!hold || hold.status !== WalletHoldStatus.ACTIVE) return;

    const wallet = await lockWallet(manager, hold.userId);
    await manager.update(Wallet, wallet.userId, {
      held: Math.max(0, toman(wallet.held) - toman(hold.amount)),
    });
    await manager.update(WalletHold, hold.id, { status: WalletHoldStatus.RELEASED });
  }

  async refundOrder(
    manager: EntityManager,
    input: WalletOrderRef & { amount: number },
  ): Promise<void> {
    const amount = toman(input.amount);
    if (amount <= 0) return;
    const wallet = await lockWallet(manager, input.userId, true);
    await postMovement(manager, wallet, {
      type: WalletTransactionType.ORDER_REFUND,
      amount,
      description: `برگشت وجه سفارش ${input.orderNumber ?? ''}`.trim(),
      idempotencyKey: `order:${input.orderId}:refund`,
      orderId: input.orderId,
    });
  }

  async shrinkHoldForOrder(manager: EntityManager, orderId: string, maxAmount: number): Promise<number> {
    const hold = await manager.findOne(WalletHold, {
      where: { orderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!hold || hold.status !== WalletHoldStatus.ACTIVE) return 0;
    const current = toman(hold.amount);
    const target = Math.max(0, Math.min(current, toman(maxAmount)));
    if (target === current) return current;

    const wallet = await lockWallet(manager, hold.userId);
    await manager.update(Wallet, wallet.userId, {
      held: Math.max(0, toman(wallet.held) - (current - target)),
    });
    // A hold shrunk to nothing is a released one: capturing it later would charge 0 for nothing.
    await manager.update(
      WalletHold,
      hold.id,
      target > 0 ? { amount: target } : { amount: 0, status: WalletHoldStatus.RELEASED },
    );
    return target;
  }

  async refundOrderEdit(
    manager: EntityManager,
    input: WalletOrderRef & { amount: number; revisionId: string },
  ): Promise<void> {
    const amount = toman(input.amount);
    if (amount <= 0) return;
    const wallet = await lockWallet(manager, input.userId, true);
    await postMovement(manager, wallet, {
      type: WalletTransactionType.ORDER_REFUND,
      amount,
      description: `برگشت مابه‌التفاوت ویرایش سفارش ${input.orderNumber ?? ''}`.trim(),
      idempotencyKey: `order:${input.orderId}:edit:${input.revisionId}`,
      orderId: input.orderId,
    });
  }

  // ------------------------------------------------------------------ admin

  /** A manual credit or debit from the panel. Works while the wallet is off, so balances can be prepared. */
  async adjust(userId: string, adminId: string | undefined, input: WalletAdjustInput) {
    const amount = toman(input.amount);
    if (!(amount > 0)) throw new BadRequestException('مبلغ باید بیشتر از صفر باشد');
    const user = await this.dataSource.getRepository(User).findOne({
      where: { id: userId },
      select: { id: true, phone: true, firstName: true, lastName: true },
    });
    if (!user) throw new NotFoundException('کاربر یافت نشد');

    const credit = input.direction === 'credit';
    const reason = await this.dataSource
      .getRepository(WalletReason)
      .findOne({ where: { id: input.reasonId } });
    if (!reason || !reason.isActive) {
      throw new BadRequestException('نوع تراکنش انتخاب‌شده معتبر یا فعال نیست');
    }
    const allowed =
      reason.direction === WalletReasonDirection.BOTH ||
      reason.direction === (credit ? WalletReasonDirection.CREDIT : WalletReasonDirection.DEBIT);
    if (!allowed) {
      throw new BadRequestException(
        credit ? 'این نوع تراکنش فقط برای کسر است' : 'این نوع تراکنش فقط برای افزایش است',
      );
    }
    const description = input.description?.trim() || reason.label;

    const result = await this.dataSource.transaction(async (manager) => {
      const wallet = await lockWallet(manager, userId, true);
      if (!credit && toman(wallet.balance) - toman(wallet.held) < amount) {
        throw new BadRequestException('موجودی قابل استفاده‌ی کیف پول کافی نیست');
      }
      const posted = await postMovement(manager, wallet, {
        type: credit ? WalletTransactionType.ADMIN_CREDIT : WalletTransactionType.ADMIN_DEBIT,
        amount: credit ? amount : -amount,
        description,
        idempotencyKey: `admin:${input.requestId ?? randomUUID()}`,
        reasonId: reason.id,
        createdById: adminId ?? null,
        note: input.note?.trim() || null,
      });
      return { posted, balance: toman(wallet.balance) };
    });

    if (result.posted) {
      this.auditLog.record({
        action: credit ? 'wallet.credit' : 'wallet.debit',
        entityType: 'wallet',
        entityId: userId,
        entityLabel: user.phone,
        changes: { amount: { from: null, to: credit ? amount : -amount } },
        meta: { reason: reason.label, description, note: input.note?.trim() || null },
      });
    }
    return this.getAdminDetail(userId);
  }

  /** Wallets with money in them (or held), largest first, with the customer and the shop's total liability. */
  async listForAdmin(query: { search?: string; page?: number; limit?: number }) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const qb = this.walletRepo
      .createQueryBuilder('w')
      .innerJoin('w.user', 'u')
      .select(['w.userId', 'w.balance', 'w.held', 'w.updatedAt'])
      .addSelect(['u.id', 'u.phone', 'u.firstName', 'u.lastName'])
      .where('(w.balance > 0 OR w.held > 0)');
    const search = query.search?.trim();
    if (search) {
      qb.andWhere(
        "(u.phone LIKE :q OR COALESCE(u.firstName, '') || ' ' || COALESCE(u.lastName, '') ILIKE :q)",
        { q: `%${search}%` },
      );
    }
    const [rows, total] = await qb
      .orderBy('w.balance', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const totals = await this.walletRepo
      .createQueryBuilder('w')
      .select('COALESCE(SUM(w.balance), 0)', 'balance')
      .addSelect('COALESCE(SUM(w.held), 0)', 'held')
      .addSelect('COUNT(*) FILTER (WHERE w.balance > 0)', 'wallets')
      .getRawOne<{ balance: string; held: string; wallets: string }>();

    return {
      data: rows.map((w) => ({
        userId: w.userId,
        phone: w.user.phone,
        firstName: w.user.firstName ?? null,
        lastName: w.user.lastName ?? null,
        balance: toman(w.balance),
        held: toman(w.held),
        updatedAt: w.updatedAt,
      })),
      total,
      page,
      limit,
      totals: {
        balance: toman(totals?.balance),
        held: toman(totals?.held),
        wallets: Number(totals?.wallets ?? 0),
      },
    };
  }

  async getAdminDetail(userId: string, page = 1, limit = 30) {
    const user = await this.dataSource.getRepository(User).findOne({
      where: { id: userId },
      select: { id: true, phone: true, firstName: true, lastName: true },
    });
    if (!user) throw new NotFoundException('کاربر یافت نشد');
    const [summary, history] = await Promise.all([
      this.balances(userId),
      this.history(userId, page, limit, true),
    ]);
    return { user, ...summary, transactions: history };
  }

  // ------------------------------------------------------------------ customer

  async getMine(userId: string, page = 1, limit = 20) {
    const enabled = await this.isEnabled();
    if (!enabled) return { enabled, balance: 0, held: 0, available: 0, transactions: null };
    const [summary, history] = await Promise.all([
      this.balances(userId),
      this.history(userId, page, limit, false),
    ]);
    return { enabled, ...summary, transactions: history };
  }

  // ------------------------------------------------------------------ internals

  private async balances(userId: string) {
    const wallet = await this.walletRepo.findOne({ where: { userId } });
    const balance = toman(wallet?.balance);
    const held = toman(wallet?.held);
    return { balance, held, available: balance - held };
  }

  private async history(userId: string, page: number, limit: number, forAdmin: boolean) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const [rows, total] = await this.txRepo.findAndCount({
      where: { userId },
      relations: forAdmin ? { reason: true } : undefined,
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
    const data = rows.map((row) => {
      const movement: WalletMovement & { note?: string | null; createdById?: string | null } = {
        id: row.id,
        type: row.type,
        amount: toman(row.amount),
        balanceAfter: toman(row.balanceAfter),
        description: row.description,
        orderId: row.orderId ?? null,
        createdAt: row.createdAt,
      };
      // The internal note and the admin stay in the panel.
      if (forAdmin) {
        movement.reason = row.reason ? { id: row.reason.id, label: row.reason.label } : null;
        movement.note = row.note ?? null;
        movement.createdById = row.createdById ?? null;
      }
      return movement;
    });
    return { data, total, page: safePage, limit: safeLimit };
  }
}
