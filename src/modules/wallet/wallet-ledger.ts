import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { Wallet } from './entities/wallet.entity';
import { WalletTransaction, WalletTransactionType } from './entities/wallet-transaction.entity';

/** Toman are whole numbers; decimals only come back from Postgres as strings. */
export const toman = (value: number | string | null | undefined) => Math.round(Number(value ?? 0));

export interface LedgerEntry {
  type: WalletTransactionType;
  /** Signed Toman. */
  amount: number;
  description: string;
  idempotencyKey: string;
  orderId?: string | null;
  reasonId?: string | null;
  createdById?: string | null;
  note?: string | null;
}

/**
 * Locks the customer's wallet row for the rest of the transaction. `create` makes the row first,
 * for a movement that adds money; without it a missing wallet is an error.
 */
export async function lockWallet(
  manager: EntityManager,
  userId: string,
  create = false,
): Promise<Wallet> {
  if (create) {
    await manager
      .createQueryBuilder()
      .insert()
      .into(Wallet)
      .values({ userId, balance: 0, held: 0 })
      .orIgnore()
      .execute();
  }
  const wallet = await manager.findOne(Wallet, {
    where: { userId },
    lock: { mode: 'pessimistic_write' },
  });
  if (!wallet) throw new Error(`wallet of user ${userId} is missing`);
  return wallet;
}

/**
 * Writes one ledger row and moves the balance (and `held`, for a capture) in a single update, so
 * the `balance >= held` check never sees a half-applied change. Returns false, changing nothing,
 * when the idempotency key was already used. The wallet must be locked by the caller.
 */
export async function postMovement(
  manager: EntityManager,
  wallet: Wallet,
  entry: LedgerEntry,
  heldDelta = 0,
): Promise<boolean> {
  const used = await manager.exists(WalletTransaction, {
    where: { idempotencyKey: entry.idempotencyKey },
  });
  if (used) return false;

  const balanceAfter = toman(wallet.balance) + entry.amount;
  const heldAfter = toman(wallet.held) + heldDelta;
  if (balanceAfter < heldAfter) {
    throw new BadRequestException('موجودی کیف پول کافی نیست');
  }
  await manager.insert(WalletTransaction, {
    ...entry,
    userId: wallet.userId,
    balanceAfter,
  });
  await manager.update(Wallet, wallet.userId, { balance: balanceAfter, held: heldAfter });
  wallet.balance = balanceAfter;
  wallet.held = heldAfter;
  return true;
}

/** Moves only `held` (a hold placed or given back); the balance is untouched. */
export async function moveHeld(manager: EntityManager, wallet: Wallet, delta: number): Promise<void> {
  const heldAfter = Math.max(0, toman(wallet.held) + delta);
  if (heldAfter > toman(wallet.balance)) {
    throw new BadRequestException('موجودی قابل استفاده‌ی کیف پول کافی نیست');
  }
  await manager.update(Wallet, wallet.userId, { held: heldAfter });
  wallet.held = heldAfter;
}
