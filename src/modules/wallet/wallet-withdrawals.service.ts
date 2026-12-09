import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { SettingsService } from '../settings/settings.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { SmsService } from '../sms/sms.service';
import { SmsMessageType } from '../sms/entities/sms-message.entity';
import { User } from '../users/entities/user.entity';
import { Wallet } from './entities/wallet.entity';
import { WalletTransactionType } from './entities/wallet-transaction.entity';
import { WalletWithdrawal, WalletWithdrawalStatus } from './entities/wallet-withdrawal.entity';
import { lockWallet, moveHeld, postMovement, toman } from './wallet-ledger';
import { maskIban, normalizeIban } from './iban';

/** Kavenegar Lookup template names; they must exist (approved) in the Kavenegar panel. */
export const WITHDRAWAL_PAID_TEMPLATE = 'wallet_withdrawal_paid';
export const WITHDRAWAL_REJECTED_TEMPLATE = 'wallet_withdrawal_rejected';

export interface WithdrawalRequestInput {
  amount: number;
  iban: string;
  holderName: string;
}

@Injectable()
export class WalletWithdrawalsService {
  private readonly logger = new Logger(WalletWithdrawalsService.name);

  constructor(
    @InjectRepository(WalletWithdrawal) private readonly repo: Repository<WalletWithdrawal>,
    private readonly dataSource: DataSource,
    private readonly settings: SettingsService,
    private readonly auditLog: AuditLogService,
    private readonly sms: SmsService,
  ) {}

  // ------------------------------------------------------------------ customer

  /** Places the request and holds its amount, so it cannot also be spent at checkout. */
  async request(userId: string, input: WithdrawalRequestInput) {
    const values = await this.settings.getFlat();
    if (values['wallet.enabled'] !== true || values['wallet.withdrawEnabled'] !== true) {
      throw new ForbiddenException('برداشت از کیف پول در حال حاضر فعال نیست');
    }
    const amount = toman(input.amount);
    const min = toman(values['wallet.withdrawMin'] as number);
    if (amount < Math.max(1, min)) {
      throw new BadRequestException(
        `حداقل مبلغ برداشت ${min.toLocaleString('fa-IR')} تومان است`,
      );
    }
    const iban = normalizeIban(input.iban);
    if (!iban) throw new BadRequestException('شماره‌ی شبا معتبر نیست؛ IR و ۲۴ رقم');
    const holderName = input.holderName.trim().replace(/\s+/g, ' ');
    if (holderName.length < 3) throw new BadRequestException('نام صاحب حساب را کامل وارد کنید');

    const id = await this.dataSource.transaction(async (manager) => {
      const wallet = await manager.findOne(Wallet, {
        where: { userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!wallet || toman(wallet.balance) - toman(wallet.held) < amount) {
        throw new BadRequestException('موجودی قابل برداشت کیف پول کافی نیست');
      }
      const pending = await manager.exists(WalletWithdrawal, {
        where: { userId, status: WalletWithdrawalStatus.PENDING },
      });
      if (pending) {
        throw new BadRequestException(
          'یک درخواست برداشت در انتظار بررسی دارید؛ بعد از واریز یا لغو آن درخواست تازه بدهید',
        );
      }
      const saved = await manager.save(
        manager.create(WalletWithdrawal, { userId, amount, iban, holderName }),
      );
      await moveHeld(manager, wallet, amount);
      return saved.id;
    });
    return this.publicView(await this.repo.findOneByOrFail({ id }));
  }

  /** The customer's latest requests, newest first. */
  async mine(userId: string) {
    const rows = await this.repo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: 10,
    });
    return rows.map((w) => this.publicView(w));
  }

