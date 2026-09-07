/**
 * Shared vocabulary for product search.
 *
 * A shopper's query and the stored product columns have to be folded the *same* way or the two
 * never meet: someone typing «رويال كنين» on an Arabic keyboard, or «royal canin» where the slug
 * says `royal-canin`, is looking for a product that a plain `ILIKE '%…%'` would never return. The
 * folding therefore exists twice — once in TypeScript for the query, once as a SQL expression for
 * the columns — and the two definitions below have to stay in step.
 */

/**
 * Characters that fold onto a canonical form, index-aligned with {@link SQL_FOLD_TO}. Everything
 * in {@link SQL_FOLD_FROM} past the length of {@link SQL_FOLD_TO} has no counterpart, so
 * `translate()` deletes it: the invisible joiners, the Arabic diacritics, and the separators
 * nobody types consistently (space, ZWNJ, hyphen, underscore, dot, slash, comma).
 *
 * The LIKE metacharacters `%`, `_` and `\` are in the deleted group on purpose. Dropping them from
 * both sides of the comparison means a folded query can never carry a wildcard, so no pattern
 * escaping is needed anywhere — the old code interpolated the raw query into `%…%`, where a typed
 * `%` quietly matched everything.
 *
 * Written with `\uXXXX` escapes so the generated SQL stays a single-line `E'…'` literal.
 */
const SQL_FOLD_FROM =
  // Arabic letter shapes → their Persian counterparts
  'يىئۀةأإآٱكؤ' +
  // Arabic-Indic and Persian digits → ASCII
  '٠١٢٣٤٥٦٧٨٩' +
  '۰۱۲۳۴۵۶۷۸۹' +
  // ── everything below has no counterpart and is deleted ──
  // ZWNJ, ZWJ, LRM, RLM, tatweel
  '\\u200c\\u200d\\u200e\\u200f\\u0640' +
  // Arabic diacritics (fathatan … sukun)
  '\\u064b\\u064c\\u064d\\u064e\\u064f\\u0650\\u0651\\u0652' +
  // whitespace, separators and the LIKE metacharacters
  ' \\t\\n\\r-_./,،%\\\\';

const SQL_FOLD_TO = 'یییههااااکو' + '0123456789' + '0123456789';

/**
 * The TypeScript half of the folding. Kept as explicit `replace` calls rather than a table walk
 * so the mapping reads the same way it does in {@link SQL_FOLD_FROM}.
 */
export function normalizeSearchText(value: string | undefined | null): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[يىئ]/g, 'ی')
    .replace(/[ۀة]/g, 'ه')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ك/g, 'ک')
    .replace(/ؤ/g, 'و')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[‌-‏ـً-ْ\s\-_./,،%\\]/g, '');
}

/**
 * The SQL half: the same folding as an expression over a column. `coalesce` keeps a NULL sku or
 * description from swallowing the whole `OR` chain it sits in.
 */
export function normalizedColumn(expression: string): string {
  return `translate(lower(coalesce(${expression}, '')), E'${SQL_FOLD_FROM}', '${SQL_FOLD_TO}')`;
}

/** A search query split into the pieces the query builder needs. Every value is already folded. */
export interface SearchTerms {
  /** The individual words, folded. Never empty. */
  tokens: string[];
  /** The whole query folded into one string — separators are dropped, so «غذای سگ» → «غذایسگ». */
  phrase: string;
}

/** Beyond this, each extra word costs a predicate and buys nothing. */
const MAX_SEARCH_TOKENS = 6;

/**
 * Splits a raw query into folded words. Returns `null` for a query that folds away to nothing
 * (only whitespace or punctuation), which callers read as "no search filter at all".
 */
export function parseSearchTerms(
  raw: string | undefined | null,
): SearchTerms | null {
  const phrase = normalizeSearchText(raw);
  if (!phrase) return null;

  const tokens = (raw ?? '')
    .split(/[\s‌]+/)
    .map((word) => normalizeSearchText(word))
    .filter(Boolean)
    .slice(0, MAX_SEARCH_TOKENS);

  return { tokens: tokens.length ? tokens : [phrase], phrase };
}

/**
 * Whether every token has to match (`all`) or any single one is enough (`any`) — the relaxed
 * retry the product list falls back to instead of returning an empty page.
 */
export type SearchMode = 'all' | 'any';
