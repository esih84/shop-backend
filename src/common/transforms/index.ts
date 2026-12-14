/**
 * Shared transforms for DTOs (especially the multipart/form-data case where all
 * values arrive as strings). Used via the @Transform decorator from class-transformer
 * as follows:  `@Transform(toNumber)`.
 */

type TransformArg = { value: unknown; key?: string; obj?: Record<string, unknown> };

/**
 * Converts an empty string to undefined so that during a partial edit (PartialType)
 * an empty field is ignored and the previous value is kept, rather than hitting
 * @IsNotEmpty/@IsUUID, etc.
 */
export const emptyToUndefined = ({ value }: TransformArg) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/**
 * Like `emptyToUndefined`, but an empty string becomes `null`. For optional text/id columns
 * the admin must be able to *clear*: a missing field keeps the previous value, while an empty
 * one (or an explicit null) clears it.
 */
export const emptyToNull = ({ value }: TransformArg) =>
  typeof value === "string" && value.trim() === "" ? null : value;

/**
 * Converts a form string to boolean; empty value → undefined.
 * Reads the raw input (`obj[key]`): with `enableImplicitConversion` the `value` handed to a
 * transform is already `Boolean("false")`, which is true.
 */
export const toBoolean = ({ value, key, obj }: TransformArg) => {
  const raw = key !== undefined && obj && key in obj ? obj[key] : value;
  return raw === "" || raw === undefined || raw === null
    ? undefined
    : raw === "true" || raw === true
      ? true
      : raw === "false" || raw === false
        ? false
        : raw;
};

/** Converts a form string to number; empty value → undefined */
export const toNumber = ({ value }: TransformArg) =>
  typeof value === "string"
    ? value.trim() === ""
      ? undefined
      : Number(value)
    : value;

/**
 * Like `toNumber`, but an empty value becomes `null` instead of `undefined`. For optional
 * numeric columns that the admin must be able to *clear*: a partial update ignores
 * `undefined` (keep the previous value), so emptying the field needs an explicit null.
 */
export const toNullableNumber = ({ value }: TransformArg) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() === "" ? null : Number(value);
  return value;
};

/**
 * In multipart mode arrays arrive as a JSON string; this function parses
 * them. Empty string → undefined, and invalid JSON is passed through to validation
 * without crashing.
 */
export const parseJsonArray = ({ value }: TransformArg) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
};

/**
 * Converts a CSV string like `"a,b,c"` (coming from query params) into an array.
 * Empty → undefined; an array is returned untouched (if the param was repeated).
 */
export const parseCsv = ({ value }: TransformArg) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  return trimmed
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
};
