/**
 * Allowed banner positions — source of truth.
 * Adding a new position: add the value here and keep this list in sync in
 * the dashboard (lib/types/banner.ts) and the storefront (types/banner.ts).
 */
export const BANNER_POSITIONS = [
  "home_main",
  "home_side_top",
  "home_side_bottom",
  "brands",
] as const;

export type BannerPosition = (typeof BANNER_POSITIONS)[number];
