import { inventoryEnabled, publicStock, rejectAggregateStock } from "../inventory/inventory-mode";
import type { ProductWarehouseStock } from "./entities/product.entity";
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from "@nestjs/common";
import { Workbook } from "exceljs";
import { InjectRepository } from "@nestjs/typeorm";
import { In, IsNull, Repository, SelectQueryBuilder } from "typeorm";
import { createHash } from "crypto";
import { Cache, CACHE_MANAGER } from "@nestjs/cache-manager";
import { Inject } from "@nestjs/common";
import { CollectionProduct } from "../collections/entities/collection-product.entity";
import { Product } from "./entities/product.entity";
import { ProductImage } from "./entities/product-image.entity";
import { ProductAttribute } from "./entities/product-attribute.entity";
import { Discount, DiscountType } from "./entities/discount.entity";
import { ProductRelatedProduct } from "./entities/product-related-product.entity";
import { computeEffectivePrice } from "./product-pricing.util";
import {
  normalizedColumn,
  parseSearchTerms,
  type SearchMode,
  type SearchTerms,
} from "./product-search.util";
import { Category } from "../categories/entities/category.entity";
import { Brand } from "../brands/entities/brand.entity";
import {
  CreateProductDto,
  CreateDiscountDto,
  FilterProductsDto,
} from "./dto/product.dto";
import {
  BULK_MAX_PRODUCTS,
  BulkProductAction,
  BulkProductsDto,
  type BulkProductsResult,
} from "./dto/bulk-products.dto";
import { UploadService } from "../upload/upload.service";
import { AuditLogService } from "../audit-log/audit-log.service";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";
import { diffFields } from "../audit-log/audit-diff";
import {
  paginated,
  type PaginatedResult,
} from "../../common/dto/paginated-result";
import slugify from "slugify";

/**
 * A product list page. `searchRelaxed` is set when the strict search matched nothing and these
 * are the results of the widened retry, so the storefront can label them as approximate instead
 * of presenting them as exact hits.
 */
export type ProductListResult = PaginatedResult<Product> & {
  searchRelaxed?: boolean;
};

/** What the header autocomplete needs: a few products plus the taxonomy that matched. */
export interface ProductSuggestResult {
  products: Product[];
  categories: { id: string; name: string; slug: string }[];
  brands: { id: string; name: string; slug: string }[];
  searchRelaxed: boolean;
}

export interface ImportProductsResult {
  total: number;
  created: number;
  skipped: number;
  errors: { row: number; reason: string }[];
}

/** "Low stock" threshold (aligned with low-stock in the dashboard overview). */
const LOW_STOCK_THRESHOLD = 10;

/** How many categories and how many brands the autocomplete offers alongside the products. */
const TAXONOMY_SUGGEST_LIMIT = 4;

/**
 * How long a public product-list page stays cached. Deliberately short: stock and discount
 * windows move on their own, without any mutation to bump the version below.
 */
const LIST_CACHE_TTL_MS = 60_000;

/** Holds the current version stamp that every product-list cache key is built on. */
const LIST_VERSION_KEY = "products:list:version";

/** The version stamp itself must outlive individual list entries (30 days). */
const LIST_VERSION_TTL_MS = 30 * 24 * 3600_000;

/** Optional columns an edit clears with an explicit null (a missing field keeps the value). */
const NULLABLE_PRODUCT_FIELDS = [
  "description",
  "sku",
  "brandId",
  "purchasePrice",
] as const;

/**
 * Product columns the list endpoints return. `description` is left out on purpose — it is a
 * TOAST-able text column that no product card renders — and added back only for the admin
 * table, which shows it as a subtitle.
 */
const LIST_PRODUCT_COLUMNS = [
  "p.id",
  "p.name",
  "p.slug",
  "p.basePrice",
  "p.stock",
  "p.sku",
  "p.isActive",
  "p.displayOrder",
  "p.categoryId",
  "p.brandId",
  "p.createdAt",
  "p.updatedAt",
];

/** Sort columns accepted from the client; anything else falls back to the default order. */
const SORTABLE_COLUMNS = ["createdAt", "basePrice", "name", "displayOrder"];

interface ExcelColumnMap {
  name?: number;
  price?: number;
  purchasePrice?: number;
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
    @InjectRepository(ProductRelatedProduct)
    private readonly relatedRepository: Repository<ProductRelatedProduct>,
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    @Inject(CACHE_MANAGER)
    private readonly cacheManager: Cache,
    private readonly uploadService: UploadService,
    private readonly auditLog: AuditLogService,
    private readonly storefront: StorefrontRevalidateService,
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

