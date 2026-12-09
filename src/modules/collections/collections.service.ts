import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, In, Repository } from "typeorm";
import { Collection } from "./entities/collection.entity";
import { CollectionProduct } from "./entities/collection-product.entity";
import { Product } from "../products/entities/product.entity";
import { ProductsService } from "../products/products.service";
import { CreateCollectionDto } from "./dto/collection.dto";
import { paginated } from "../../common/dto/paginated-result";
import { AuditLogService } from "../audit-log/audit-log.service";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";

/** Storefront cache tag of the home strips and the collection pages. */
export const COLLECTIONS_TAG = "collections";

/** Cards per home strip; the collection page shows the whole list. */
const HOME_STRIP_LIMIT = 100;

/** A collection as the storefront reads it: its cards already priced and in the curated order. */
export type PublicCollection = Omit<Collection, "items"> & { products: Product[] };

@Injectable()
export class CollectionsService {
  constructor(
    @InjectRepository(Collection)
    private readonly collectionRepository: Repository<Collection>,
    @InjectRepository(CollectionProduct)
    private readonly itemRepository: Repository<CollectionProduct>,
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    private readonly productsService: ProductsService,
    private readonly dataSource: DataSource,
    private readonly auditLog: AuditLogService,
    private readonly storefront: StorefrontRevalidateService,
  ) {}

  // ─── Public ────────────────────────────────────────────────────────────────

  /** Active collections without their products (navigation, sitemap). */
  async findAll() {
    return this.collectionRepository.find({
      where: { isActive: true },
      order: { homeOrder: "ASC", createdAt: "DESC" },
    });
  }

  /**
   * The home strips: active collections switched to «نمایش در صفحه‌ی اصلی», in their home order,
   * each with up to HOME_STRIP_LIMIT priced cards. A collection left with no active product is
   * dropped so the home page never shows an empty strip.
   */
  async findHome(): Promise<PublicCollection[]> {
    const collections = await this.collectionRepository.find({
      where: { isActive: true, showOnHome: true },
      order: { homeOrder: "ASC", createdAt: "DESC" },
    });
    const withProducts = await Promise.all(
      collections.map(async (collection) => ({
        ...collection,
        products: await this.cardsOf(collection.id, HOME_STRIP_LIMIT),
      })),
    );
    return withProducts.filter((collection) => collection.products.length > 0);
  }

  /** The public collection page. Inactive collections are not found. */
  async findBySlug(slug: string): Promise<PublicCollection> {
    const collection = await this.collectionRepository.findOne({
      where: { slug, isActive: true },
    });
    if (!collection) throw new NotFoundException("مجموعه یافت نشد");
    return { ...collection, products: await this.cardsOf(collection.id) };
  }

  // ─── Admin ─────────────────────────────────────────────────────────────────

  /** All collections (including inactive) with their product count — admin list. */
  async findAllAdmin(page = 1, limit = 20) {
    const [data, total] = await this.collectionRepository.findAndCount({
      order: { homeOrder: "ASC", createdAt: "DESC" },
      skip: (page - 1) * limit,
      take: limit,
    });
    const counts = data.length
      ? await this.itemRepository
          .createQueryBuilder("ci")
          .select("ci.collectionId", "collectionId")
          .addSelect("COUNT(*)", "count")
          .where("ci.collectionId IN (:...ids)", { ids: data.map((c) => c.id) })
          .groupBy("ci.collectionId")
          .getRawMany<{ collectionId: string; count: string }>()
      : [];
    const countById = new Map(counts.map((row) => [row.collectionId, Number(row.count)]));
    return paginated(
      data.map((c) => ({ ...c, productCount: countById.get(c.id) ?? 0 })),
      total,
      page,
      limit,
    );
  }

  /** One collection for the edit form: its products (any status) in the curated order. */
  async findByIdAdmin(id: string) {
    const collection = await this.collectionRepository.findOne({ where: { id } });
    if (!collection) throw new NotFoundException("مجموعه یافت نشد");
    const items = await this.itemRepository.find({
      where: { collectionId: id },
      relations: { product: { images: true } },
      order: { order: "ASC" },
    });
    return {
      ...collection,
      products: items
        .filter((item) => item.product)
        .map(({ product }) => ({
          id: product.id,
          name: product.name,
          isActive: product.isActive,
          imageUrl:
            (product.images?.find((img) => img.isPrimary) ?? product.images?.[0])?.url ?? null,
        })),
    };
  }

