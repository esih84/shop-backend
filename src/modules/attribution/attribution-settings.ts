import { normalizeHost } from './channel-resolver';

/** A visit counts toward an order placed within this many days of it. */
export const LOOKBACK_DAYS = 30;

/** Payment gateways a customer returns from mid-visit; never a referrer of their own. */
const GATEWAY_HOSTS = ['zarinpal.com', 'shaparak.ir'];

/**
 * Hosts that are part of the shop: the storefront itself (from FRONTEND_URL), the payment
 * gateways, and any extra host listed in ATTRIBUTION_INTERNAL_HOSTS (comma-separated).
 */
export function internalHosts(frontendUrl?: string): string[] {
  const hosts = new Set(GATEWAY_HOSTS);
  if (frontendUrl) {
    try {
      const host = normalizeHost(new URL(frontendUrl).host);
      if (host) hosts.add(host);
    } catch {
      /* an invalid FRONTEND_URL is reported where it is used for links */
    }
  }
  for (const raw of (process.env.ATTRIBUTION_INTERNAL_HOSTS ?? '').split(',')) {
    const host = normalizeHost(raw);
    if (host) hosts.add(host);
  }
  return [...hosts];
}

/** Calendar day in Tehran (YYYY-MM-DD) — the day bucket every report uses. */
export function tehranDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}