  /** Withdraws a request that is still pending; its amount is spendable again. */
  async cancel(userId: string, id: string) {
    await this.dataSource.transaction(async (manager) => {
      const w = await manager.findOne(WalletWithdrawal, {
        where: { id, userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!w) throw new NotFoundException('درخواست برداشت یافت نشد');
      if (w.status !== WalletWithdrawalStatus.PENDING) {
        throw new BadRequestException('این درخواست دیگر قابل لغو نیست');
      }
      const wallet = await lockWallet(manager, userId);
      await moveHeld(manager, wallet, -toman(w.amount));
      await manager.update(WalletWithdrawal, w.id, { status: WalletWithdrawalStatus.CANCELLED });
    });
    return this.mine(userId);
  }

  // ------------------------------------------------------------------ admin

  async listForAdmin(query: { status?: WalletWithdrawalStatus; page?: number; limit?: number }) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const qb = this.repo
      .createQueryBuilder('w')
      .innerJoin('w.user', 'u')
      .addSelect(['u.id', 'u.phone', 'u.firstName', 'u.lastName']);
    if (query.status) qb.where('w.status = :status', { status: query.status });
    const [rows, total] = await qb
      // The queue reads oldest first: whoever asked first is paid first.
      .orderBy('w.createdAt', query.status === WalletWithdrawalStatus.PENDING ? 'ASC' : 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const counts = await this.repo
      .createQueryBuilder('w')
      .select('w.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(w.amount), 0)', 'amount')
      .groupBy('w.status')
      .getRawMany<{ status: WalletWithdrawalStatus; count: string; amount: string }>();

    return {
      data: rows.map((w) => ({
        ...this.publicView(w),
        user: {
          id: w.user.id,
          phone: w.user.phone,
          firstName: w.user.firstName ?? null,
          lastName: w.user.lastName ?? null,
        },
      })),
      total,
      page,
      limit,
      pending: {
        count: Number(counts.find((c) => c.status === WalletWithdrawalStatus.PENDING)?.count ?? 0),
        amount: toman(counts.find((c) => c.status === WalletWithdrawalStatus.PENDING)?.amount),
      },
    };
  }

  /** The money was transferred: it leaves the balance, with the bank's tracking code on record. */
  async markPaid(id: string, adminId: string | undefined, trackingCode: string) {
    const code = trackingCode.trim();
    if (!code) throw new BadRequestException('کد پیگیری واریز را وارد کنید');
    const w = await this.dataSource.transaction(async (manager) => {
      const row = await this.lockPending(manager, id);
      const wallet = await lockWallet(manager, row.userId);
      const amount = toman(row.amount);
      await postMovement(
        manager,
        wallet,
        {
          type: WalletTransactionType.WITHDRAWAL,
          amount: -amount,
          description: `برداشت به حساب ${maskIban(row.iban)}`,
          idempotencyKey: `withdrawal:${row.id}`,
          createdById: adminId ?? null,
          note: `کد پیگیری: ${code}`,
        },
        -amount,
      );
      await manager.update(WalletWithdrawal, row.id, {
        status: WalletWithdrawalStatus.PAID,
        trackingCode: code,
        processedById: adminId ?? null,
        processedAt: new Date(),
      });
      return { ...row, trackingCode: code };
    });
    this.auditLog.record({
      action: 'wallet.withdrawal_paid',
      entityType: 'wallet',
      entityId: w.userId,
      entityLabel: maskIban(w.iban),
      changes: { amount: { from: null, to: -toman(w.amount) } },
      meta: { withdrawalId: w.id, trackingCode: code },
    });
    void this.notify(w.userId, WITHDRAWAL_PAID_TEMPLATE, {
      token: this.sms.formatAmountToken(toman(w.amount)),
      token2: this.sms.sanitizeToken(code),
    }, `برداشت ${toman(w.amount)} تومان واریز شد — پیگیری ${code}`);
    return this.findOneForAdmin(id);
  }

  /** Refused: the hold goes back and the customer is told why. */
  async reject(id: string, adminId: string | undefined, reason: string) {
    const why = reason.trim();
    if (why.length < 3) throw new BadRequestException('دلیل رد درخواست را بنویسید');
    const w = await this.dataSource.transaction(async (manager) => {
      const row = await this.lockPending(manager, id);
      const wallet = await lockWallet(manager, row.userId);
      await moveHeld(manager, wallet, -toman(row.amount));
      await manager.update(WalletWithdrawal, row.id, {
        status: WalletWithdrawalStatus.REJECTED,
        rejectReason: why,
        processedById: adminId ?? null,
        processedAt: new Date(),
      });
      return row;
    });
    this.auditLog.record({
      action: 'wallet.withdrawal_rejected',
      entityType: 'wallet',
      entityId: w.userId,
      entityLabel: maskIban(w.iban),
      meta: { withdrawalId: w.id, amount: toman(w.amount), reason: why },
    });
    void this.notify(w.userId, WITHDRAWAL_REJECTED_TEMPLATE, {
      token: this.sms.formatAmountToken(toman(w.amount)),
      // Kavenegar's token20 takes at most 8 spaces; the full reason stays on the customer's page.
      token20: this.sms.sanitizeToken(why, true).split(' ').slice(0, 9).join(' '),
    }, `درخواست برداشت ${toman(w.amount)} تومان رد شد — ${why}`);
    return this.findOneForAdmin(id);
  }

  // ------------------------------------------------------------------ internals

  private async findOneForAdmin(id: string) {
    const w = await this.repo.findOne({ where: { id }, relations: { user: true } });
    if (!w) throw new NotFoundException('درخواست برداشت یافت نشد');
    return {
      ...this.publicView(w),
      user: {
        id: w.user.id,
        phone: w.user.phone,
        firstName: w.user.firstName ?? null,
        lastName: w.user.lastName ?? null,
      },
    };
  }

  private async lockPending(manager: EntityManager, id: string) {
    const row = await manager.findOne(WalletWithdrawal, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!row) throw new NotFoundException('درخواست برداشت یافت نشد');
    if (row.status !== WalletWithdrawalStatus.PENDING) {
      throw new BadRequestException('این درخواست قبلاً بررسی شده است');
    }
    return row;
  }

  private publicView(w: WalletWithdrawal) {
    return {
      id: w.id,
      amount: toman(w.amount),
      iban: w.iban,
      holderName: w.holderName,
      status: w.status,
      trackingCode: w.trackingCode ?? null,
      rejectReason: w.rejectReason ?? null,
      processedAt: w.processedAt ?? null,
      createdAt: w.createdAt,
    };
  }

  /**
   * The customer's SMS, only while `wallet.withdrawSms` is on (its Kavenegar templates must exist).
   * Fire-and-forget: a failed SMS never undoes a transfer that already happened.
   */
  private async notify(
    userId: string,
    template: string,
    tokens: Record<string, string>,
    logBody: string,
  ): Promise<void> {
    try {
      const values = await this.settings.getFlat();
      if (values['wallet.withdrawSms'] !== true) return;
      const user = await this.dataSource
        .getRepository(User)
        .findOne({ where: { id: userId }, select: { id: true, phone: true } });
      const phone = user?.phone;
      if (!phone) return;
      await this.sms.sendTemplatedMessage(phone, template, tokens, {
        userId,
        type: SmsMessageType.TRANSACTIONAL,
        logBody,
      });
    } catch (e) {
      this.logger.warn(`withdrawal SMS (${template}) failed: ${e}`);
    }
  }
}
