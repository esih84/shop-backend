import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { ILike, Repository } from "typeorm";
import { CustomerTag } from "./entities/customer-tag.entity";
import { User } from "../users/entities/user.entity";
import { AuditLogService } from "../audit-log/audit-log.service";
import { normalizePersian } from "../../common/utils/persian-text";
import {
  CreateCustomerTagDto,
  ListCustomerTagsDto,
  UpdateCustomerTagDto,
} from "./dto/customer-tag.dto";

/**
 * Cap per customer. Tags are meant to be scanned at a glance in a table cell and in the order
 * dialog; past a dozen or so the badges stop being readable and the operator should be using a
 * segment or a note instead.
 */
export const MAX_TAGS_PER_CUSTOMER = 15;

/**
 * What the panel actually renders. Deliberately narrower than the entity: these rows are
 * attached to every customer of every page, so the timestamps are dead weight.
 */
export type CustomerTagSummary = Pick<
  CustomerTag,
  "id" | "name" | "color" | "description" | "sortOrder" | "isActive"
>;

const TAG_SUMMARY_COLUMNS = `t.id, t.name, t.color, t.description,
   t.sort_order AS "sortOrder", t.is_active AS "isActive"`;

@Injectable()
export class CustomerTagsService {
  constructor(
    @InjectRepository(CustomerTag)
    private readonly tagRepo: Repository<CustomerTag>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly auditLog: AuditLogService,
  ) {}

  // ---- Tag definitions ----

  findAll(filter: ListCustomerTagsDto = {}): Promise<CustomerTag[]> {
    const term = filter.search?.trim();
    const where: Record<string, unknown> = {};
    if (term) where.name = ILike(`%${term}%`);
    if (!filter.includeInactive) where.isActive = true;
    return this.tagRepo.find({
      where,
      order: { sortOrder: "ASC", name: "ASC" },
    });
  }

  async findOne(id: string): Promise<CustomerTag> {
    const tag = await this.tagRepo.findOne({ where: { id } });
    if (!tag) throw new NotFoundException("تگ یافت نشد");
    return tag;
  }

  /**
   * Number of customers carrying each tag. Every tag appears even at zero, so an unused one is
   * visibly unused rather than missing from the list.
   */
  async counts(): Promise<Record<string, number>> {
    const tags = await this.tagRepo.find({ select: { id: true } });
    const rows = await this.tagRepo.manager.query<
      Array<{ tagId: string; count: number }>
    >(
      `SELECT tag_id AS "tagId", COUNT(*)::int AS count
         FROM customer_tag_links
        GROUP BY tag_id`,
    );

    const result: Record<string, number> = {};
    for (const tag of tags) result[tag.id] = 0;
    for (const row of rows) result[row.tagId] = Number(row.count);
    return result;
  }

  async create(dto: CreateCustomerTagDto): Promise<CustomerTag> {
    const name = cleanName(dto.name);
    const normalizedName = normalizePersian(name);
    await this.assertNameFree(normalizedName);

    return this.tagRepo.save(
      this.tagRepo.create({
        ...dto,
        name,
        normalizedName,
        description: dto.description?.trim() || null,
      }),
    );
  }

  async update(id: string, dto: UpdateCustomerTagDto): Promise<CustomerTag> {
    const tag = await this.findOne(id);
    const merged = this.tagRepo.merge(tag, {
      ...dto,
      description:
        dto.description === undefined
          ? tag.description
          : dto.description?.trim() || null,
    });

    if (dto.name !== undefined) {
      merged.name = cleanName(dto.name);
      merged.normalizedName = normalizePersian(merged.name);
      if (merged.normalizedName !== tag.normalizedName) {
        await this.assertNameFree(merged.normalizedName);
      }
    }

    return this.tagRepo.save(merged);
  }

  /** The links go with it through ON DELETE CASCADE — the panel warns with the count first. */
  async remove(id: string): Promise<void> {
    const tag = await this.findOne(id);
    await this.tagRepo.delete(tag.id);
  }

