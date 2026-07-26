import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";

import { nanoid } from "nanoid";
import { Otp } from "./entities/otp.entity";
import { User } from "../users/entities/user.entity";
import { SendOtpDto, VerifyOtpDto } from "./dto/auth.dto";
import { SmsService } from "../sms/sms.service";
import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(Otp)
    private readonly otpRepository: Repository<Otp>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly smsService: SmsService,
  ) {}

  async sendOtp(dto: SendOtpDto): Promise<{ message: string }> {
    const { phone } = dto;

    // Check for recent OTPs to prevent spam
    const recentOtp = await this.otpRepository.findOne({
      where: { phone, verified: false },
      order: { createdAt: "DESC" },
    });

    if (recentOtp) {
      const cooldownMs = 60 * 1000; // 1 minute cooldown
      if (Date.now() - recentOtp.createdAt.getTime() < cooldownMs) {
        throw new HttpException(
          "لطفاً پیش از درخواست کد جدید کمی صبر کنید",
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    // Invalidate old OTPs
    await this.otpRepository.update(
      { phone, verified: false },
      { verified: true },
    );

    const otpLength = this.configService.get<number>("app.otpLength", 5);
    const code = Math.floor(Math.random() * Math.pow(10, otpLength))
      .toString()
      .padStart(otpLength, "0");

    const expiryMinutes = this.configService.get<number>(
      "app.otpExpiryMinutes",
      5,
    );
    const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);

    await this.otpRepository.save(
      this.otpRepository.create({ phone, code, expiresAt }),
    );

    // Send the code via the Kavenegar Lookup service. If the SMS settings are incomplete,
    // SmsService just logs and does not throw (suitable for the development environment).
    await this.smsService.sendOtp(phone, code);

    // In development, for testing convenience, we also print the code to the console.
    if (this.configService.get("app.nodeEnv") !== "production") {
      console.log(`OTP for ${phone}: ${code}`);
    }

    return { message: "کد تأیید با موفقیت ارسال شد" };
  }

  async verifyOtp(dto: VerifyOtpDto): Promise<{
    accessToken: string;
    refreshToken: string;
    user: User;
    isNewUser: boolean;
  }> {
    const { phone, code } = dto;

    const otp = await this.otpRepository.findOne({
      where: { phone, verified: false },
      order: { createdAt: "DESC" },
    });

    if (!otp)
      throw new UnauthorizedException("کد تأیید یافت نشد یا قبلاً استفاده شده است");
    if (otp.expiresAt < new Date())
      throw new UnauthorizedException("کد تأیید منقضی شده است");

    const maxAttempts = this.configService.get<number>("app.otpMaxAttempts", 5);
    if (otp.attempts >= maxAttempts) {
      await this.otpRepository.update(otp.id, { verified: true });
      throw new HttpException(
        "تلاش بیش از حد مجاز؛ کد تأیید جدید درخواست کنید",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (otp.code !== code) {
      await this.otpRepository.update(otp.id, { attempts: otp.attempts + 1 });
      throw new UnauthorizedException("کد تأیید نادرست است");
    }

    await this.otpRepository.update(otp.id, { verified: true });

    // Find or create user
    let user = await this.userRepository.findOne({ where: { phone } });
    const isNewUser = !user;

    if (!user) {
      const referralCode = nanoid(8).toUpperCase();
      user = await this.userRepository.save(
        this.userRepository.create({ phone, referralCode }),
      );
    }

    const tokens = this.generateTokens(user);
    return { ...tokens, user, isNewUser };
  }

  async refreshToken(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    try {
      const payload = this.jwtService.verify(refreshToken, {
        secret: this.configService.get<string>("jwt.refreshSecret"),
      });

      const user = await this.userRepository.findOne({
        where: { id: payload.sub, isActive: true },
      });

      if (!user) throw new UnauthorizedException("کاربر یافت نشد");
      return this.generateTokens(user);
    } catch {
      throw new UnauthorizedException("توکن نامعتبر یا منقضی شده است");
    }
  }

  private generateTokens(user: User): {
    accessToken: string;
    refreshToken: string;
  } {
    const payload = { sub: user.id, phone: user.phone, role: user.role };

    const accessToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>("jwt.secret"),
      // Cast to any here to satisfy the strict StringValue type
      expiresIn:
        (this.configService.get<string>("jwt.expiresIn") as any) || "1h",
    });

    const refreshToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>("jwt.refreshSecret"),
      // Cast to any here as well
      expiresIn:
        (this.configService.get<string>("jwt.refreshExpiresIn") as any) || "7d",
    });

    return { accessToken, refreshToken };
  }
}