  async create(dto: CreateCollectionDto) {
    const { productIds, ...rest } = dto;
    const saved = await this.dataSource.transaction(async (manager) => {
      if (rest.isRelatedDefault) {
        await manager.update(Collection, { isRelatedDefault: true }, { isRelatedDefault: false });
      }
      const collection = await manager.save(manager.create(Collection, rest));
      await this.syncProducts(manager.getRepository(CollectionProduct), collection.id, productIds);
      return collection;
    });
    this.auditLog.record({
      action: "collection.create",
      entityType: "collection",
      entityId: saved.id,
      entityLabel: saved.name,
      meta: this.auditMeta(saved, productIds),
    });
    await this.refreshCollections(saved.isRelatedDefault);
    return this.findByIdAdmin(saved.id);
  }

  async update(id: string, dto: Partial<CreateCollectionDto>) {
    const existing = await this.collectionRepository.findOne({ where: { id } });
    if (!existing) throw new NotFoundException("مجموعه یافت نشد");
    const { productIds, ...rest } = dto;

    await this.dataSource.transaction(async (manager) => {
      if (rest.isRelatedDefault) {
        await manager.update(Collection, { isRelatedDefault: true }, { isRelatedDefault: false });
      }
      if (Object.keys(rest).length) await manager.update(Collection, id, rest);
      await this.syncProducts(manager.getRepository(CollectionProduct), id, productIds);
    });

    const updated = await this.findByIdAdmin(id);
    this.auditLog.record({
      action: "collection.update",
      entityType: "collection",
      entityId: id,
      entityLabel: updated.name,
      meta: this.auditMeta(updated, productIds),
    });
    await this.refreshCollections(existing.isRelatedDefault || updated.isRelatedDefault);
    return updated;
  }

  async remove(id: string): Promise<void> {
    const existing = await this.collectionRepository.findOne({ where: { id } });
    if (!existing) throw new NotFoundException("مجموعه یافت نشد");
    // The join rows go with it (ON DELETE CASCADE on collection_products).
    await this.collectionRepository.delete(id);
    this.auditLog.record({
      action: "collection.delete",
      entityType: "collection",
      entityId: id,
      entityLabel: existing.name,
    });
    await this.refreshCollections(existing.isRelatedDefault);
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  /** The collection's priced, active cards in the curated order. */
  private async cardsOf(collectionId: string, limit?: number): Promise<Product[]> {
    const items = await this.itemRepository.find({
      where: { collectionId },
      order: { order: "ASC" },
    });
    // Inactive products are dropped by the lookup, so the cut comes after it.
    const cards = await this.productsService.findCardsByIds(items.map((i) => i.productId));
    return limit ? cards.slice(0, limit) : cards;
  }

  /**
   * Replaces the collection's product list. The submitted order is the display order (index ->
   * `order`). Unknown ids are ignored so a product deleted meanwhile does not fail the save on a
   * foreign key; `undefined` leaves the list untouched.
   */
  private async syncProducts(
    repo: Repository<CollectionProduct>,
    collectionId: string,
    productIds?: string[],
  ): Promise<void> {
    if (productIds === undefined) return;
    await repo.delete({ collectionId });
    const unique = [...new Set(productIds.filter(Boolean))];
    if (!unique.length) return;
    const existing = await this.productRepository.findBy({ id: In(unique) });
    const known = new Set(existing.map((p) => p.id));
    const rows = unique
      .filter((productId) => known.has(productId))
      .map((productId, order) => repo.create({ collectionId, productId, order }));
    if (rows.length) await repo.insert(rows);
  }

  private async refreshCollections(affectsRelated: boolean) {
    if (affectsRelated) {
      await this.productsService.bumpListVersion();
      await this.storefront.revalidateMany([COLLECTIONS_TAG, "products"]);
      return;
    }
    await this.storefront.revalidate(COLLECTIONS_TAG);
  }

  private auditMeta(
    collection: Pick<Collection, "isActive" | "showOnHome" | "homeOrder">,
    productIds?: string[],
  ) {
    return {
      isActive: collection.isActive,
      showOnHome: collection.showOnHome,
      homeOrder: collection.homeOrder,
      ...(productIds ? { productCount: productIds.length } : {}),
    };
  }
}
