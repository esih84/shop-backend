import type { OrderChannel } from '../../common/contracts/attribution.contract';

/** What the storefront saw when the visit started, plus the request's user-agent. */
export interface VisitSignals {
  source?: string | null;
  medium?: string | null;
  hasGclid?: boolean;
  referrerHost?: string | null;
  userAgent?: string | null;
}

/** utm_source values (lowercased) → channel. Unknown sources fall back to `other_campaign`. */
const SOURCE_CHANNELS: Record<string, OrderChannel> = {
  torob: 'torob',
  instagram: 'instagram',
  ig: 'instagram',
  telegram: 'telegram',
  tg: 'telegram',
  sms: 'sms',
  google: 'organic_search',
  bing: 'organic_search',
};

/** utm_medium values that mark paid search when the source is a search engine. */
const PAID_MEDIUMS = new Set(['cpc', 'ppc', 'paid', 'paid_search']);

/** Referrer hosts → channel. Matched on the host itself and on any of its subdomains. */
const REFERRER_CHANNELS: Array<[string, OrderChannel]> = [
  ['torob.com', 'torob'],
  ['instagram.com', 'instagram'],
  ['t.me', 'telegram'],
  ['telegram.org', 'telegram'],
  ['telegram.me', 'telegram'],
];

/** Search engines, matched on any label of the host ("google.com", "www.google.co.uk"). */
const SEARCH_ENGINE_LABELS = new Set([
  'google',
  'bing',
  'yahoo',
  'duckduckgo',
  'yandex',
  'zarebin',
  'gerdoo',
  'parsijoo',
]);

const BOT_UA =
  /bot|crawl|spider|slurp|facebookexternalhit|preview|headless|lighthouse|pagespeed|curl|wget|python|axios|node-fetch|go-http/i;

/** Lowercase, without a "www." prefix or a port. Empty input gives null. */
export function normalizeHost(host?: string | null): string | null {
  if (!host) return null;
  const h = host.trim().toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '');
  return h || null;
}

export function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function isBot(userAgent?: string | null): boolean {
  return !userAgent || BOT_UA.test(userAgent);
}

export function deviceOf(userAgent?: string | null): 'mobile' | 'tablet' | 'desktop' {
  const ua = userAgent ?? '';
  if (/ipad|tablet/i.test(ua)) return 'tablet';
  if (/mobi|android|iphone/i.test(ua)) return 'mobile';
  return 'desktop';
}

/**
 * Channel of a visit. The order of the rules is the order of trust: an explicit UTM tag beats an
 * ad click id, which beats the referrer, which beats the in-app browser hint.
 *
 * `internalHosts` (the shop itself, the payment gateway) never count as a referrer — a customer
 * coming back from the gateway is the same visit, not a new one from "zarinpal.com".
 */
export function resolveChannel(
  signals: VisitSignals,
  internalHosts: readonly string[] = [],
): OrderChannel {
  const source = signals.source?.trim().toLowerCase();
  const medium = signals.medium?.trim().toLowerCase();

  if (source) {
    const mapped = SOURCE_CHANNELS[source];
    if (mapped === 'organic_search' && medium && PAID_MEDIUMS.has(medium)) {
      return 'google_ads';
    }
    return mapped ?? 'other_campaign';
  }

  if (signals.hasGclid) return 'google_ads';

  const host = normalizeHost(signals.referrerHost);
  if (host && !internalHosts.some((d) => hostMatches(host, d))) {
    for (const [domain, channel] of REFERRER_CHANNELS) {
      if (hostMatches(host, domain)) return channel;
    }
    if (host.split('.').some((label) => SEARCH_ENGINE_LABELS.has(label))) {
      return 'organic_search';
    }
    return 'referral';
  }

  // Instagram's in-app browser sends no referrer but names itself in the user-agent.
  if (signals.userAgent && /instagram/i.test(signals.userAgent)) return 'instagram';

  return 'direct';
}
