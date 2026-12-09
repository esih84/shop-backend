import { Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { InjectRepository } from "@nestjs/typeorm";
import { ILike, In, Repository } from "typeorm";
import { Blog } from "./entities/blog.entity";
import { BlogTag } from "./entities/blog-tag.entity";
import {
  BlogListQueryDto,
  CreateBlogDto,
  UpdateBlogDto,
} from "./dto/blog.dto";
import { User } from "../users/entities/user.entity";
import { paginated } from "../../common/dto/paginated-result";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";

/** Storefront cache tags: the lists, and one per article. */
export const BLOGS_TAG = "blogs";
export const blogTag = (slug: string) => `blog:${slug}`;

/** Public visibility rule — published AND the publish time has passed (scheduling). */
const VISIBLE = "b.isPublished = true AND b.publishedAt <= NOW()";

const PREVIEW_PURPOSE = "blog-preview";
const PREVIEW_TTL = "30m";

/**
 * Optional text columns an admin can clear: an empty string from the form is
 * stored as NULL so the storefront falls back to the derived value.
 */
const NULLABLE_TEXT = [
  "excerpt",
  "featuredImage",
  "featuredImageAlt",
  "metaTitle",
  "metaDescription",
  "focusKeyword",
  "canonicalUrl",
  "ogImage",
] as const;

const WORDS_PER_MINUTE = 200;

/** Minutes to read the tag-stripped body; 0 only for an empty body. */
export function readingTime(html: string): number {
  const text = (html ?? "").replace(/<[^>]*>/g, " ").trim();
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.split(/\s+/).length / WORDS_PER_MINUTE));
}

