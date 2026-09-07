import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { ShippingMethod } from './entities/shipping-method.entity';
import { CreateShippingMethodDto } from './dto/shipping-method.dto';
import { shippingMethodsFor } from './shipping-methods.util';
import { paginated } from '../../common/dto/paginated-result';

@Injectable()
export class ShippingMethodsService {
  constructor(
    @InjectRepository(ShippingMethod)
    private readonly methodRepo: Repository<ShippingMethod>,
  ) {}

  async create(dto: CreateShippingMethodDto): Promise<ShippingMethod> {
    const slug = dto.slug?.trim() || `shipping-${randomUUID().slice(0, 8)}`;
    const clash = await this.methodRepo.findOne({ where: { slug } });
    if (clash) throw new BadRequestException('این شناسه قبلاً استفاده شده است');
    return this.methodRepo.save(
      this.methodRepo.create({ ...dto, slug, cities: dto.cities ?? [] }),
    );
  }

  async findAll(page = 1, limit = 20) {
    const [rows, total] = await this.methodRepo.findAndCount({
      order: { order: 'ASC', createdAt: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(rows, total, page, limit);
  }

  /** Every active method, for the checkout picker (it filters by city itself). */
  findActive(): Promise<ShippingMethod[]> {
    return this.methodRepo.find({
      where: { isActive: true },
      order: { order: 'ASC', createdAt: 'ASC' },
    });
  }

  async update(
    id: string,
    dto: Partial<CreateShippingMethodDto>,
  ): Promise<ShippingMethod> {
    const method = await this.methodRepo.findOne({ where: { id } });
    if (!method) throw new NotFoundException('روش ارسال یافت نشد');
    if (dto.slug !== undefined) {
      const slug = dto.slug.trim();
      if (!slug) throw new BadRequestException('شناسه نمی‌تواند خالی باشد');
      const clash = await this.methodRepo.findOne({ where: { slug } });
      if (clash && clash.id !== id) {
        throw new BadRequestException('این شناسه قبلاً استفاده شده است');
      }
      dto = { ...dto, slug };
    }
    Object.assign(method, dto);
    return this.methodRepo.save(method);
  }

  async remove(id: string): Promise<void> {
    const method = await this.methodRepo.findOne({ where: { id } });
    if (!method) throw new NotFoundException('روش ارسال یافت نشد');
    // Past orders keep a label snapshot, so deleting a method loses no history.
    await this.methodRepo.delete(id);
  }

  /**
   * Validates the slug the customer submitted against the city they are shipping
   * to and returns the matching method, so the order can snapshot its label.
   * Returns null when no method was submitted (the field stays optional).
   */
  async resolveForCheckout(
    slug: string | undefined,
    city: string,
  ): Promise<ShippingMethod | null> {
    if (!slug) return null;
    const allowed = shippingMethodsFor(city, await this.findActive());
    const method = allowed.find((m) => m.slug === slug);
    if (!method) {
      throw new BadRequestException(
        'روش ارسال انتخاب‌شده برای این شهر معتبر نیست',
      );
    }
    return method;
  }
}
