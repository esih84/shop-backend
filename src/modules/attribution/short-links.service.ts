import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomInt } from 'node:crypto';
import { Repository } from 'typeorm';
import { ShortLink } from './entities/short-link.entity';
import { CreateShortLinkDto, ListShortLinksDto } from './dto/attribution.dto';
import { paginated } from '../../common/dto/paginated-result';

/** No 0/O or 1/l/I, so a code read off a printed card can't be mistyped. */
const CODE_ALPHABET = '23456789abcdefghijkmnpqrstuvwxyz';
const CODE_LENGTH = 5;
const MAX_CODE_ATTEMPTS = 8;

@Injectable()
export class ShortLinksService {
  constructor(
    @InjectRepository(ShortLink) private readonly repo: Repository<ShortLink>,
  ) {}

  async create(dto: CreateShortLinkDto, adminId: string): Promise<ShortLink> {
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const code = Array.from(
        { length: CODE_LENGTH },
        () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
      ).join('');
      const taken = await this.repo.exists({ where: { code } });
      if (taken) continue;
      return this.repo.save(
        this.repo.create({
          code,
          targetPath: dto.targetPath,
          source: dto.source ?? null,
          medium: dto.medium ?? null,
          campaign: dto.campaign ?? null,
          content: dto.content ?? null,
          createdById: adminId,
        }),
      );
    }
    // 32^5 codes: running out of attempts means a broken random source, not bad luck.
    throw new InternalServerErrorException('ساخت کد لینک کوتاه ممکن نشد');
  }

  async list(dto: ListShortLinksDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const [data, total] = await this.repo.findAndCount({
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(data, total, page, limit);
  }

  async setActive(id: string, isActive: boolean): Promise<ShortLink> {
    const link = await this.repo.findOne({ where: { id } });
    if (!link) throw new NotFoundException('لینک یافت نشد');
    link.isActive = isActive;
    return this.repo.save(link);
  }

  async remove(id: string): Promise<void> {
    const result = await this.repo.delete(id);
    if (!result.affected) throw new NotFoundException('لینک یافت نشد');
  }

  /**
   * Target of a short link with its UTM tags, counting the click. One statement, so concurrent
   * clicks are all counted. Returns a path, never an absolute URL: the storefront redirects
   * within its own origin and the link can't be turned into an open redirect.
   */
  async resolve(code: string): Promise<{ path: string }> {
    const result = await this.repo
      .createQueryBuilder()
      .update(ShortLink)
      .set({ clicks: () => '"clicks" + 1' })
      .where('code = :code AND is_active = true', { code: code.toLowerCase() })
      // A raw column list: the array form takes property names and silently drops the rest.
      .returning('"target_path", "source", "medium", "campaign", "content"')
      .execute();
    // The Postgres driver hands UPDATE ... RETURNING back as [rows, affectedCount].
    type Row = Record<string, string | null>;
    const raw = result.raw as Row[] | [Row[], number];
    const rows = Array.isArray(raw[0]) ? (raw[0] as Row[]) : (raw as Row[]);
    const row = rows[0];
    if (!row?.target_path) throw new NotFoundException('لینک یافت نشد');
    return { path: withUtm(row.target_path, row) };
  }
}

/** Appends the UTM tags to a storefront path, keeping any query it already has. */
export function withUtm(
  path: string,
  tags: { source?: string | null; medium?: string | null; campaign?: string | null; content?: string | null },
): string {
  const [base, query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  if (tags.source) params.set('utm_source', tags.source);
  if (tags.medium) params.set('utm_medium', tags.medium);
  if (tags.campaign) params.set('utm_campaign', tags.campaign);
  if (tags.content) params.set('utm_content', tags.content);
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}