  /**
   * Fully replaces the product's curated related products with the submitted set.
   * Not sent (undefined) leaves them untouched; an empty array clears them.
   *
   * The submitted order is the display order — index becomes the `order` column — so the admin's
   * arrangement survives round-trips. Delete-then-insert (like syncAttributes) rather than loading
   * the product with its relation, because the link rows carry no state worth preserving.
   */
  private async syncRelatedProducts(
    productId: string,
    relatedProductIds?: string[],
  ): Promise<void> {
    if (relatedProductIds === undefined) return;
    await this.relatedRepository.delete({ productId });
    // A product may not suggest itself, and a duplicated id would violate the unique pair.
    const unique = [...new Set(relatedProductIds.filter(Boolean))].filter(
      (id) => id !== productId,
    );
    if (!unique.length) return;
    // Ignore ids that no longer exist, otherwise the whole save fails on a foreign key.
    const existing = await this.productRepository.findBy({ id: In(unique) });
    const known = new Set(existing.map((p) => p.id));
    const rows = unique
      .filter((id) => known.has(id))
      .map((relatedProductId, index) =>
        this.relatedRepository.create({
          productId,
          relatedProductId,
          order: index,
        }),
      );
    if (rows.length) await this.relatedRepository.save(rows);
  }

  /** Curated related products are stored unordered; the `order` column is the admin's arrangement. */
  private sortRelatedLinks(product: Product): void {
    product.relatedLinks?.sort((a, b) => a.order - b.order);
  }

