import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { WalletReasonDirection } from '../entities/wallet-reason.entity';
import { WalletWithdrawalStatus } from '../entities/wallet-withdrawal.entity';

export class WalletAdjustDto {
  @ApiProperty({ enum: ['credit', 'debit'] })
  @IsIn(['credit', 'debit'])
  direction: 'credit' | 'debit';

  /** Toman. */
  @ApiProperty({ example: 150000 })
  @Type(() => Number)
  @IsInt({ message: 'مبلغ باید عدد صحیح (تومان) باشد' })
  @Min(1, { message: 'مبلغ باید بیشتر از صفر باشد' })
  @Max(1_000_000_000)
  amount: number;

  /** One of the panel's transaction types; must allow this direction. */
  @ApiProperty()
  @IsUUID('4', { message: 'نوع تراکنش را انتخاب کنید' })
  reasonId: string;

  /** Shown to the customer in their wallet history; the reason's label when empty. */
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'شرح حداکثر ۲۰۰ نویسه است' })
  description?: string;

  /** Internal, panel only. */
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class WalletListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class WalletReasonDto {
  @ApiProperty() @IsString() @MaxLength(100) label: string;
  @ApiProperty({ enum: WalletReasonDirection }) @IsEnum(WalletReasonDirection) direction: WalletReasonDirection;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ default: 0 }) @IsOptional() @Type(() => Number) @IsInt() order?: number;
}

export class WalletReasonStatsQueryDto {
  @ApiPropertyOptional({ default: 30 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}

export class UpdateWalletReasonDto extends PartialType(WalletReasonDto) {}

export class WithdrawalRequestDto {
  /** Toman. */
  @ApiProperty({ example: 200000 })
  @Type(() => Number)
  @IsInt({ message: 'مبلغ باید عدد صحیح (تومان) باشد' })
  @Min(1)
  @Max(1_000_000_000)
  amount: number;

  /** Iranian IBAN; `IR` optional, spaces and Persian digits tolerated. */
  @ApiProperty({ example: 'IR062960000000100324200001' })
  @IsString()
  @MaxLength(40)
  iban: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  holderName: string;
}

export class WithdrawalListQueryDto {
  @ApiPropertyOptional({ enum: WalletWithdrawalStatus })
  @IsOptional()
  @IsEnum(WalletWithdrawalStatus)
  status?: WalletWithdrawalStatus;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class WithdrawalPayDto {
  @ApiProperty() @IsString() @MaxLength(100) trackingCode: string;
}

export class WithdrawalRejectDto {
  @ApiProperty() @IsString() @MaxLength(500) reason: string;
}
