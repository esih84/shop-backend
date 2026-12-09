import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryDeepPartialEntity, Repository } from 'typeorm';
import { ClsService } from 'nestjs-cls';
import type { Request } from 'express';
import {
  AdminActivityLog,
  AuditChanges,
} from './entities/admin-activity-log.entity';
import { ListActivityLogsDto } from './dto/list-activity-logs.dto';
import { paginated } from '../../common/dto/paginated-result';
import { Role } from '../../common/decorators/roles.decorator';
import { User } from '../users/entities/user.entity';

export interface AuditRecordInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  entityLabel?: string | null;
  changes?: AuditChanges | null;
  meta?: Record<string, unknown> | null;
}

/** Key of the per-request flag telling the generic interceptor an explicit entry was written. */
export const AUDIT_RECORDED = '__auditRecorded';
/** CLS key holding the current Express request. */
export const CLS_REQ = 'req';

const FLUSH_INTERVAL_MS = 3000;
const FLUSH_BATCH_SIZE = 50;
/** Hard cap so a database outage can't grow the buffer without bound. */
const MAX_BUFFER = 5000;

type AuditRequest = Request & { user?: User; [AUDIT_RECORDED]?: boolean };

@Injectable()
export class AuditLogService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(AuditLogService.name);
  private buffer: QueryDeepPartialEntity<AdminActivityLog>[] = [];
  private timer?: NodeJS.Timeout;
  private flushing?: Promise<void>;

  constructor(
    @InjectRepository(AdminActivityLog)
    private readonly repo: Repository<AdminActivityLog>,
    private readonly cls: ClsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
    // The timer must never keep the process alive on its own.
    this.timer.unref();
  }

  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  /**
   * Queues an entry for the admin behind the current request. Never awaits the database and
   * never throws: the action being logged has already succeeded and must not be slowed down or
   * undone by its log. Outside an HTTP request (cron jobs) or for a non-admin caller it does
   * nothing — those are not dashboard actions.
   */
  record(input: AuditRecordInput): void {
    try {
      const req = this.currentRequest();
      if (!req) return;
      this.recordForRequest(req, input);
    } catch (e) {
      this.logger.warn(`audit record failed: ${e}`);
    }
  }

  /** Same as `record`, for callers (the interceptor) that already hold the request. */
  recordForRequest(req: AuditRequest, input: AuditRecordInput): void {
    try {
      const user = req.user;
      if (!user || user.role !== Role.ADMIN) return;
      req[AUDIT_RECORDED] = true;

      const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
      this.buffer.push({
        actorId: user.id,
        actorName: name || null,
        actorPhone: user.phone ?? null,
        action: input.action.slice(0, 64),
        entityType: input.entityType.slice(0, 40),
        entityId: input.entityId ?? null,
        entityLabel: input.entityLabel?.slice(0, 255) ?? null,
        changes:
          input.changes && Object.keys(input.changes).length
            ? (input.changes as QueryDeepPartialEntity<AdminActivityLog>['changes'])
            : null,
        meta:
          input.meta && Object.keys(input.meta).length
            ? (input.meta as QueryDeepPartialEntity<AdminActivityLog>['meta'])
            : null,
        method: req.method?.slice(0, 8) ?? null,
        path: req.originalUrl?.split('?')[0].slice(0, 255) ?? null,
        ip: req.ip?.slice(0, 64) ?? null,
        userAgent: req.get?.('user-agent')?.slice(0, 255) ?? null,
        createdAt: new Date(),
      });
      if (this.buffer.length > MAX_BUFFER) {
        this.buffer.splice(0, this.buffer.length - MAX_BUFFER);
      }
      if (this.buffer.length >= FLUSH_BATCH_SIZE) void this.flush();
    } catch (e) {
      this.logger.warn(`audit record failed: ${e}`);
    }
  }

  private currentRequest(): AuditRequest | undefined {
    if (!this.cls.isActive()) return undefined;
    return this.cls.get<AuditRequest>(CLS_REQ);
  }

  /** Writes the queued entries with one multi-row INSERT. Concurrent calls share one flush. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (!this.buffer.length) return Promise.resolve();
    const batch = this.buffer;
    this.buffer = [];
    this.flushing = this.repo
      .insert(batch)
      .then(() => undefined)
      .catch((e) =>
        this.logger.warn(`audit flush failed (${batch.length} rows dropped): ${e}`),
      )
      .finally(() => {
        this.flushing = undefined;
      });
    return this.flushing;
  }

  async findAll(dto: ListActivityLogsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const qb = this.repo.createQueryBuilder('l');
    if (dto.actorId) qb.andWhere('l.actorId = :actorId', { actorId: dto.actorId });
    if (dto.action) qb.andWhere('l.action = :action', { action: dto.action });
    if (dto.entityType) {
      qb.andWhere('l.entityType = :entityType', { entityType: dto.entityType });
    }
    if (dto.entityId) qb.andWhere('l.entityId = :entityId', { entityId: dto.entityId });
    if (dto.from) qb.andWhere('l.createdAt >= :from', { from: dto.from });
    if (dto.to) qb.andWhere('l.createdAt <= :to', { to: dto.to });
    const search = dto.search?.trim();
    if (search) {
      qb.andWhere(
        '(l.entityLabel ILIKE :q OR l.actorName ILIKE :q OR l.actorPhone ILIKE :q)',
        { q: `%${search}%` },
      );
    }
    const [data, total] = await qb
      .orderBy('l.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return paginated(data, total, page, limit);
  }

  /** Admins that appear in the log, for the dashboard's filter. */
  async getActors(): Promise<
    { actorId: string; actorName: string | null; actorPhone: string | null }[]
  > {
    return this.repo
      .createQueryBuilder('l')
      .select('DISTINCT ON (l.actor_id) l.actor_id', 'actorId')
      .addSelect('l.actor_name', 'actorName')
      .addSelect('l.actor_phone', 'actorPhone')
      .where('l.actor_id IS NOT NULL')
      .orderBy('l.actor_id')
      .addOrderBy('l.created_at', 'DESC')
      .getRawMany();
  }
}