  async create(
    dto: CreateProductDto,
    files?: Express.Multer.File[],
  ): Promise<Product> {
    rejectAggregateStock(dto.stock);
    const {
      images: _ignored,
      attributes,
      categoryIds,
      relatedProductIds,
      ...rest
    } = dto;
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
    await this.syncRelatedProducts(saved.id, relatedProductIds);
    if (primary && !saved.categoryId) {
      await this.productRepository.update(saved.id, { categoryId: primary });
    }
    await this.invalidateCache();
    const created = await this.findByIdAdmin(saved.id);
    this.auditLog.record({
      action: "product.create",
      entityType: "product",
      entityId: created.id,
      entityLabel: created.name,
      meta: {
        basePrice: Number(created.basePrice),
        purchasePrice: created.purchasePrice ?? null,
        stock: created.stock,
        isActive: created.isActive,
      },
    });
    return created;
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
    rejectAggregateStock(colMap.stock);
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
          // Left null when the column is missing or the cell is empty — an unknown cost
          // must not become a zero cost, which would report the whole price as profit.
          purchasePrice:
            colMap.purchasePrice !== undefined
              ? this.cellNumber(row.getCell(colMap.purchasePrice)) ?? null
              : null,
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
    this.auditLog.record({
      action: "product.import",
      entityType: "product",
      meta: {
        total: result.total,
        created: result.created,
        skipped: result.skipped,
        errors: result.errors.length,
      },
    });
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
      // Tested before `price`: "قیمت خرید" also contains "قیمت" and would be taken as the sale price.
      else if (
        map.purchasePrice === undefined &&
        has(v, ["قیمت خرید", "بهای تمام", "خرید", "purchase", "cost"])
      )
        map.purchasePrice = col;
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

  /**
   * Applies every list filter as a predicate on `products` alone — EXISTS subqueries rather than
   * joins — so the same set of conditions can drive a bare `COUNT(*)` and a bare id page. As soon
   * as a filter needs a join (the brand slug used to), the count degenerates into
   * COUNT(DISTINCT ...) over a fan-out of images × discounts rows.
   */
  private applyListFilters(
    qb: SelectQueryBuilder<Product>,
    filter: FilterProductsDto,
    includeInactive: boolean,
    searchMode: SearchMode = "all",
  ): void {
    // The public path returns only active products; the admin path returns all
    if (!includeInactive) qb.andWhere("p.isActive = true");
    // Explicit active/inactive filter (for the admin panel)
    if (filter.isActive !== undefined)
      qb.andWhere("p.isActive = :isActive", { isActive: filter.isActive });

    // Category filter based on the multi-valued product_categories relation (not just the primary
    // category). EXISTS keeps this a semi-join, so no row duplication. Arrays take precedence.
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
    // Brand slug goes through EXISTS instead of the `brand` join so this predicate is usable
    // by the join-free count and id queries.
    if (filter.brandSlugs?.length)
      qb.andWhere(
        "EXISTS (SELECT 1 FROM brands b WHERE b.id = p.brandId AND b.slug IN (:...brandSlugs))",
        { brandSlugs: filter.brandSlugs },
      );
    else if (filter.brandSlug)
      qb.andWhere(
        "EXISTS (SELECT 1 FROM brands b WHERE b.id = p.brandId AND b.slug = :brandSlug)",
        { brandSlug: filter.brandSlug },
      );

    if (filter.minPrice !== undefined)
      qb.andWhere("p.basePrice >= :minPrice", { minPrice: filter.minPrice });
    if (filter.maxPrice !== undefined)
      qb.andWhere("p.basePrice <= :maxPrice", { maxPrice: filter.maxPrice });

    // Stock status (in stock / out of stock / low). The legacy `inStock` is also supported.
    if (filter.stockStatus === "in_stock") qb.andWhere("p.stock > 0");
    else if (filter.stockStatus === "out_of_stock") qb.andWhere("p.stock <= 0");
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

    const terms = parseSearchTerms(filter.search);
    if (terms) this.applySearchFilter(qb, terms, searchMode);
  }

  /**
   * The search predicate. Every word has to be found *somewhere* on the product — its name, brand,
   * category, code, slug or description — which is what makes «غذای سگ رویال» work at all: the old
   * single `ILIKE '%…%'` required that whole phrase to sit contiguously inside one column, so any
   * query mixing a category with a brand returned nothing.
   *
   * Both sides are folded first (see product-search.util), so «رويال كنين» reaches «رویال‌کنین».
   * Brand and category go through EXISTS rather than a join, for the same reason the filters above
   * do: the count and the id page must stay join-free.
   *
   * `mode` is "all" for the normal AND search and "any" for the widened retry in {@link findAll}.
   */
  private applySearchFilter(
    qb: SelectQueryBuilder<Product>,
    terms: SearchTerms,
    mode: SearchMode,
  ): void {
    const clauses = terms.tokens.map((token, index) => {
      // Folding strips %, _ and \, so the pattern cannot carry a wildcard of its own.
      qb.setParameter(`searchTok${index}`, `%${token}%`);
      const like = `LIKE :searchTok${index}`;
      // Ordered cheapest and most likely first — Postgres stops at the first OR branch that holds,
      // and `description` is the TOAST-able one nobody matches on purpose.
      return `(
        ${normalizedColumn("p.name")} ${like}
        OR EXISTS (SELECT 1 FROM brands b WHERE b.id = p.brandId AND ${normalizedColumn("b.name")} ${like})
        OR EXISTS (SELECT 1 FROM product_categories pc JOIN categories c ON c.id = pc.category_id
                   WHERE pc.product_id = p.id AND ${normalizedColumn("c.name")} ${like})
        OR ${normalizedColumn("p.sku")} ${like}
        OR ${normalizedColumn("p.slug")} ${like}
        OR ${normalizedColumn("p.description")} ${like}
      )`;
    });

    qb.andWhere(`(${clauses.join(mode === "any" ? " OR " : " AND ")})`);
  }

  /**
   * Sorting: if a valid column is provided use it (with displayOrder as the tiebreak), otherwise
   * default = displayOrder DESC then createdAt DESC (so pinning works). `p.id` closes the order so
   * the id page and the hydration query below agree on ties, and paging can neither repeat nor
   * drop a product.
   */
  private applyListOrder(
    qb: SelectQueryBuilder<Product>,
    filter: FilterProductsDto,
  ): void {
    const dir = filter.sortOrder === "ASC" ? "ASC" : "DESC";
    const terms = parseSearchTerms(filter.search);

    // A search with no explicit sort is ordered by how well each product matched, not by
    // displayOrder — otherwise the product actually *named* after the query can sit pages below a
    // pinned one that merely mentions it in its description. displayOrder still breaks the ties
    // inside a band, so the curated ordering survives wherever relevance is equal.
    if (terms && !SORTABLE_COLUMNS.includes(filter.sortBy ?? "")) {
      this.applySearchOrder(qb, terms);
      qb.addOrderBy("p.displayOrder", "DESC")
        .addOrderBy("p.createdAt", "DESC")
        .addOrderBy("p.id", "ASC");
      return;
    }

    if (SORTABLE_COLUMNS.includes(filter.sortBy ?? "")) {
      qb.orderBy(`p.${filter.sortBy}`, dir);
      if (filter.sortBy !== "displayOrder")
        qb.addOrderBy("p.displayOrder", "DESC");
    } else {
      qb.orderBy("p.displayOrder", "DESC").addOrderBy("p.createdAt", "DESC");
    }
    qb.addOrderBy("p.id", "ASC");
  }

  /**
   * Relevance bands, best first: the product whose whole name *is* the query, then one whose name
   * starts with it, then one that contains it, then one whose name holds every word separately
   * («غذای خشک سگ رویال» vs. a name reading «غذای سگ رویال کنین خشک»), and last everything that
   * only matched on a brand, a category or the description.
   *
   * The token parameters are set here as well as in {@link applySearchFilter}: the hydration query
   * is ordered but not filtered, so it would otherwise reference parameters nobody bound.
   */
  private applySearchOrder(
    qb: SelectQueryBuilder<Product>,
    terms: SearchTerms,
  ): void {
    const name = normalizedColumn("p.name");
    terms.tokens.forEach((token, index) =>
      qb.setParameter(`searchTok${index}`, `%${token}%`),
    );
    qb.setParameter("searchPhrase", terms.phrase);
    qb.setParameter("searchPrefix", `${terms.phrase}%`);
    qb.setParameter("searchAnywhere", `%${terms.phrase}%`);

    const everyTokenInName = terms.tokens
      .map((_, index) => `${name} LIKE :searchTok${index}`)
      .join(" AND ");

    qb.orderBy(
      `CASE
         WHEN ${name} = :searchPhrase THEN 0
         WHEN ${name} LIKE :searchPrefix THEN 1
         WHEN ${name} LIKE :searchAnywhere THEN 2
         WHEN ${everyTokenInName} THEN 3
         ELSE 4
       END`,
      "ASC",
    );
  }

  /**
   * Cache key for one public list page. Built from the filter values rather than the raw query
   * string so that `?a=1&b=2` and `?b=2&a=1` — and array members in either order — land on the
   * same entry. The version stamp prefix is what makes invalidation possible: the key space has
   * one entry per filter permutation, far too many to delete individually.
   */
  private listCacheKey(
    filter: FilterProductsDto,
    page: number,
    limit: number,
    version: number,
  ): string {
    const sorted = (values?: string[]) =>
      values?.length ? [...values].sort() : undefined;
    const shape = {
      page,
      limit,
      categoryId: filter.categoryId,
      categoryIds: sorted(filter.categoryIds),
      categorySlug: filter.categorySlug,
      categorySlugs: sorted(filter.categorySlugs),
      brandId: filter.brandId,
      brandIds: sorted(filter.brandIds),
      brandSlug: filter.brandSlug,
      brandSlugs: sorted(filter.brandSlugs),
      minPrice: filter.minPrice,
      maxPrice: filter.maxPrice,
      search: filter.search?.trim().toLowerCase(),
      inStock: filter.inStock,
      stockStatus: filter.stockStatus,
      hasDiscount: filter.hasDiscount,
      isActive: filter.isActive,
      sortBy: filter.sortBy,
      sortOrder: filter.sortOrder,
    };
    const hash = createHash("sha1")
      .update(JSON.stringify(shape))
      .digest("hex");
    return `products:list:${version}:${hash}`;
  }

  /** Current list version, seeded on first use. */
  private async getListVersion(): Promise<number> {
    const current = await this.cacheManager.get<number>(LIST_VERSION_KEY);
    if (current) return current;
    const seed = Date.now();
    await this.cacheManager.set(LIST_VERSION_KEY, seed, LIST_VERSION_TTL_MS);
    return seed;
  }

  /**
   * Retires every cached list page at once by moving the version stamp. A timestamp rather than an
   * increment, so two concurrent mutations cannot read-modify-write their way back to a stale value.
   */
  async bumpListVersion(): Promise<void> {
    await this.cacheManager.set(
      LIST_VERSION_KEY,
      Date.now(),
      LIST_VERSION_TTL_MS,
    );
  }

  /**
   * The projection every product-card list shares: card columns plus the primary image, the
   * category/brand labels and only the discounts that are live right now. Callers add their own
   * `where` and ordering. Kept in one place so the list and the curated related list cannot drift.
   */
  private buildCardQuery(includeInactive: boolean): SelectQueryBuilder<Product> {
    return (
      this.productRepository
        .createQueryBuilder("p")
        // `purchasePrice` is select:false, so only the admin branch opts in — the public
        // card list can never carry the cost price even by accident.
        .select(
          includeInactive
            ? [...LIST_PRODUCT_COLUMNS, "p.description", "p.purchasePrice"]
            : LIST_PRODUCT_COLUMNS,
        )
        .leftJoin("p.category", "cat")
        .addSelect(["cat.id", "cat.name", "cat.slug"])
        .leftJoin("p.brand", "brand")
        .addSelect(["brand.id", "brand.name", "brand.slug"])
        .leftJoin("p.images", "img", "img.isPrimary = true")
        .addSelect([
          "img.id",
          "img.url",
          "img.thumbnailUrl",
          "img.mediumUrl",
          "img.altText",
          "img.order",
          "img.isPrimary",
        ])
        // Only discounts that are live right now: computeEffectivePrice ignores every other one,
        // so carrying a product's whole discount history just widened the join.
        .leftJoin(
          "p.discounts",
          "disc",
          "disc.isActive = true AND disc.startDate <= NOW() AND disc.endDate >= NOW()",
        )
        .addSelect([
          "disc.id",
          "disc.type",
          "disc.value",
          "disc.startDate",
          "disc.endDate",
          "disc.isActive",
        ])
    );
  }

  async findAll(
    filter: FilterProductsDto,
    includeInactive = false,
  ): Promise<ProductListResult> {
    const page = filter.page ?? 1;
    const limit = Math.min(filter.limit ?? 20, 100);

    // Only the public list is cached — the admin list must show an edit the moment it is saved.
    // The relaxed retry below is a pure function of the same filter, so one key covers both.
    const cacheKey = includeInactive
      ? null
      : this.listCacheKey(filter, page, limit, await this.getListVersion());
    if (cacheKey) {
      const cached = await this.cacheManager.get<ProductListResult>(cacheKey);
      if (cached) return cached;
    }

    let result: ProductListResult = await this.runList(
      filter,
      includeInactive,
      page,
      limit,
      "all",
    );

    // A multi-word search that matched nothing is almost always one word too specific
    // («غذای خشک سگ رویال ۴ کیلویی»). Rather than hand back an empty page, widen the search to
    // any-word and flag the result, so the storefront can present it as "nothing exact, but…".
    const terms = parseSearchTerms(filter.search);
    if (result.total === 0 && terms && terms.tokens.length > 1) {
      const relaxed = await this.runList(
        filter,
        includeInactive,
        page,
        limit,
        "any",
      );
      if (relaxed.total > 0) result = { ...relaxed, searchRelaxed: true };
    }

    if (cacheKey)
      await this.cacheManager.set(cacheKey, result, LIST_CACHE_TTL_MS);
    return result;
  }

  /** One pass of the list query at a given search strictness. Uncached — {@link findAll} owns that. */
  private async runList(
    filter: FilterProductsDto,
    includeInactive: boolean,
    page: number,
    limit: number,
    searchMode: SearchMode,
  ): Promise<PaginatedResult<Product>> {
    // Count and the id page carry the same predicates but neither joins, so the count is a plain
    // COUNT(*) and the id page can stop as soon as it has `limit` rows. They are independent, so
    // they cost one round-trip between them instead of two.
    const countQb = this.productRepository
      .createQueryBuilder("p")
      .select("COUNT(1)", "count");
    this.applyListFilters(countQb, filter, includeInactive, searchMode);

    const idQb = this.productRepository
      .createQueryBuilder("p")
      .select("p.id", "id")
      .offset((page - 1) * limit)
      .limit(limit);
    this.applyListFilters(idQb, filter, includeInactive, searchMode);
    this.applyListOrder(idQb, filter);

    const [countRow, idRows] = await Promise.all([
      countQb.getRawOne<{ count: string }>(),
      idQb.getRawMany<{ id: string }>(),
    ]);
    const total = Number(countRow?.count ?? 0);
    const ids = idRows.map((row) => row.id);

    let items: Product[] = [];
    if (ids.length) {
      // Hydration is the only query that joins, and it is bounded to the `limit` products of this
      // page — so the join fan-out can no longer grow with the size of the filtered set.
      const itemsQb = this.buildCardQuery(includeInactive).whereInIds(ids);
      this.applyListOrder(itemsQb, filter);

      items = await itemsQb.getMany();
      items.forEach((p) => this.applyDiscount(p));
    }

    return paginated(items, total, page, limit);
  }

  /**
   * Header autocomplete: the top few products for a query, plus the categories and brands whose
   * own names matched — someone typing «رویال» wants the brand page offered alongside products,
   * and «سگ» the category. Products go through {@link findAll}, so the suggestions are ranked and
   * cached exactly like the results page the shopper lands on next.
   */
  async suggest(rawQuery: string, limit = 6): Promise<ProductSuggestResult> {
    const terms = parseSearchTerms(rawQuery);
    if (!terms)
      return { products: [], categories: [], brands: [], searchRelaxed: false };

    const [products, categories, brands] = await Promise.all([
      this.findAll({
        search: rawQuery,
        page: 1,
        limit: Math.min(Math.max(limit, 1), 10),
      }),
      this.matchTaxonomy("categories", terms),
      this.matchTaxonomy("brands", terms),
    ]);

    return {
      products: products.data,
      categories,
      brands,
      searchRelaxed: products.searchRelaxed ?? false,
    };
  }

  /**
   * Active categories/brands whose name contains every word of the query. Ordered by name length
   * so the narrowest node that still matches — «غذای خشک سگ» over «سگ» for a two-word query — is
   * not buried under its own parent.
   */
  private matchTaxonomy(
    table: "categories" | "brands",
    terms: SearchTerms,
  ): Promise<{ id: string; name: string; slug: string }[]> {
    const folded = normalizedColumn("name");
    const where = terms.tokens
      .map((_, index) => `${folded} LIKE $${index + 1}`)
      .join(" AND ");

    return this.productRepository.manager.query(
      `SELECT id, name, slug FROM ${table}
        WHERE "isActive" = true AND ${where}
        ORDER BY length(name) ASC
        LIMIT ${TAXONOMY_SUGGEST_LIMIT}`,
      terms.tokens.map((token) => `%${token}%`),
    );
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

  /**
   * The admin-curated "buy together" list for one product, in the admin's own order.
   *
   * Deliberately not a `findAll` filter: findAll orders by displayOrder/createdAt on `products`
   * alone (so its count and id queries can stay join-free), which would silently discard the
   * curated order. So the link rows are read first — already sorted — and the card projection is
   * then re-sorted in memory to match them.
   */
  async findRelated(productId: string, limit = 12): Promise<Product[]> {
    const version = await this.getListVersion();
    const cacheKey = `products:related:${version}:${productId}:${limit}`;
    const cached = await this.cacheManager.get<Product[]>(cacheKey);
    if (cached) return cached;

    const links = await this.relatedRepository.find({
      where: { productId },
      order: { order: "ASC" },
    });
    let cards = await this.findCardsByIds(links.map((link) => link.relatedProductId));
    if (!cards.length) {
      const defaults = await this.productRepository.manager.find(CollectionProduct, {
        where: { collection: { isRelatedDefault: true, isActive: true } },
        order: { order: "ASC" },
      });
      cards = await this.findCardsByIds(
        defaults.map((item) => item.productId).filter((id) => id !== productId),
      );
    }
    const ordered = cards.slice(0, Math.min(limit, 100));

    await this.cacheManager.set(cacheKey, ordered, LIST_CACHE_TTL_MS);
    return ordered;
  }

  /**
   * Card projections (with their live price) for an admin-curated list of product ids, in the
   * order given. Inactive or deleted products are dropped. Shared by the related products and the
   * home collections, so every curated strip prices its cards exactly like the product list.
   */
  async findCardsByIds(ids: string[]): Promise<Product[]> {
    if (!ids.length) return [];
    const items = await this.buildCardQuery(false)
      .whereInIds(ids)
      .andWhere("p.isActive = true")
      .getMany();
    items.forEach((p) => this.applyDiscount(p));

    // Restore the curated order (and drop anything that was filtered out as inactive).
    const byId = new Map(items.map((p) => [p.id, p]));
    return ids.map((id) => byId.get(id)).filter((p): p is Product => !!p);
  }

  async findBySlug(identifier: string): Promise<Product> {
    const cacheKey = `product:slug:${identifier}`;
    const cached = await this.cacheManager.get<Product>(cacheKey);
    // The discount is recomputed on every read: the entry lives an hour, and a scheduled discount
    // that starts or ends inside that hour would otherwise show the wrong price. The cached
    // product carries all its discounts, so this is a cheap loop, not a query.
    if (cached) return this.applyDiscount(cached);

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
    if (inventoryEnabled()) product.warehouses = await this.warehouseStock(product.id);
    // Safe to cache with the warehouses: every stock change (reserve, release, ship, adjust,
    // transfer) clears this entry through invalidateProductsById.
    await this.cacheManager.set(cacheKey, product, 3600000);
    return product;
  }

  /** Every active warehouse with this product's public stock level there (see publicStock). */
  private async warehouseStock(productId: string): Promise<ProductWarehouseStock[]> {
    const rows: { id: string; name: string; city: string; province: string; serviceCities: string[]; available: number }[] =
      await this.productRepository.manager.query(
        `SELECT w.id, w.name, w.city, w.province, w.service_cities AS "serviceCities",
                COALESCE(i.on_hand - i.reserved, 0)::int AS available
           FROM warehouses w
           LEFT JOIN warehouse_inventory i ON i.warehouse_id = w.id AND i.product_id = $1
          WHERE w.active
          ORDER BY w.sort_order, w.id`,
        [productId],
      );
    return rows.map(({ available, ...w }) => ({ ...w, ...publicStock(available) }));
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
        // Only the admin form reads these — findBySlug (the cached public page) leaves them out.
        relatedLinks: { relatedProduct: true },
      },
    });
    if (!product) throw new NotFoundException("محصول یافت نشد");
    this.sortImages(product);
    this.sortRelatedLinks(product);
    return this.applyDiscount(product);
  }

  /**
   * Fetch a product by id for the admin panel — unlike findBySlug it has no
   * isActive filter and does not cache, so inactive products are also available
   * for editing. Returns all relations (attributes/images) plus the cost price.
   *
   * The cost price comes from a second one-column query rather than from `findById`:
   * it is a `select: false` column, and reading it through the shared relation query
   * would put it on the customer-facing paths too.
   */
  async findByIdAdmin(id: string): Promise<Product> {
    const [product, cost] = await Promise.all([
      this.findById(id),
      this.productRepository
        .createQueryBuilder("p")
        .select("p.purchasePrice", "purchasePrice")
        .where("p.id = :id", { id: id.trim() })
        .getRawOne<{ purchasePrice: string | null }>(),
    ]);
    product.purchasePrice =
      cost?.purchasePrice == null ? null : Number(cost.purchasePrice);
    return product;
  }

  async update(
    id: string,
    dto: Partial<CreateProductDto>,
    files?: Express.Multer.File[],
  ): Promise<Product> {
    rejectAggregateStock(dto.stock);
    id = id.trim();
    // The cost price is a select:false column; it is read alongside (not after) the product and
    // only when the request edits it, so the activity log can show its previous value.
    const [existing, previousCost] = await Promise.all([
      this.findById(id),
      dto.purchasePrice !== undefined
        ? this.productRepository
            .createQueryBuilder("p")
            .select("p.purchasePrice", "purchasePrice")
            .where("p.id = :id", { id })
            .getRawOne<{ purchasePrice: string | null }>()
        : undefined,
    ]);
    // Only scalar columns are passed to update; relations are managed separately.
    // Fields not sent (undefined/null) or empty strings are ignored so
    // the product's previous value is kept (instead of overwriting with an empty value).
    const {
      attributes,
      categoryIds,
      relatedProductIds,
      images: _img,
      ...scalar
    } = dto;
    const patch = Object.fromEntries(
      Object.entries(scalar).filter(
        ([, v]) => v !== undefined && v !== null && v !== "",
      ),
    );
    // The filter above drops nulls so an unsent field keeps its value, but the optional
    // columns below must be clearable (cost price back to "unknown", no brand, …) — an
    // explicit null says so.
    for (const key of NULLABLE_PRODUCT_FIELDS) {
      if (dto[key] === null) patch[key] = null;
    }
    if (Object.keys(patch).length) {
      await this.productRepository.update(id, patch);
    }

    await this.syncAttributes(id, attributes);
    await this.syncRelatedProducts(id, relatedProductIds);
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

    const updated = await this.findByIdAdmin(id);
    // The cache for the old and new slug (and id) must be cleared because findBySlug caches with both
    await this.invalidateCache(existing, updated);
    this.recordProductUpdate(existing, previousCost?.purchasePrice, patch, updated, {
      attributes,
      relatedProductIds,
      imagesAdded: files?.length ?? 0,
    });
    return updated;
  }

  async remove(id: string): Promise<void> {
    const product = await this.findById(id);
    await this.productRepository.remove(product);
    await this.invalidateCache(product);
    this.auditLog.record({
      action: "product.delete",
      entityType: "product",
      entityId: id,
      entityLabel: product.name,
      meta: { sku: product.sku ?? null, basePrice: Number(product.basePrice) },
    });
  }

  /**
   * Activity-log entry of a product edit, built only from data the update already loaded:
   * scalar fields as before/after pairs, categories by name, attributes and related products as
   * a changed flag.
   */
  private recordProductUpdate(
    existing: Product,
    previousCost: string | null | undefined,
    patch: Record<string, unknown>,
    updated: Product,
    extra: {
      attributes?: { key: string; value: string }[];
      relatedProductIds?: string[];
      imagesAdded: number;
    },
  ): void {
    const before = {
      ...existing,
      purchasePrice: previousCost == null ? null : Number(previousCost),
    };
    const changes = diffFields(before, patch, Object.keys(patch), {
      textFields: ["description"],
    });

    const names = (cats?: Category[]) =>
      (cats ?? []).map((c) => c.name).sort();
    const beforeCats = names(existing.categories);
    const afterCats = names(updated.categories);
    if (beforeCats.join("|") !== afterCats.join("|")) {
      changes.categories = { from: beforeCats, to: afterCats };
    }

    if (extra.attributes !== undefined) {
      const flat = (list: { key: string; value: string }[]) =>
        list
          .filter((a) => a.key && a.value)
          .map((a) => `${a.key}=${a.value}`)
          .sort()
          .join("|");
      if (flat(existing.attributes ?? []) !== flat(extra.attributes)) {
        changes.attributes = { changed: true };
      }
    }
    if (extra.relatedProductIds !== undefined) {
      const beforeRelated = (existing.relatedLinks ?? [])
        .map((l) => l.relatedProductId)
        .join("|");
      if (beforeRelated !== extra.relatedProductIds.join("|")) {
        changes.relatedProducts = { changed: true };
      }
    }

    this.auditLog.record({
      action: "product.update",
      entityType: "product",
      entityId: updated.id,
      entityLabel: updated.name,
      changes,
      meta: extra.imagesAdded ? { imagesAdded: extra.imagesAdded } : null,
    });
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
    this.auditLog.record({
      action: "product.discount_add",
      entityType: "product",
      entityId: product.id,
      entityLabel: product.name,
      meta: {
        type: dto.type,
        value: dto.value,
        startDate: dto.startDate,
        endDate: dto.endDate,
        isActive: dto.isActive ?? true,
      },
    });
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
    this.auditLog.record({
      action: "product.discount_remove",
      entityType: "product",
      entityId: productId,
      entityLabel: updated.name,
      meta: {
        type: discount.type,
        value: Number(discount.value),
        startDate: discount.startDate,
        endDate: discount.endDate,
      },
    });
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
   * Retires every cached product list, and the product-page cache for the products given. For each
   * product, the slug and id keys (both variants findBySlug caches with) and, if the slug changed,
   * the previous value are removed.
   */
  /**
   * Every product id matching the filter — what "select all results" in the admin table needs, so
   * a bulk action can reach past the page in front of the admin. Reuses the list's own predicates
   * and ordering, and is capped: one click must not be able to ask for an unbounded set.
   */
  async listIds(
    filter: FilterProductsDto,
  ): Promise<{ ids: string[]; total: number }> {
    const countQb = this.productRepository
      .createQueryBuilder("p")
      .select("COUNT(1)", "count");
    this.applyListFilters(countQb, filter, true);

    const idQb = this.productRepository
      .createQueryBuilder("p")
      .select("p.id", "id")
      .limit(BULK_MAX_PRODUCTS);
    this.applyListFilters(idQb, filter, true);
    this.applyListOrder(idQb, filter);

    const [countRow, rows] = await Promise.all([
      countQb.getRawOne<{ count: string }>(),
      idQb.getRawMany<{ id: string }>(),
    ]);
    return {
      ids: rows.map((row) => row.id),
      total: Number(countRow?.count ?? 0),
    };
  }

  /**
   * One action applied to many products at once. Ids that no longer exist — or that could not be
   * deleted — come back in `skipped` rather than failing the whole call, so a stale selection
   * never costs the admin the rest of the batch.
   */
  async bulkUpdate(dto: BulkProductsDto): Promise<BulkProductsResult> {
    if (dto.action === BulkProductAction.SET_STOCK) rejectAggregateStock(dto.stock);
    const ids = [...new Set(dto.ids)];
    const products = await this.productRepository.find({
      where: { id: In(ids) },
      select: { id: true, slug: true, name: true },
    });
    const found = new Set(products.map((product) => product.id));
    const skipped = ids
      .filter((id) => !found.has(id))
      .map((id) => ({ id, reason: "محصول یافت نشد" }));
    const targets = products.map((product) => product.id);

    if (dto.action === BulkProductAction.DELETE) {
      // Deleting goes one product at a time: `remove` also drops the images and writes its own
      // log entry, and one product still referenced by a past order must not abort the rest.
      let deleted = 0;
      for (const product of products) {
        try {
          await this.remove(product.id);
          deleted++;
        } catch (error) {
          skipped.push({ id: product.id, reason: this.deleteFailure(error) });
        }
      }
      this.recordBulk(dto, deleted, targets);
      return { requested: ids.length, affected: deleted, skipped };
    }

    if (!targets.length) return { requested: ids.length, affected: 0, skipped };

    let affected = 0;
    await this.productRepository.manager.transaction(async (manager) => {
      switch (dto.action) {
        case BulkProductAction.SET_STOCK: {
          const res = await manager.update(
            Product,
            { id: In(targets) },
            { stock: dto.stock },
          );
          affected = res.affected ?? targets.length;
          break;
        }
        case BulkProductAction.SET_ACTIVE: {
          const res = await manager.update(
            Product,
            { id: In(targets) },
            { isActive: dto.isActive },
          );
          affected = res.affected ?? targets.length;
          break;
        }
        case BulkProductAction.SET_BRAND: {
          const brand = await manager.findOneBy(Brand, { id: dto.brandId! });
          if (!brand) throw new NotFoundException("برند یافت نشد");
          const res = await manager.update(
            Product,
            { id: In(targets) },
            { brandId: dto.brandId },
          );
          affected = res.affected ?? targets.length;
          break;
        }
        case BulkProductAction.ADD_CATEGORY: {
          const category = await manager.findOneBy(Category, {
            id: dto.categoryId!,
          });
          if (!category) throw new NotFoundException("دسته‌بندی یافت نشد");
          // Added to the multi-category set without removing the links a product already has: a
          // bulk edit must not silently drop assignments the admin cannot see from the table.
          // Pairs that are already there are left alone rather than re-inserted.
          await manager.query(
            `INSERT INTO product_categories (product_id, category_id)
             SELECT unnest($1::uuid[]), $2::uuid
             ON CONFLICT DO NOTHING`,
            [targets, dto.categoryId],
          );
          // The primary category is only filled in where there is none, for the same reason.
          await manager.update(
            Product,
            { id: In(targets), categoryId: IsNull() },
            { categoryId: dto.categoryId },
          );
          affected = targets.length;
          break;
        }
        case BulkProductAction.SET_DISCOUNT: {
          const discount = dto.discount!;
          // The new discount replaces whatever each product had: computeEffectivePrice picks the
          // deepest live one, so leaving the old rows would make the bulk price unpredictable.
          await manager.delete(Discount, { productId: In(targets) });
          await manager.insert(
            Discount,
            targets.map((productId) => ({
              productId,
              type: discount.type,
              value: discount.value,
              startDate: new Date(discount.startDate),
              endDate: new Date(discount.endDate),
              isActive: discount.isActive ?? true,
            })),
          );
          affected = targets.length;
          break;
        }
        case BulkProductAction.CLEAR_DISCOUNT: {
          await manager.delete(Discount, { productId: In(targets) });
          // Counted in products, not in the discount rows that happened to be there.
          affected = targets.length;
          break;
        }
      }
    });

    await this.invalidateCache(...products);
    this.recordBulk(dto, affected, targets);
    return { requested: ids.length, affected, skipped };
  }

  /** One activity-log entry per bulk call — a row per product would bury everything else. */
  private recordBulk(
    dto: BulkProductsDto,
    affected: number,
    ids: string[],
  ): void {
    const { ids: _ids, action, ...payload } = dto;
    this.auditLog.record({
      action: `product.bulk_${action}`,
      entityType: "product",
      meta: { count: affected, ids: ids.slice(0, 50), ...payload },
    });
  }

  /** Why a product in a bulk delete could not go — the common case is a past order using it. */
  private deleteFailure(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    if (/foreign key|violates|constraint/i.test(message))
      return "در سفارش‌های ثبت‌شده استفاده شده است";
    return "حذف نشد";
  }

  /**
   * For stock changes made outside this module (an order reserving stock, or an unpaid order
   * giving it back): the cached product and the storefront page would otherwise keep showing the
   * old stock until they expire.
   */
  async invalidateProductsById(ids: string[]): Promise<void> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return;
    const products = await this.productRepository.find({
      where: { id: In(unique) },
      select: { id: true, slug: true },
    });
    await this.invalidateCache(...products);
  }

  private async invalidateCache(
    ...products: { id: string; slug: string }[]
  ): Promise<void> {
    const keys = new Set<string>();
    const storefrontTags = new Set<string>(["products"]);
    for (const product of products) {
      if (!product) continue;
      keys.add(`product:slug:${product.id}`);
      keys.add(`product:slug:${product.slug}`);
      // Same tag the storefront's getProductBySlug uses; the old slug is included after a rename.
      storefrontTags.add(`product:${product.slug}`);
    }
    await Promise.all([
      // Cached list pages are keyed per filter permutation, so they are retired by version
      // rather than deleted one by one.
      this.bumpListVersion(),
      ...[...keys].map((key) => this.cacheManager.del(key)),
    ]);
    // Only after Redis is cleared, so the storefront re-renders from fresh data. Not awaited:
    // the write is done either way, and the storefront may be slow or down.
    void this.storefront.revalidateMany([...storefrontTags]);
  }
}
