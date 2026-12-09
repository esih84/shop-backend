import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { InjectRepository } from "@nestjs/typeorm";
import { And, IsNull, LessThan, MoreThanOrEqual, Not, Repository } from "typeorm";
import { Payment, PaymentStatus } from "./entities/payment.entity";
import { InstallmentOutcome, PaymentService } from "./payment.service";
import { TorobPayService } from "./torobpay.service";
import { SnappPayService } from "./snapppay.service";
import {
  InstallmentGatewayClient,
  InstallmentRemoteStatus,
} from "./installment-gateway.client";

/**
 * How long an instalment attempt can still turn into money: 15 minutes to open the gateway, 10
 * to pay, 10 for us to verify. A little slack on top for clock drift and slow runs.
 */
const ACTIVE_WINDOW_MS = 45 * 60 * 1000;
/** Older attempts that are still PENDING here are closed after one last look at the gateway. */
const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000;
/** How far back a PAID payment that still owes settle is retried. */
const SETTLE_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The return URL is not enough on its own: a customer who pays and then closes the tab never
 * comes back, and the instalment gateways fail — and refund — a paid order that is not verified
 * within minutes. Every minute this job runs the same finalize step for each open attempt of
 * every switched-on gateway, and retries settle where the gateway needs it (SnappPay).
 */
@Injectable()
export class InstallmentReconcileService {
  private readonly logger = new Logger(InstallmentReconcileService.name);

  /** Overlap guard: a slow gateway must not let two runs work the same payments. */
  private running = false;

  private readonly clients: InstallmentGatewayClient[];

  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepo: Repository<Payment>,
    private readonly paymentService: PaymentService,
    torobPay: TorobPayService,
    snappPay: SnappPayService,
  ) {
    this.clients = [torobPay, snappPay];
  }

  @Cron(CronExpression.EVERY_MINUTE, { name: "reconcile_installment_payments" })
  async reconcile(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const client of this.clients) {
        try {
          await this.finalizeOpenAttempts(client);
          await this.closeExpiredAttempts(client);
          if (client.settleRequired) await this.retryOwedSettles(client);
        } catch (e) {
          this.logger.warn(
            `${client.gateway} reconcile failed: ${e instanceof Error ? e.message : e}`,
          );
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async finalizeOpenAttempts(client: InstallmentGatewayClient): Promise<void> {
    const open = await this.paymentRepo.find({
      where: {
        gateway: client.gateway,
        status: PaymentStatus.PENDING,
        authority: Not(IsNull()),
        createdAt: MoreThanOrEqual(new Date(Date.now() - ACTIVE_WINDOW_MS)),
      },
      order: { createdAt: "ASC" },
    });
    if (!open.length || !(await client.isAvailable())) return;

    for (const payment of open) {
      const outcome = await this.paymentService.finalizeInstallment(payment);
      if (outcome !== InstallmentOutcome.PENDING) {
        this.logger.log(`${client.gateway} payment ${payment.id} reconciled: ${outcome}`);
      }
    }
  }

  /**
   * Attempts past the window. One that the gateway still reports as verified is finalized (it
   * was paid and must not be lost); any other is marked FAILED so it leaves the open set.
   */
  private async closeExpiredAttempts(client: InstallmentGatewayClient): Promise<void> {
    const now = Date.now();
    const expired = await this.paymentRepo.find({
      where: {
        gateway: client.gateway,
        status: PaymentStatus.PENDING,
        createdAt: And(
          LessThan(new Date(now - ACTIVE_WINDOW_MS)),
          MoreThanOrEqual(new Date(now - GIVE_UP_AFTER_MS)),
        ),
      },
      take: 50,
    });
    if (expired.length && !(await client.isAvailable())) return;

    for (const payment of expired) {
      if (!payment.authority) {
        await this.paymentRepo.update(payment.id, { status: PaymentStatus.FAILED });
        continue;
      }
      const remote = await client.status(payment.authority).catch(() => null);
      if (!remote) continue;
      if (
        remote.status === InstallmentRemoteStatus.VERIFY ||
        remote.status === InstallmentRemoteStatus.SETTLE
      ) {
        const outcome = await this.paymentService.finalizeInstallment(payment);
        this.logger.warn(`late ${client.gateway} payment ${payment.id} reconciled: ${outcome}`);
        continue;
      }
      await this.paymentRepo.update(payment.id, { status: PaymentStatus.FAILED });
    }

    // Anything older than a day without an answer is closed without asking again.
    await this.paymentRepo.update(
      {
        gateway: client.gateway,
        status: PaymentStatus.PENDING,
        createdAt: LessThan(new Date(now - GIVE_UP_AFTER_MS)),
      },
      { status: PaymentStatus.FAILED },
    );
  }

  /** PAID payments whose settle has not been confirmed yet (a failed call right after verify). */
  private async retryOwedSettles(client: InstallmentGatewayClient): Promise<void> {
    const owed = await this.paymentRepo.find({
      where: {
        gateway: client.gateway,
        status: PaymentStatus.PAID,
        gatewaySettledAt: IsNull(),
        authority: Not(IsNull()),
        createdAt: MoreThanOrEqual(new Date(Date.now() - SETTLE_RETRY_WINDOW_MS)),
      },
      take: 50,
    });
    if (!owed.length || !(await client.isAvailable())) return;

    for (const payment of owed) {
      if (await this.paymentService.settleInstallment(payment)) {
        this.logger.log(`${client.gateway} payment ${payment.id} settled on retry`);
      }
    }
  }
}
