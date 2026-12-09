import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, Repository } from 'typeorm';
import { nanoid } from 'nanoid';
import { User } from './entities/user.entity';
import { UpdateUserDto } from './dto/update-user.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';
import { paginated } from '../../common/dto/paginated-result';
import { Role } from '../../common/decorators/roles.decorator';
import { hashPassword } from '../../common/utils/password';
import { AuditLogService } from '../audit-log/audit-log.service';
import { diffFields } from '../audit-log/audit-diff';

/** An admin signs in with a password, so promoting someone without one would
 *  create an account nobody can use. */
const PASSWORD_REQUIRED = 'برای کاربر ادمین تعیین رمز عبور الزامی است';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly auditLog: AuditLogService,
  ) {}

  async findById(id: string): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('کاربر یافت نشد');
    return user;
  }

  async updateProfile(id: string, dto: UpdateUserDto): Promise<User> {
    await this.findById(id);
    await this.userRepository.update(id, dto);
    return this.findById(id);
  }

  /**
   * Customer list for the dashboard. `search` matches the phone number or either name part —
   * it is what the manual-order form uses to find the customer an order is being placed for.
   */
  async findAll(page: number, limit: number, search?: string) {
    const term = search?.trim();
    const where = term
      ? [
          { phone: ILike(`%${term}%`) },
          { firstName: ILike(`%${term}%`) },
          { lastName: ILike(`%${term}%`) },
        ]
      : undefined;

    const [users, total] = await this.userRepository.findAndCount({
      where,
      skip: (page - 1) * limit,
      take: limit,
      order: { createdAt: 'DESC' },
    });
    return paginated(users, total, page, limit);
  }

  /**
   * The customer account behind a phone number, created on the spot when there is none.
   *
   * Used when an admin places an order for someone who has never used the site: the order needs
   * a real owner, and this is that owner. The account is created unverified — no OTP has been
   * sent to that number — so it holds no password and grants nothing; the customer takes it over
   * the first time they sign in with that number, and the order is waiting for them.
   *
   * Names are only filled in, never overwritten: what the customer set on their own profile wins
   * over what an admin typed into an order form. With `newAccountsOnly`, an existing account is
   * not touched at all — for a guest checkout, where nobody has proven they own the number.
   */
  async findOrCreateByPhone(
    phone: string,
    names?: { firstName?: string; lastName?: string },
    options?: { newAccountsOnly?: boolean },
  ): Promise<User> {
    const existing = await this.userRepository.findOne({ where: { phone } });
    if (existing && options?.newAccountsOnly) return existing;
    if (existing) {
      const patch: Partial<User> = {};
      const firstName = names?.firstName?.trim();
      const lastName = names?.lastName?.trim();
      if (firstName && !existing.firstName) patch.firstName = firstName;
      if (lastName && !existing.lastName) patch.lastName = lastName;
      if (Object.keys(patch).length) {
        await this.userRepository.update(existing.id, patch);
        Object.assign(existing, patch);
      }
      return existing;
    }

    return this.userRepository.save(
      this.userRepository.create({
        phone,
        firstName: names?.firstName?.trim() || undefined,
        lastName: names?.lastName?.trim() || undefined,
        role: Role.USER,
        isActive: true,
        // Same referral code shape the OTP flow gives customers it creates.
        referralCode: nanoid(8).toUpperCase(),
      }),
    );
  }

  /** Create an account from the dashboard (the only way to mint an admin). */
  async createUser(dto: CreateUserDto): Promise<User> {
    const role = dto.role ?? Role.USER;
    if (role !== Role.USER && !dto.password)
      throw new BadRequestException(PASSWORD_REQUIRED);

    const existing = await this.userRepository.findOne({
      where: { phone: dto.phone },
    });
    if (existing)
      throw new ConflictException('کاربری با این شماره موبایل وجود دارد');

    const user = this.userRepository.create({
      phone: dto.phone,
      firstName: dto.firstName,
      lastName: dto.lastName,
      email: dto.email,
      role,
      isActive: dto.isActive ?? true,
      // Same referral code shape the OTP flow gives customers it creates.
      referralCode: nanoid(8).toUpperCase(),
      ...(dto.password ? { password: await hashPassword(dto.password) } : {}),
    });

    const saved = await this.userRepository.save(user);
    delete saved.password;
    return saved;
  }

  /**
   * Admin edit of another account: profile fields, role, active state and password.
   *
   * `actorId` is the admin making the change — they cannot demote or deactivate
   * themselves, which is what keeps the last admin from locking everyone out of
   * the dashboard by accident.
   */
  async adminUpdate(
    id: string,
    dto: AdminUpdateUserDto,
    actorId: string,
  ): Promise<User> {
    // password is `select: false`, and knowing whether one exists decides whether
    // a promotion to admin is allowed.
    const user = await this.userRepository
      .createQueryBuilder('u')
      .addSelect('u.password')
      .where('u.id = :id', { id })
      .getOne();
    if (!user) throw new NotFoundException('کاربر یافت نشد');

    if (id === actorId) {
      const demotingSelf = dto.role !== undefined && dto.role !== user.role;
      const deactivatingSelf = dto.isActive === false;
      if (demotingSelf || deactivatingSelf)
        throw new BadRequestException(
          'نمی‌توانید نقش یا وضعیت حساب خودتان را تغییر دهید',
        );
    }

    const role = dto.role ?? user.role;
    if (role !== Role.USER && !dto.password && !user.password)
      throw new BadRequestException(PASSWORD_REQUIRED);

    const patch: Partial<User> = {};
    if (dto.firstName !== undefined) patch.firstName = dto.firstName;
    if (dto.lastName !== undefined) patch.lastName = dto.lastName;
    if (dto.email !== undefined) patch.email = dto.email;
    if (dto.role !== undefined) patch.role = dto.role;
    if (dto.isActive !== undefined) patch.isActive = dto.isActive;
    // An omitted password means "keep the current one" — never blank it out.
    if (dto.password) patch.password = await hashPassword(dto.password);

    if (Object.keys(patch).length) await this.userRepository.update(id, patch);
    this.auditLog.record({
      action: 'user.update',
      entityType: 'user',
      entityId: id,
      entityLabel: user.phone,
      changes: diffFields(user, patch, Object.keys(patch), {
        secretFields: ['password'],
      }),
    });
    return this.findById(id);
  }

  async deactivate(id: string): Promise<void> {
    await this.findById(id);
    await this.userRepository.update(id, { isActive: false });
  }
}
