import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { TreeRepository } from "typeorm";
import { Category } from "./entities/category.entity";
import { CreateCategoryDto } from "./dto/create-category.dto";
import { UploadService } from "../upload/upload.service";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";

/** The storefronts' cache tags for the category tree/featured list and one category (features/category/category-api.ts). */
export const CATEGORIES_TAG = "categories";
export const categoryTag = (slug: string) => `category:${slug}`;

@Injectable()
export class CategoriesService {
  constructor(
    @InjectRepository(Category)
    private readonly categoryRepository: TreeRepository<Category>,
    private readonly uploadService: UploadService,
    private readonly storefront: StorefrontRevalidateService,
  ) {}

  /**
   * Makes the storefront drop its cached category lists, so a change in the panel (an image,
   * the featured switch, the order) shows at once instead of after the 5-minute refresh. Not
   * awaited: a storefront that cannot be reached only delays the change, it never fails a save.
   */
  private refreshStorefront(...slugs: string[]): void {
    const unique = [...new Set(slugs.filter(Boolean))];
    void this.storefront.revalidateMany([CATEGORIES_TAG, ...unique.map(categoryTag)]);
  }

  async create(
    dto: CreateCategoryDto,
    image?: Express.Multer.File,
  ): Promise<Category> {
    const category = this.categoryRepository.create(dto);
    if (image) {
      const urls = await this.uploadService.uploadImage(image, "categories");
      category.imageUrl = urls.large;
    }
    if (dto.parentId) {
      const parent = await this.findById(dto.parentId);
      category.parent = parent;
    }
    const saved = await this.categoryRepository.save(category);
    this.refreshStorefront(saved.slug);
    return saved;
  }

  async findAll(): Promise<Category[]> {
    return this.categoryRepository.findTrees();
  }

  async findActive(): Promise<Category[]> {
    return this.categoryRepository.findTrees();
  }

  /**
   * Featured (isFeatured) and active categories — as a flat list from any tree level,
   * ordered by `order`. For the categories section of the home page.
   */
  async findFeatured(): Promise<Category[]> {
    return this.categoryRepository.find({
      where: { isActive: true, isFeatured: true },
      order: { order: "ASC" },
    });
  }

  async findById(id: string): Promise<Category> {
    const category = await this.categoryRepository.findOne({ where: { id } });
    if (!category) throw new NotFoundException("دسته‌بندی یافت نشد");
    return category;
  }

  async findBySlug(slug: string): Promise<Category> {
    const category = await this.categoryRepository.findOne({ where: { slug } });
    if (!category) throw new NotFoundException("دسته‌بندی یافت نشد");
    return category;
  }

  async update(
    id: string,
    dto: Partial<CreateCategoryDto>,
    image?: Express.Multer.File,
  ): Promise<Category> {
    const before = await this.findById(id);
    if (image) {
      const urls = await this.uploadService.uploadImage(image, "categories");
      dto.imageUrl = urls.large;
    }
    await this.categoryRepository.update(id, dto);
    const updated = await this.findById(id);
    // Both slugs: a renamed slug leaves the old page cached too
    this.refreshStorefront(before.slug, updated.slug);
    return updated;
  }

  async remove(id: string): Promise<void> {
    const category = await this.findById(id);
    await this.categoryRepository.remove(category);
    this.refreshStorefront(category.slug);
  }
}