/** Same rule as the dashboard slugify: keeps Persian letters, spaces become dashes. */
export function slugifyLabel(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\w؀-ۿ-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

@Injectable()
export class BlogsService {
  constructor(
    @InjectRepository(Blog)
    private readonly blogRepository: Repository<Blog>,
    @InjectRepository(BlogTag)
    private readonly tagRepository: Repository<BlogTag>,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly storefront: StorefrontRevalidateService,
  ) {}

  async create(author: User, dto: CreateBlogDto): Promise<Blog> {
    const { tags, publishedAt, ...fields } = dto;
    const blog = this.blogRepository.create({
      ...cleanFields(fields),
      authorId: author.id,
      readingTime: readingTime(dto.content),
      publishedAt: publishedAt
        ? new Date(publishedAt)
        : dto.isPublished
          ? new Date()
          : undefined,
    });
    blog.tags = await this.resolveTags(tags);
    const saved = await this.blogRepository.save(blog);

    await this.storefront.revalidateMany([BLOGS_TAG, blogTag(saved.slug)]);
    return this.findByIdAdmin(saved.id);
  }

  /** Public list: only visible posts, optionally narrowed by category/tag slug. */
  async findAll(query: BlogListQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const qb = this.blogRepository
      .createQueryBuilder("b")
      .leftJoinAndSelect("b.category", "category")
      .leftJoinAndSelect("b.tags", "tag")
      .where(VISIBLE)
      .orderBy("b.publishedAt", "DESC")
      .skip((page - 1) * limit)
      .take(limit);

    if (query.category) {
      qb.andWhere("category.slug = :category", { category: query.category });
    }
    if (query.tag) {
      // EXISTS rather than filtering the joined rows, so the post keeps all its tags.
      qb.andWhere(
        `EXISTS (SELECT 1 FROM blog_tag_links l JOIN blog_tags t ON t.id = l.tag_id WHERE l.blog_id = b.id AND t.slug = :tag)`,
        { tag: query.tag },
      );
    }

    const [blogs, total] = await qb.getManyAndCount();
    return paginated(blogs, total, page, limit);
  }

  /** List of all posts (including drafts and scheduled ones) — admin panel */
  async findAllAdmin(page = 1, limit = 20) {
    const [blogs, total] = await this.blogRepository.findAndCount({
      relations: { category: true },
      order: { createdAt: "DESC" },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(blogs, total, page, limit);
  }

  /** Public article page — drafts and not-yet-due scheduled posts are a 404. */
  async findBySlug(slug: string): Promise<Blog> {
    const blog = await this.blogRepository
      .createQueryBuilder("b")
      .leftJoinAndSelect("b.category", "category")
      .leftJoinAndSelect("b.tags", "tag")
      .where("b.slug = :slug", { slug })
      .andWhere(VISIBLE)
      .getOne();
    if (!blog) throw new NotFoundException("مطلب یافت نشد");
    return blog;
  }

  /** Full post for the editor, whatever its publish state. */
  async findByIdAdmin(id: string): Promise<Blog> {
    const blog = await this.blogRepository.findOne({
      where: { id },
      relations: { category: true, tags: true },
    });
    if (!blog) throw new NotFoundException("مطلب یافت نشد");
    return blog;
  }

  async update(id: string, dto: UpdateBlogDto): Promise<Blog> {
    const existing = await this.blogRepository.findOne({
      where: { id },
      relations: { tags: true },
    });
    if (!existing) throw new NotFoundException("مطلب یافت نشد");
    const previousSlug = existing.slug;

    const { tags, publishedAt, ...fields } = dto;
    Object.assign(existing, cleanFields(fields));
    if (fields.content !== undefined) {
      existing.readingTime = readingTime(fields.content);
    }
    if (publishedAt) {
      existing.publishedAt = new Date(publishedAt);
    } else if (existing.isPublished && !existing.publishedAt) {
      // First publish without an explicit date: stamp it now, not on every later edit.
      existing.publishedAt = new Date();
    }
    if (tags !== undefined) existing.tags = await this.resolveTags(tags);

    const saved = await this.blogRepository.save(existing);

    const cacheTags = [BLOGS_TAG, blogTag(saved.slug)];
    if (previousSlug !== saved.slug) cacheTags.push(blogTag(previousSlug));
    await this.storefront.revalidateMany(cacheTags);
    return this.findByIdAdmin(id);
  }

  async remove(id: string): Promise<void> {
    const blog = await this.findByIdAdmin(id);
    await this.blogRepository.delete(id);
    await this.storefront.revalidateMany([BLOGS_TAG, blogTag(blog.slug)]);
  }

  /**
   * Short-lived token that lets the storefront render one post regardless of its
   * publish state. Signed with a secret derived from the JWT one, so it can never
   * be replayed as an access token (and vice versa).
   */
  async createPreviewToken(id: string) {
    await this.findByIdAdmin(id);
    const token = this.jwtService.sign(
      { blogId: id, purpose: PREVIEW_PURPOSE },
      { secret: this.previewSecret(), expiresIn: PREVIEW_TTL },
    );
    return { token };
  }

  async findByPreviewToken(token: string): Promise<Blog> {
    let blogId: string | undefined;
    try {
      const payload = this.jwtService.verify<{
        blogId: string;
        purpose: string;
      }>(token, { secret: this.previewSecret() });
      if (payload.purpose === PREVIEW_PURPOSE) blogId = payload.blogId;
    } catch {
      blogId = undefined;
    }
    if (!blogId) {
      throw new NotFoundException("لینک پیش‌نمایش نامعتبر یا منقضی شده است");
    }
    return this.findByIdAdmin(blogId);
  }

  /** Tag suggestions for the editor's chip input. */
  searchTags(search?: string): Promise<BlogTag[]> {
    const term = search?.trim();
    return this.tagRepository.find({
      where: term ? [{ name: ILike(`%${term}%`) }, { slug: ILike(`%${term}%`) }] : {},
      order: { name: "ASC" },
      take: 20,
    });
  }

  /** Maps tag names to rows, creating the ones that do not exist yet. */
  private async resolveTags(names?: string[]): Promise<BlogTag[]> {
    if (!names?.length) return [];

    const bySlug = new Map<string, string>();
    for (const raw of names) {
      const name = raw.trim().replace(/\s+/g, " ");
      const slug = slugifyLabel(name);
      if (slug && !bySlug.has(slug)) bySlug.set(slug, name);
    }
    if (!bySlug.size) return [];

    const slugs = [...bySlug.keys()];
    // orIgnore: two saves racing on the same new tag must not fail on the unique slug.
    await this.tagRepository
      .createQueryBuilder()
      .insert()
      .into(BlogTag)
      .values(slugs.map((slug) => ({ slug, name: bySlug.get(slug)! })))
      .orIgnore()
      .execute();

    return this.tagRepository.find({ where: { slug: In(slugs) } });
  }

  private previewSecret(): string {
    return `${this.config.get<string>("jwt.secret", "secret")}:${PREVIEW_PURPOSE}`;
  }
}

/** Trims strings, turns cleared optional text into NULL, and drops absent keys. */
function cleanFields(fields: object): Partial<Blog> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    out[key] = typeof value === "string" && key !== "content" ? value.trim() : value;
  }
  for (const key of NULLABLE_TEXT) {
    if (out[key] === "") out[key] = null;
  }
  if (out.categoryId === "") out.categoryId = null;
  return out as Partial<Blog>;
}
