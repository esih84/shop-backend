import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Brand } from './entities/brand.entity';
import { CreateBrandDto } from './dto/create-brand.dto';
import { UploadService } from '../upload/upload.service';
import { StorefrontRevalidateService } from '../../common/services/storefront-revalidate.service';

/** The storefronts' cache tags for the brand list and one brand (features/brand/brand-api.ts). */
export const BRANDS_TAG = 'brands';
export const brandTag = (slug: string) => `brand:${slug}`;

@Injectable()
export class BrandsService {
  constructor(
    @InjectRepository(Brand)
    private readonly brandRepository: Repository<Brand>,
    private readonly uploadService: UploadService,
    private readonly storefront: StorefrontRevalidateService,
  ) {}

  /**
   * Makes the storefront drop its cached brand list, so a change in the panel (the home page
   * switch, the logo, the order) shows at once instead of after the 5-minute refresh. Not
   * awaited: a storefront that cannot be reached only delays the change, it never fails a save.
   */
  private refreshStorefront(...slugs: string[]): void {
    void this.storefront.revalidateMany([BRANDS_TAG, ...slugs.map(brandTag)]);
  }

  async create(
    dto: CreateBrandDto,
    image?: Express.Multer.File,
  ): Promise<Brand> {
    const brand = this.brandRepository.create(dto);
    if (image) {
      const urls = await this.uploadService.uploadImage(image, 'brands');
      brand.imageUrl = urls.large;
    }
    const saved = await this.brandRepository.save(brand);
    this.refreshStorefront(saved.slug);
    return saved;
  }

  async findAll(): Promise<Brand[]> {
    return this.brandRepository.find({
      order: { order: 'ASC', name: 'ASC' },
    });
  }

  async findById(id: string): Promise<Brand> {
    const brand = await this.brandRepository.findOne({ where: { id } });
    if (!brand) throw new NotFoundException('برند یافت نشد');
    return brand;
  }

  async findBySlug(slug: string): Promise<Brand> {
    const brand = await this.brandRepository.findOne({ where: { slug } });
    if (!brand) throw new NotFoundException('برند یافت نشد');
    return brand;
  }

  async update(
    id: string,
    dto: Partial<CreateBrandDto>,
    image?: Express.Multer.File,
  ): Promise<Brand> {
    const before = await this.findById(id);
    if (image) {
      const urls = await this.uploadService.uploadImage(image, 'brands');
      dto.imageUrl = urls.large;
    }
    await this.brandRepository.update(id, dto);
    const after = await this.findById(id);
    this.refreshStorefront(before.slug, after.slug);
    return after;
  }

  async remove(id: string): Promise<void> {
    const brand = await this.findById(id);
    await this.brandRepository.remove(brand);
    this.refreshStorefront(brand.slug);
  }
}
