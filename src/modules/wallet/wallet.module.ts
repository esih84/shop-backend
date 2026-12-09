import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WALLET_PORT } from '../../common/contracts/wallet.contract';
import { SettingsModule } from '../settings/settings.module';
import { SmsModule } from '../sms/sms.module';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';
import { Wallet } from './entities/wallet.entity';
import { WalletTransaction } from './entities/wallet-transaction.entity';
import { WalletHold } from './entities/wallet-hold.entity';
import { WalletReason } from './entities/wallet-reason.entity';
import { WalletReasonsService } from './wallet-reasons.service';
import { WalletWithdrawalsService } from './wallet-withdrawals.service';
import { WalletWithdrawal } from './entities/wallet-withdrawal.entity';

/**
 * The customer wallet: store credit from refunds and the shop's own credits, spent at checkout.
 * Other modules reach it only through `WALLET_PORT` (see `common/contracts/wallet.contract.ts`).
 * It is switched on per site with `wallet.enabled` in the panel, off by default.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Wallet, WalletTransaction, WalletHold, WalletReason, WalletWithdrawal]),
    SettingsModule,
    // Only for the withdrawal SMS (Kavenegar Lookup).
    SmsModule,
  ],
  controllers: [WalletController],
  providers: [
    WalletService,
    WalletReasonsService,
    WalletWithdrawalsService,
    { provide: WALLET_PORT, useExisting: WalletService },
  ],
  exports: [WALLET_PORT],
})
export class WalletModule {}
