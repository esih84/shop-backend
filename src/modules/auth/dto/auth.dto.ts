import { IsString, Matches, Length, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import { MIN_PASSWORD_LENGTH } from "../../../common/utils/password";

export class SendOtpDto {
  @ApiProperty({ example: "09123456789" })
  @IsString()
  @Matches(/^09\d{9}$/, {
    message: "شماره موبایل وارد شده معتبر نیست. نمونه: 09123456789",
  })
  phone: string;
}

export class VerifyOtpDto {
  @ApiProperty({ example: "09123456789" })
  @IsString()
  @Matches(/^09\d{9}$/, {
    message: "شماره موبایل وارد شده معتبر نیست. نمونه: 09123456789",
  })
  phone: string;

  @ApiProperty({ example: "123456" })
  @IsString()
  @Length(5, 5)
  code: string;
}

/** Password sign-in, used by the admin dashboard. Customers keep using the OTP flow. */
export class LoginDto {
  @ApiProperty({ example: "09123456789" })
  @IsString()
  @Matches(/^09\d{9}$/, {
    message: "شماره موبایل وارد شده معتبر نیست. نمونه: 09123456789",
  })
  phone: string;

  @ApiProperty({ example: "Admin@1234" })
  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH, {
    message: `رمز عبور باید حداقل ${MIN_PASSWORD_LENGTH} کاراکتر باشد`,
  })
  password: string;
}

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  refreshToken: string;
}
