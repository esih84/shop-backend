import {
  IsOptional,
  IsString,
  IsEmail,
  IsEnum,
  IsBoolean,
  Matches,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role } from '../../../common/decorators/roles.decorator';
import { MIN_PASSWORD_LENGTH } from '../../../common/utils/password';

/**
 * Admin-created account. Kept separate from UpdateUserDto, which is what a user
 * sends to PUT /users/me and therefore must never carry `role` or `password`.
 *
 * `password` is required in practice for an admin — the service rejects an admin
 * without one, since the dashboard has no other way in.
 */
export class CreateUserDto {
  @ApiProperty({ example: '09123456789' })
  @IsString()
  @Matches(/^09\d{9}$/, {
    message: 'شماره موبایل وارد شده معتبر نیست. نمونه: 09123456789',
  })
  phone: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail({}, { message: 'ایمیل وارد شده معتبر نیست' })
  email?: string;

  @ApiPropertyOptional({ enum: Role, default: Role.USER })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'الزامی برای نقش ادمین' })
  @IsOptional()
  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH, {
    message: `رمز عبور باید حداقل ${MIN_PASSWORD_LENGTH} کاراکتر باشد`,
  })
  password?: string;
}
