import {
  IsString,
  IsOptional,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { SmsEvent, TokenField } from '../entities/sms-template.entity';
import { OrderStatus } from '../../orders/entities/order.entity';
import { CustomerFilterDto } from '../../crm/dto/customer-filter.dto';

/** Which order/user field feeds each Kavenegar Lookup token slot. */
export class TokenMapDto {
  @ApiPropertyOptional({ enum: TokenField })
  @IsOptional() @IsEnum(TokenField) token?: TokenField;
  @ApiPropertyOptional({ enum: TokenField })
  @IsOptional() @IsEnum(TokenField) token2?: TokenField;
  @ApiPropertyOptional({ enum: TokenField })
  @IsOptional() @IsEnum(TokenField) token3?: TokenField;
  @ApiPropertyOptional({ enum: TokenField })
  @IsOptional() @IsEnum(TokenField) token10?: TokenField;
  @ApiPropertyOptional({ enum: TokenField })
  @IsOptional() @IsEnum(TokenField) token20?: TokenField;
}

export class CreateSmsTemplateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional({ description: 'متن آزاد (فقط برای قالب‌های تبلیغاتی و پیش‌نمایش لاگ)' })
  @IsOptional() @IsString() body?: string;
  @ApiProperty({ enum: SmsEvent }) @IsEnum(SmsEvent) event: SmsEvent;
  @ApiPropertyOptional({ enum: OrderStatus, description: 'برای event=order_status' })
  @IsOptional() @IsEnum(OrderStatus) orderStatus?: OrderStatus;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ type: TokenMapDto })
  @IsOptional() @ValidateNested() @Type(() => TokenMapDto) tokenMap?: TokenMapDto;
}

export class UpdateSmsTemplateDto extends PartialType(CreateSmsTemplateDto) {}

export class SendTestSmsDto {
  @ApiProperty() @IsString() @IsNotEmpty() templateId: string;
  @ApiProperty() @IsString() @IsNotEmpty() phone: string;
}

export class CreateCampaignDto {
  @ApiProperty() @IsString() @IsNotEmpty() name: string;
  @ApiProperty({ description: 'متن با {name}/{pet}' })
  @IsString() @IsNotEmpty() body: string;
  @ApiPropertyOptional({ type: CustomerFilterDto })
  @IsOptional() @ValidateNested() @Type(() => CustomerFilterDto)
  filters?: CustomerFilterDto;
}

export class PreviewCampaignDto {
  @ApiPropertyOptional({ type: CustomerFilterDto })
  @IsOptional() @ValidateNested() @Type(() => CustomerFilterDto)
  filters?: CustomerFilterDto;
}
