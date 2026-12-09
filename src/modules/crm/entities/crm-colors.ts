/**
 * Colour tokens a CRM label (segment or customer tag) may carry.
 *
 * Deliberately a token and not a Tailwind class: a class string stored in the database is
 * invisible to the Tailwind compiler, which would strip it from the production bundle. The
 * dashboard maps these to a static class table.
 *
 * Shared by segments and tags on purpose — a colour added here becomes available to both
 * instead of the two lists quietly drifting apart.
 */
export const CRM_COLORS = [
  "primary",
  "blue",
  "green",
  "cyan",
  "amber",
  "red",
  "gray",
] as const;

export type CrmColor = (typeof CRM_COLORS)[number];