  /**
   * Resolves a typed name to a tag, creating it when it is new. Lets the picker offer
   * "make the tag" inline without sending the operator to the management page.
   */
  async findOrCreateByName(rawName: string): Promise<CustomerTag> {
    const name = cleanName(rawName);
    if (!name) throw new BadRequestException("نام تگ خالی است");
    const normalizedName = normalizePersian(name);

    // orIgnore: two admins racing on the same new tag must not fail on the unique index.
    await this.tagRepo
      .createQueryBuilder()
      .insert()
      .into(CustomerTag)
      .values({ name, normalizedName })
      .orIgnore()
      .execute();

    const tag = await this.tagRepo.findOne({ where: { normalizedName } });
    if (!tag) throw new BadRequestException("ساخت تگ انجام نشد");
    return tag;
  }

  // ---- Assignment ----

  /** Tags of one customer, in display order. */
  findByUser(userId: string): Promise<CustomerTagSummary[]> {
    return this.tagRepo.manager.query<CustomerTagSummary[]>(
      `SELECT ${TAG_SUMMARY_COLUMNS}
         FROM customer_tag_links l
         JOIN customer_tags t ON t.id = l.tag_id
        WHERE l.user_id = $1
        ORDER BY t.sort_order ASC, t.name ASC`,
      [userId],
    );
  }

  /**
   * Tags of many customers in a single query — this is what keeps the customers list at two
   * queries instead of one per row.
   */
  async mapByUsers(
    userIds: string[],
  ): Promise<Map<string, CustomerTagSummary[]>> {
    const byUser = new Map<string, CustomerTagSummary[]>();
    if (!userIds.length) return byUser;

    const rows = await this.tagRepo.manager.query<
      Array<CustomerTagSummary & { userId: string }>
    >(
      `SELECT l.user_id AS "userId", ${TAG_SUMMARY_COLUMNS}
         FROM customer_tag_links l
         JOIN customer_tags t ON t.id = l.tag_id
        WHERE l.user_id = ANY($1::uuid[])
        ORDER BY t.sort_order ASC, t.name ASC`,
      [userIds],
    );

    for (const { userId, ...tag } of rows) {
      const list = byUser.get(userId);
      if (list) list.push(tag);
      else byUser.set(userId, [tag]);
    }
    return byUser;
  }

  /**
   * Adds one tag and returns the customer's whole new set, which the panel writes straight into
   * its cache instead of refetching.
   *
   * One tag at a time rather than a PUT of the full set: two admins can have the dialogs of two
   * different orders of the same customer open, and a full-set write would silently drop the
   * other one's tag. Adding is commutative, so it cannot.
   */
  async assign(userId: string, tagId: string): Promise<CustomerTagSummary[]> {
    const tag = await this.findOne(tagId);
    await this.assertUserExists(userId);

    const current = await this.findByUser(userId);
    if (current.some((t) => t.id === tagId)) return current;
    if (current.length >= MAX_TAGS_PER_CUSTOMER) {
      throw new BadRequestException(
        `هر مشتری حداکثر می‌تواند ${MAX_TAGS_PER_CUSTOMER} تگ داشته باشد`,
      );
    }

    // ON CONFLICT DO NOTHING: a double click must not turn into a 500.
    await this.tagRepo.manager.query(
      `INSERT INTO customer_tag_links (user_id, tag_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, tagId],
    );

    this.auditLog.record({
      action: "customer_tag.assign",
      entityType: "customer_tag",
      entityId: userId,
      entityLabel: tag.name,
      meta: { tagId },
    });
    return this.findByUser(userId);
  }

  async unassign(userId: string, tagId: string): Promise<CustomerTagSummary[]> {
    const tag = await this.findOne(tagId);
    await this.tagRepo.manager.query(
      `DELETE FROM customer_tag_links WHERE user_id = $1 AND tag_id = $2`,
      [userId, tagId],
    );

    this.auditLog.record({
      action: "customer_tag.unassign",
      entityType: "customer_tag",
      entityId: userId,
      entityLabel: tag.name,
      meta: { tagId },
    });
    return this.findByUser(userId);
  }

  private async assertNameFree(normalizedName: string): Promise<void> {
    const duplicate = await this.tagRepo.findOne({ where: { normalizedName } });
    if (duplicate) {
      throw new BadRequestException(
        `تگی با نام «${duplicate.name}» از قبل وجود دارد`,
      );
    }
  }

  private async assertUserExists(userId: string): Promise<void> {
    const exists = await this.userRepo.exists({ where: { id: userId } });
    if (!exists) throw new NotFoundException("مشتری یافت نشد");
  }
}

/** Trims and collapses inner whitespace, so a stray double space is not a second tag. */
function cleanName(value: string): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}
