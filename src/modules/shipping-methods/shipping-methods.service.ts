import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { ShippingMethod } from './entities/shipping-method.entity';
import { CreateShippingMethodDto } from './dto/shipping-method.dto';
import { shippingMethodsFor } from './shipping-methods.util';
import { paginated } from '../../common/dto/paginated-result';
import { Warehouse, servesCity } from '../inventory/inventory.entities';
import { isUUID } from 'class-validator';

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
    const originWarehouseIds = await this.checkOrigins(dto.originWarehouseIds);
    return this.methodRepo.save(
      this.methodRepo.create({ ...dto, slug, cities: dto.cities ?? [], originWarehouseIds }),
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
    if (dto.originWarehouseIds !== undefined) {
      dto = { ...dto, originWarehouseIds: await this.checkOrigins(dto.originWarehouseIds) };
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
   * The panel's "what does the customer see" preview: the same rule checkout and order creation
   * use, plus whether the warehouse ships to that city at all. Without a warehouse, origins are
   * ignored.
   */
  async preview(city: string, warehouseId?: string) {
    let warehouse: Warehouse | null = null;
    if (warehouseId) {
      if (!isUUID(warehouseId)) throw new BadRequestException('انبار نامعتبر است');
      warehouse = await this.methodRepo.manager.findOneBy(Warehouse, { id: warehouseId });
      if (!warehouse) throw new NotFoundException('انبار یافت نشد');
    }
    if (warehouse && !servesCity(warehouse, city)) {
      return { outOfArea: true, serviceCities: warehouse.serviceCities, methods: [] };
    }
    // The origin rule applies in the preview even while warehouses are still off, so the methods
    // can be set up before switching on.
    const methods = shippingMethodsFor(city, await this.findActive(), warehouse?.id);
    return {
      outOfArea: false,
      serviceCities: warehouse?.serviceCities ?? [],
      methods: methods.map(({ id, slug, label, description }) => ({ id, slug, label, description })),
    };
  }

  /** De-duplicates the origin list and rejects ids that are not warehouses. */
  private async checkOrigins(ids: string[] | undefined): Promise<string[]> {
    const unique = [...new Set(ids ?? [])];
    if (!unique.length) return [];
    const found = await this.methodRepo.manager.countBy(Warehouse, { id: In(unique) });
    if (found !== unique.length) throw new BadRequestException('انبار انتخاب‌شده یافت نشد');
    return unique;
  }

  /**
   * Validates the slug the customer submitted against the city they are shipping
   * to (and, with warehouse inventory on, the warehouse the order ships from) and returns the
   * matching method, so the order can snapshot its label. Returns null when no method was
   * submitted (the field stays optional). Leave `origin` undefined when warehouses are off.
   */
  async resolveForCheckout(
    slug: string | undefined,
    city: string,
    origin?: string | null,
  ): Promise<ShippingMethod | null> {
    if (!slug) return null;
    const allowed = shippingMethodsFor(city, await this.findActive(), origin);
    const method = allowed.find((m) => m.slug === slug);
    if (!method) {
      throw new BadRequestException(
        'روش ارسال انتخاب‌شده برای این شهر معتبر نیست',
      );
    }
    return method;
  }
}
