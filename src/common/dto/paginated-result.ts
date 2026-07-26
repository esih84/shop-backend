/**
 * Unified response contract for paginated list endpoints across the whole API.
 * All list endpoints must return this shape so the frontend consumes them uniformly:
 *   { data: T[], total, page, limit, totalPages }
 */
export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export function paginated<T>(
  data: T[],
  total: number,
  page = 1,
  limit = 20,
): PaginatedResult<T> {
  return {
    data,
    total,
    page,
    limit,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 1,
  };
}
