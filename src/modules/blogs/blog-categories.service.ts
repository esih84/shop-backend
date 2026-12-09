import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { QueryFailedError, Repository } from "typeorm";
import { BlogCategory } from "./entities/blog-category.entity";
import {
  CreateBlogCategoryDto,
  UpdateBlogCategoryDto,
} from "./dto/blog.dto";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";
import { BLOGS_TAG } from "./blogs.service";

/** Storefront cache tag of the category chips on /blogs. */
export const BLOG_CATEGORIES_TAG = "blog-categories";

const UNIQUE_VIOLATION = "23505";

@Injectable()
export class BlogCategoriesService {
  constructor(
    @InjectRepository(BlogCategory)
    private readonly categoryRepository: Repository<BlogCategory>,
    private readonly storefront: StorefrontRevalidateService,
  ) {}

  findActive(): Promise<BlogCategory[]> {
    return this.categoryRepository.find({
      where: { isActive: true },
      order: { order: "ASC", name: "ASC" },
    });
  }

  findAll(): Promise<BlogCategory[]> {
    return this.categoryRepository.find({ order: { order: "ASC", name: "ASC" } });
  }

  async create(dto: CreateBlogCategoryDto): Promise<BlogCategory> {
    const saved = await this.save(this.categoryRepository.create(dto));
    await this.invalidate();
    return saved;
  }

  async update(id: string, dto: UpdateBlogCategoryDto): Promise<BlogCategory> {
    const category = await this.findById(id);
    Object.assign(category, dto);
    const saved = await this.save(category);
    await this.invalidate();
    return saved;
  }

  /** Posts in the category keep existing; their category_id is set to NULL by the FK. */
  async remove(id: string): Promise<void> {
    const category = await this.findById(id);
    await this.categoryRepository.remove(category);
    await this.invalidate();
  }

  private async findById(id: string): Promise<BlogCategory> {
    const category = await this.categoryRepository.findOne({ where: { id } });
    if (!category) throw new NotFoundException("دسته‌ی بلاگ یافت نشد");
    return category;
  }

  private async save(category: BlogCategory): Promise<BlogCategory> {
    try {
      return await this.categoryRepository.save(category);
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error as QueryFailedError & { code?: string }).code === UNIQUE_VIOLATION
      ) {
        throw new ConflictException("این اسلاگ قبلاً برای دسته‌ی دیگری استفاده شده است");
      }
      throw error;
    }
  }

  /** Category names are rendered on the post cards too, so both caches go. */
  private invalidate() {
    return this.storefront.revalidateMany([BLOG_CATEGORIES_TAG, BLOGS_TAG]);
  }
}
