import { AuditChanges } from './entities/admin-activity-log.entity';

/** Strings longer than this are not copied into the log (blog content, descriptions...). */
const MAX_LOGGED_STRING = 300;

/** Decimal columns come back as "200000.00"; compare them as numbers so they don't look changed. */
function normalize(value: unknown): unknown {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim() !== '' && !isNaN(Number(value))) {
    return Number(value);
  }
  return value;
}

function same(a: unknown, b: unknown): boolean {
  const na = normalize(a);
  const nb = normalize(b);
  if (na === nb) return true;
  if (typeof na === 'object' && typeof nb === 'object' && na && nb) {
    return JSON.stringify(na) === JSON.stringify(nb);
  }
  return false;
}

/**
 * The fields of `after` that differ from `before`. Only keys present in `after` are compared,
 * so a partial patch never reports untouched fields as cleared.
 *
 * `textFields` (and any string too long to be worth storing) are recorded as `{ changed: true }`
 * without their values; `secretFields` the same, regardless of length.
 */
export function diffFields(
  before: object,
  after: object,
  fields: readonly string[],
  opts: { textFields?: readonly string[]; secretFields?: readonly string[] } = {},
): AuditChanges {
  const changes: AuditChanges = {};
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  for (const field of fields) {
    if (!(field in a)) continue;
    if (same(b[field], a[field])) continue;
    const hideValue =
      opts.secretFields?.includes(field) ||
      opts.textFields?.includes(field) ||
      (typeof a[field] === 'string' && (a[field] as string).length > MAX_LOGGED_STRING) ||
      (typeof b[field] === 'string' && (b[field] as string).length > MAX_LOGGED_STRING);
    changes[field] = hideValue
      ? { changed: true }
      : { from: normalize(b[field]), to: normalize(a[field]) };
  }
  return changes;
}

const SECRET_KEY = /pass(word)?|token|secret|otp|code_hash/i;

/**
 * A request body made safe and small enough to store: secrets dropped, long strings cut, file
 * buffers skipped, nesting capped.
 */
export function sanitizeBody(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > MAX_LOGGED_STRING
      ? `${value.slice(0, MAX_LOGGED_STRING)}… (${value.length})`
      : value;
  }
  if (typeof value !== 'object') return value;
  if (Buffer.isBuffer(value)) return '[binary]';
  if (depth >= 3) return '[…]';
  if (Array.isArray(value)) {
    const items = value.slice(0, 20).map((v) => sanitizeBody(v, depth + 1));
    return value.length > 20 ? [...items, `… +${value.length - 20}`] : items;
  }
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) continue;
    out[key] = sanitizeBody(v, depth + 1);
  }
  return out;
}
