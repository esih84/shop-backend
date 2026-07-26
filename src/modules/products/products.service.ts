import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from "@nestjs/common";
import { Workbook } from "exceljs";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { Cache, CACHE_MANAGER } from "@nestjs/cache-manager";
import { Inject } from "@nestjs/common";
import { Product } from "./entities/product.entity";
import { ProductImage } from "./entities/product-image.entity";
import { ProductAttribute } from "./entities/product-attribute.entity";
import { Discount, DiscountType } from "./entities/discount.entity";
import { computeEffectivePrice } from "./product-pricing.util";
import { Category } from "../categories/entities/category.entity";
import {
  CreateProductDto,
  CreateDiscountDto,
  FilterProductsDto,
} from "./dto/product.dto";
import { UploadService } from "../upload/upload.service";
import { paginated } from "../../common/dto/paginated-result";
import slugify from "slugify";

export interface ImportProductsResult {
  total: number;
  created: number;
  skipped: number;
  errors: { row: number; reason: string }[];
}

/** "Low stock" threshold (aligned with low-stock in the dashboard overview). */
const LOW_STOCK_THRESHOLD = 10;

interface ExcelColumnMap {
  name?: number;
  price?: number;
  sku?: number;
  stock?: number;
  category?: number;
}

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(ProductImage)
    private readonly imageRepository: Repository<ProductImage>,
    @InjectRepository(ProductAttribute)
    private readonly attributeRepository: Repository<ProductAttribute>,
    @InjectRepository(Discount)
    private readonly discountRepository: Repository<Discount>,
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    @Inject(CACHE_MANAGER)
    private readonly cacheManager: Cache,
    private readonly uploadService: UploadService,
  ) {}

  /**
   * Finds the product's active discount for the current date (isActive and within the date range).
   * If multiple discounts are active, the one giving the largest price reduction is chosen.
   * Then sets `discountedPrice` and `activeDiscount` on the product so they appear in the response.
   */
  private applyDiscount(product: Product): Product {
    const { price, activeDiscount } = computeEffectivePrice(
      Number(product.basePrice),
      product.discounts,
    );
    (product as Product & { discountedPrice: number }).discountedPrice = price;
    (product as Product & { activeDiscount: Discount | null }).activeDiscount =
      activeDiscount;
    return product;
  }

  /**
   * Uploads image files inside the product module and creates ProductImage records.
   * @param startOrder start order (to continue after existing images when editing)
   * @param markFirstPrimary mark the first image as the primary image
   */
  private async buildProductImages(
    files: Express.Multer.File[],
    startOrder = 0,
    markFirstPrimary = true,
  ): Promise<ProductImage[]> {
    const uploaded = await this.uploadService.uploadImages(files, "products");
    return uploaded.map((urls, i) =>
      this.imageRepository.create({
        url: urls.large,
        thumbnailUrl: urls.thumbnail,
        mediumUrl: urls.medium,
        order: startOrder + i,
        isPrimary: markFirstPrimary && i === 0,
      }),
    );
  }

  /**
   * Fully replaces the product's attributes with the submitted set.
   * If attributes is not sent (undefined) it is left untouched; if an empty
   * array is sent, all are cleared. Handled explicitly rather than relying on cascade so that in both
   * the JSON and multipart paths they are stored reliably.
   */
  private async syncAttributes(
    productId: string,
    attributes?: { key: string; value: string }[],
  ): Promise<void> {
    if (attributes === undefined) return;
    await this.attributeRepository.delete({ productId });
    const rows = attributes
      .filter((a) => a.key && a.value)
      .map((a) =>
        this.attributeRepository.create({
          productId,
          key: a.key,
          value: a.value,
        }),
      );
    if (rows.length) await this.attributeRepository.save(rows);
  }

  /**
   * Fully replaces the product's categories (multi-valued relation) with the submitted set.
   * If categoryIds is not sent (undefined) it is left untouched; an empty array clears
   * all of them. The return value is the suggested primary category (the first one) so that if
   * categoryId on the product is empty it can be set.
   */
  private async syncCategories(
    productId: string,
    categoryIds?: string[],
  ): Promise<string | undefined> {
    if (categoryIds === undefined) return undefined;
    const unique = [...new Set(categoryIds.filter(Boolean))];
    const categories = unique.length
      ? await this.categoryRepository.findBy({ id: In(unique) })
      : [];
    const product = await this.productRepository.findOne({
      where: { id: productId },
      relations: { categories: true },
    });
    if (product) {
      product.categories = categories;
      await this.productRepository.save(product);
    }
    return categories[0]?.id;
  }

  async create(
    dto: CreateProductDto,
    files?: Express.Multer.File[],
  ): Promise<Product> {
    const { images: _ignored, attributes, categoryIds, ...rest } = dto;
    const product = this.productRepository.create({
      ...rest,
      // Primary category: if not provided, the first member of categoryIds
      categoryId: rest.categoryId ?? categoryIds?.[0],
      slug: dto.slug || slugify(dto.name, { lower: true }),
    });

    if (files?.length) {
      product.images = await this.buildProductImages(files);
    }

    const saved = await this.productRepository.save(product);
    await this.syncAttributes(saved.id, attributes);
    const primary = await this.syncCategories(saved.id, categoryIds);
    if (primary && !saved.categoryId) {
      await this.productRepository.update(saved.id, { categoryId: primary });
    }
    await this.invalidateCache();
    return this.findById(saved.id);
  }

  /**
   * Bulk product import from an Excel file. Columns are detected flexibly (name required,
   * price/sku/stock/category optional). Created products are active, and if a product with the same
   * name already exists, it is not created (no duplicates). The output is a summary of the result.
   */
  async importFromExcel(buffer: Buffer): Promise<ImportProductsResult> {
    const workbook = new Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = workbook.worksheets[0];
    if (!ws) throw new BadRequestException("فایل اکسل هیچ شیتی ندارد");

    const colMap = this.mapExcelColumns(ws.getRow(1));
    if (colMap.name === undefined)
      throw new BadRequestException(
        "ستون نام کالا در اکسل پیدا نشد (مثلاً «اسم کالا» یا «نام»)",
      );

    // Load existing names/slugs to avoid duplicates
    const existing = await this.productRepository.find({
      select: { slug: true, name: true },
    });
    const existingSlugs = new Set(existing.map((p) => p.slug));
    const existingNames = new Set(
      existing.map((p) => p.name.trim().toLowerCase()),
    );

    // Load categories by name (only if a category column exists)
    const categoriesByName = new Map<string, Category>();
    if (colMap.category !== undefined) {
      const cats = await this.categoryRepository.find();
      cats.forEach((c) => categoriesByName.set(c.name.trim().toLowerCase(), c));
    }

    const result: ImportProductsResult = {
      total: 0,
      created: 0,
      skipped: 0,
      errors: [],
    };
    const toCreate: Product[] = [];
    const seenSlugs = new Set<string>();

    const lastRow = ws.actualRowCount || ws.rowCount;
    for (let r = 2; r <= lastRow; r++) {
      const row = ws.getRow(r);
      const name = this.cellString(row.getCell(colMap.name));
      if (!name) continue; // Empty row is skipped
      result.total++;
      const trimmed = name.trim();

      if (existingNames.has(trimmed.toLowerCase())) {
        result.skipped++;
        continue;
      }

      try {
        // Unique slug: slugify; if empty (non-Latin name) or duplicate, append a suffix
        let base = slugify(trimmed, { lower: true }) || `product-${r}`;
        let slug = base;
        let i = 1;
        while (
          existingSlugs.has(slug) ||
          seenSlugs.has(slug)
        ) {
          slug = `${base}-${i++}`;
        }
        seenSlugs.add(slug);
        existingNames.add(trimmed.toLowerCase());

        const product = this.productRepository.create({
          name: trimmed,
          slug,
          isActive: true,
          basePrice:
            colMap.price !== undefined
              ? this.cellNumber(row.getCell(colMap.price)) ?? 0
              : 0,
          stock:
            colMap.stock !== undefined
              ? this.cellNumber(row.getCell(colMap.stock)) ?? 0
              : 0,
        });

        if (colMap.sku !== undefined) {
          const sku = this.cellString(row.getCell(colMap.sku));
          if (sku) product.sku = sku.trim();
        }
        if (colMap.category !== undefined) {
          const catName = this.cellString(row.getCell(colMap.category));
          const cat = catName
            ? categoriesByName.get(catName.trim().toLowerCase())
            : undefined;
          if (cat) {
            product.categoryId = cat.id;
            product.categories = [cat];
          }
        }
        toCreate.push(product);
        result.created++;
      } catch (err) {
        result.errors.push({ row: r, reason: (err as Error).message });
      }
    }

    if (toCreate.length) await this.productRepository.save(toCreate);
    await this.invalidateCache();
    return result;
  }

  /** Detect column numbers from the Excel header row (1-based; flexible about names). */
  private mapExcelColumns(headerRow: {
    eachCell: (cb: (cell: { value: unknown }, col: number) => void) => void;
  }): ExcelColumnMap {
    const map: ExcelColumnMap = {};
    const has = (v: string, keys: string[]) =>
      keys.some((k) => v.includes(k));
    headerRow.eachCell((cell, col) => {
      const raw = this.cellString(cell as { value: unknown });
      if (!raw) return;
      const v = raw.trim().toLowerCase();
      if (map.name === undefined && has(v, ["اسم کالا", "نام", "name", "title", "کالا", "محصول"]))
        map.name = col;
      else if (map.price === undefined && has(v, ["قیمت", "نرخ", "price", "مبلغ"]))
        map.price = col;
      else if (map.sku === undefined && has(v, ["sku", "کد"]))
        map.sku = col;
      else if (map.stock === undefined && has(v, ["موجودی", "stock", "انبار", "تعداد"]))
        map.stock = col;
      else if (map.category === undefined && has(v, ["دسته", "category", "گروه"]))
        map.category = col;
    });
    return map;
  }

  private cellString(cell: { value: unknown } | undefined): string {
    const v = cell?.value;
    if (v === null || v === undefined) return "";
    if (typeof v === "object" && v !== null) {
      // Excel rich text / formula string
      const rich = v as { text?: string; result?: unknown };
      if (typeof rich.text === "string") return rich.text;
      if (rich.result !== undefined) return String(rich.result);
      return "";
    }
    return String(v);
  }

  private cellNumber(cell: { value: unknown } | undefined): number | undefined {
    const raw = this.cellString(cell);
    if (!raw) return undefined;
    // Persian/Arabic digits → English and strip separators
    const en = raw
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/[,\s،]/g, "");
    const n = Number(en);
    return Number.isFinite(n) ? n : undefined;
  }

  async findAll(filter: FilterProductsDto, includeInactive = false) {
    const page = filter.page ?? 1;
    const limit = Math.min(filter.limit ?? 20, 100);

    const qb = this.productRepository
      .createQueryBuilder("p")
      .leftJoinAndSelect("p.category", "cat")
      .leftJoinAndSelect("p.brand", "brand")
      .leftJoinAndSelect("p.images", "img", "img.isPrimary = true")
      .leftJoinAndSelect("p.discounts", "disc");

    // The public path returns only active products; the admin path returns all
    if (!includeInactive) qb.andWhere("p.isActive = true");
    // Explicit active/inactive filter (for the admin panel)
    if (filter.isActive !== undefined)
      qb.andWhere("p.isActive = :isActive", { isActive: filter.isActive });

    // Category filter based on the multi-valued product_categories relation (not just the primary category)
    // Using EXISTS so getManyAndCount does not produce duplicate rows. Arrays take precedence.
    if (filter.categoryIds?.length)
      qb.andWhere(
        "EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p.id AND pc.category_id IN (:...categoryIds))",
        { categoryIds: filter.categoryIds },
      );
    else if (filter.categoryId)
      qb.andWhere(
        "EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p.id AND pc.category_id = :categoryId)",
        { categoryId: filter.categoryId },
      );
    if (filter.categorySlugs?.length)
      qb.andWhere(
        "EXISTS (SELECT 1 FROM product_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.product_id = p.id AND c.slug IN (:...categorySlugs))",
        { categorySlugs: filter.categorySlugs },
      );
    else if (filter.categorySlug)
      qb.andWhere(
        "EXISTS (SELECT 1 FROM product_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.product_id = p.id AND c.slug = :categorySlug)",
        { categorySlug: filter.categorySlug },
      );

    if (filter.brandIds?.length)
      qb.andWhere("p.brandId IN (:...brandIds)", { brandIds: filter.brandIds });
    else if (filter.brandId)
      qb.andWhere("p.brandId = :brandId", { brandId: filter.brandId });
    if (filter.brandSlugs?.length)
      qb.andWhere("brand.slug IN (:...brandSlugs)", {
        brandSlugs: filter.brandSlugs,
      });
    else if (filter.brandSlug)
      qb.andWhere("brand.slug = :brandSlug", { brandSlug: filter.brandSlug });

    if (filter.minPrice !== undefined)
      qb.andWhere("p.basePrice >= :minPrice", { minPrice: filter.minPrice });
    if (filter.maxPrice !== undefined)
      qb.andWhere("p.basePrice <= :maxPrice", { maxPrice: filter.maxPrice });

    // Stock status (in stock / out of stock / low). The legacy `inStock` is also supported.
    if (filter.stockStatus === "in_stock") qb.andWhere("p.stock > 0");
    else if (filter.stockStatus === "out_of_stock")
      qb.andWhere("p.stock <= 0");
    else if (filter.stockStatus === "low_stock")
      qb.andWhere("p.stock > 0 AND p.stock < :low", {
        low: LOW_STOCK_THRESHOLD,
      });
    else if (filter.inStock) qb.andWhere("p.stock > 0");

    // Has a discount (active discount within the date range) — like findDiscounted.
    if (filter.hasDiscount === true)
      qb.andWhere(
        `EXISTS (SELECT 1 FROM discounts d WHERE d.product_id = p.id AND d.is_active = true AND d.start_date <= NOW() AND d.end_date >= NOW())`,
      );
    else if (filter.hasDiscount === false)
      qb.andWhere(
        `NOT EXISTS (SELECT 1 FROM discounts d WHERE d.product_id = p.id AND d.is_active = true AND d.start_date <= NOW() AND d.end_date >= NOW())`,
      );

    if (filter.search) {
      qb.andWhere(
        "(p.name ILIKE :search OR p.description ILIKE :search OR p.sku ILIKE :search OR p.slug ILIKE :search)",
        { search: `%${filter.search}%` },
      );
    }

    // Sorting: if a valid column is provided use it (with displayOrder as the
    // tiebreak), otherwise default = displayOrder DESC then createdAt DESC (so pinning works).
    const dir = filter.sortOrder === "ASC" ? "ASC" : "DESC";
    if (["createdAt", "basePrice", "name", "displayOrder"].includes(filter.sortBy ?? "")) {
      qb.orderBy(`p.${filter.sortBy}`, dir);
      if (filter.sortBy !== "displayOrder")
        qb.addOrderBy("p.displayOrder", "DESC");
    } else {
      qb.orderBy("p.displayOrder", "DESC").addOrderBy("p.createdAt", "DESC");
    }
    qb.skip((page - 1) * limit).take(limit);

    const [items, total] = await qb.getManyAndCount();
    items.forEach((p) => this.applyDiscount(p));
    return paginated(items, total, page, limit);
  }

  /**
   * Only products that currently have an active discount (the "special offers" section).
   * The discount-active logic (isActive and date range) is entirely on the backend;
   * the frontend only reads `discountedPrice`/`activeDiscount`.
   */
  async findDiscounted(filter: FilterProductsDto) {
    const page = filter.page ?? 1;
    const limit = Math.min(filter.limit ?? 20, 100);

    const qb = this.productRepository
      .createQueryBuilder("p")
      .leftJoinAndSelect("p.category", "cat")
      .leftJoinAndSelect("p.brand", "brand")
      .leftJoinAndSelect("p.images", "img", "img.isPrimary = true")
      .leftJoinAndSelect("p.discounts", "disc")
      .where("p.isActive = true")
      // Only products that have at least one active discount within the date range
      .andWhere(
        `EXISTS (
           SELECT 1 FROM discounts d
           WHERE d.product_id = p.id
             AND d.is_active = true
             AND d.start_date <= NOW()
             AND d.end_date >= NOW()
         )`,
      )
      .orderBy("p.displayOrder", "DESC")
      .addOrderBy("p.createdAt", "DESC")
      .skip((page - 1) * limit)
      .take(limit);

    const [items, total] = await qb.getManyAndCount();
    items.forEach((p) => this.applyDiscount(p));
    return paginated(items, total, page, limit);
  }

  async findBySlug(identifier: string): Promise<Product> {
    const cacheKey = `product:slug:${identifier}`;
    const cached = await this.cacheManager.get<Product>(cacheKey);
    if (cached) return cached;

    const relations = {
      category: true,
      brand: true,
      categories: true,
      images: true,
      attributes: true,
      discounts: true,
    };

    // First by slug; if the value is a UUID (e.g. links that send an id)
    // we fall back to searching by id so the product page works with either.
    let product = await this.productRepository.findOne({
      where: { slug: identifier, isActive: true },
      relations,
    });

    if (!product && this.isUuid(identifier)) {
      product = await this.productRepository.findOne({
        where: { id: identifier, isActive: true },
        relations,
      });
    }

    if (!product) throw new NotFoundException("محصول یافت نشد");

    this.sortImages(product);
    this.applyDiscount(product);
    await this.cacheManager.set(cacheKey, product, 3600000);
    return product;
  }

  /** Sorts product images by the order field (for the slider and admin panel). */
  private sortImages(product: Product): Product {
    if (product.images?.length) {
      product.images.sort((a, b) => a.order - b.order);
    }
    return product;
  }

  private isUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  async findById(id: string): Promise<Product> {
    const product = await this.productRepository.findOne({
      where: { id },
      relations: {
        category: true,
        brand: true,
        categories: true,
        images: true,
        attributes: true,
        discounts: true,
      },
    });
    if (!product) throw new NotFoundException("محصول یافت نشد");
    this.sortImages(product);
    return this.applyDiscount(product);
  }

  /**
   * Fetch a product by id for the admin panel — unlike findBySlug it has no
   * isActive filter and does not cache, so inactive products are also available
   * for editing. Returns all relations (attributes/images).
   */
  async findByIdAdmin(id: string): Promise<Product> {
    return this.findById(id);
  }

  async update(
    id: string,
    dto: Partial<CreateProductDto>,
    files?: Express.Multer.File[],
  ): Promise<Product> {
    id = id.trim();
    const existing = await this.findById(id);
    // Only scalar columns are passed to update; relations are managed separately.
    // Fields not sent (undefined/null) or empty strings are ignored so
    // the product's previous value is kept (instead of overwriting with an empty value).
    const { attributes, categoryIds, images: _img, ...scalar } = dto;
    const patch = Object.fromEntries(
      Object.entries(scalar).filter(
        ([, v]) => v !== undefined && v !== null && v !== "",
      ),
    );
    if (Object.keys(patch).length) {
      await this.productRepository.update(id, patch);
    }

    await this.syncAttributes(id, attributes);
    const primaryCategory = await this.syncCategories(id, categoryIds);
    // If categoryId is not sent explicitly but the categories changed, align the primary category
    if (categoryIds !== undefined && patch.categoryId === undefined) {
      await this.productRepository.update(id, {
        categoryId: primaryCategory ?? undefined,
      });
    }

    if (files?.length) {
      const hasImages = (existing.images?.length ?? 0) > 0;
      const newImages = await this.buildProductImages(
        files,
        existing.images?.length ?? 0,
        !hasImages, // If it has no image, the first new image becomes primary
      );
      newImages.forEach((img) => (img.productId = id));
      await this.imageRepository.save(newImages);
    }

    const updated = await this.findById(id);
    // The cache for the old and new slug (and id) must be cleared because findBySlug caches with both
    await this.invalidateCache(existing, updated);
    return updated;
  }

  async remove(id: string): Promise<void> {
    const product = await this.findById(id);
    await this.productRepository.remove(product);
    await this.invalidateCache(product);
  }

  /** Add a discount to the product. The updated product (with effective price) is returned. */
  async addDiscount(
    productId: string,
    dto: CreateDiscountDto,
  ): Promise<Product> {
    productId = productId.trim();
    const product = await this.findById(productId);
    const discount = this.discountRepository.create({
      productId: product.id,
      type: dto.type,
      value: dto.value,
      startDate: new Date(dto.startDate),
      endDate: new Date(dto.endDate),
      isActive: dto.isActive ?? true,
    });
    await this.discountRepository.save(discount);
    const updated = await this.findById(productId);
    await this.invalidateCache(updated);
    return updated;
  }

  /** Remove a discount from the product. */
  async removeDiscount(
    productId: string,
    discountId: string,
  ): Promise<Product> {
    productId = productId.trim();
    const discount = await this.discountRepository.findOne({
      where: { id: discountId, productId },
    });
    if (!discount) throw new NotFoundException("تخفیف یافت نشد");
    await this.discountRepository.remove(discount);
    const updated = await this.findById(productId);
    await this.invalidateCache(updated);
    return updated;
  }

  /** Delete a product image. If the primary image is deleted, the first remaining image becomes primary. */
  async deleteImage(productId: string, imageId: string): Promise<Product> {
    productId = productId.trim();
    const product = await this.findById(productId);
    const image = product.images?.find((img) => img.id === imageId);
    if (!image) throw new NotFoundException("تصویر محصول یافت نشد");

    await this.imageRepository.delete({ id: imageId, productId });

    // If the deleted image was primary, the first remaining image (lowest order) becomes primary.
    if (image.isPrimary) {
      const remaining = await this.imageRepository.find({
        where: { productId },
        order: { order: "ASC" },
      });
      if (remaining.length) {
        remaining[0].isPrimary = true;
        await this.imageRepository.save(remaining[0]);
      }
    }

    const updated = await this.findById(productId);
    await this.invalidateCache(updated);
    return updated;
  }

  /**
   * Reorder product images. The imageIds array is the new order; each image's order
   * becomes its index and the first image is marked as primary.
   */
  async reorderImages(productId: string, imageIds: string[]): Promise<Product> {
    productId = productId.trim();
    const product = await this.findById(productId);
    const existingIds = new Set(product.images?.map((img) => img.id));

    // Only ids that actually belong to this product are applied.
    const ordered = imageIds.filter((id) => existingIds.has(id));

    await Promise.all(
      ordered.map((id, index) =>
        this.imageRepository.update(
          { id, productId },
          { order: index, isPrimary: index === 0 },
        ),
      ),
    );

    const updated = await this.findById(productId);
    await this.invalidateCache(updated);
    return updated;
  }

  /**
   * Clears the list cache and the product-page cache. For each product, the slug and id keys
   * (both variants findBySlug caches with) and, if the slug changed, the previous
   * value are also removed.
   */
  private async invalidateCache(
    ...products: { id: string; slug: string }[]
  ): Promise<void> {
    const keys = new Set<string>(["products:all"]);
    for (const product of products) {
      if (!product) continue;
      keys.add(`product:slug:${product.id}`);
      keys.add(`product:slug:${product.slug}`);
    }
    await Promise.all([...keys].map((key) => this.cacheManager.del(key)));
  }
}
