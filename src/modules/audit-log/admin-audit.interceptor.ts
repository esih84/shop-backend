import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AUDIT_RECORDED, AuditLogService } from './audit-log.service';
import { ROLES_KEY, Role } from '../../common/decorators/roles.decorator';
import { SKIP_AUDIT_KEY } from './decorators/skip-audit.decorator';
import { sanitizeBody } from './audit-diff';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Controller path segment → entity type, so generic and explicit entries share one name. */
const ENTITY_TYPES: Record<string, string> = {
  products: 'product',
  orders: 'order',
  users: 'user',
  reviews: 'review',
  coupons: 'coupon',
  categories: 'category',
  brands: 'brand',
  banners: 'banner',
  collections: 'collection',
  blogs: 'blog',
  'blog-categories': 'blog_category',
  'blog-tags': 'blog_tag',
  'shipping-methods': 'shipping_method',
  'cancellation-reasons': 'cancellation_reason',
  'profit-calculations': 'profit_calculation',
};

const LABEL_KEYS = ['orderNumber', 'name', 'title', 'code', 'label', 'phone'];

/**
 * Generic safety net of the activity log: every successful admin-only mutation that did not
 * already write an explicit, detailed entry gets a basic one (who, which endpoint, which id,
 * the sanitized body).
 *
 * Built to cost nothing for shop traffic: reads return before any metadata lookup, and a
 * customer's write only costs a role comparison.
 */
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly auditLog: AuditLogService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    if (!MUTATING.has(req.method)) return next.handle();
    if (req.user?.role !== Role.ADMIN) return next.handle();

    const targets = [context.getHandler(), context.getClass()];
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, targets);
    if (!roles?.includes(Role.ADMIN)) return next.handle();
    if (this.reflector.getAllAndOverride<boolean>(SKIP_AUDIT_KEY, targets)) {
      return next.handle();
    }

    return next.handle().pipe(
      tap((response) => {
        if (req[AUDIT_RECORDED]) return;
        const segment = String(req.route?.path ?? req.path)
          .replace(/^\/?api\/v\d+\//, '')
          .replace(/^\//, '')
          .split('/')[0];
        const entityType = ENTITY_TYPES[segment] ?? segment.replace(/-/g, '_');
        this.auditLog.recordForRequest(req, {
          action: `${entityType}.${context.getHandler().name}`,
          entityType,
          entityId: req.params?.id ?? null,
          entityLabel: this.labelOf(response),
          meta: {
            route: req.route?.path,
            ...(req.body && Object.keys(req.body).length
              ? { body: sanitizeBody(req.body) }
              : {}),
          },
        });
      }),
    );
  }

  /** A readable name for the affected record, taken from the response when it has one. */
  private labelOf(response: unknown): string | null {
    if (!response || typeof response !== 'object') return null;
    const obj = response as Record<string, unknown>;
    const data =
      'success' in obj && obj.data && typeof obj.data === 'object'
        ? (obj.data as Record<string, unknown>)
        : obj;
    for (const key of LABEL_KEYS) {
      const value = data[key];
      if (typeof value === 'string' && value.trim()) return value;
    }
    return null;
  }
}
