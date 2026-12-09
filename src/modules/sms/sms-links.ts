/**
 * Tags the storefront links of a promotional SMS so the visits they bring are credited to the
 * campaign: `?utm_source=sms&utm_campaign=<tag>` on every link to the shop's own host.
 *
 * Left alone: links to other sites, links that already carry a utm_source, short links (`/l/`,
 * which carry their own tags) and payment links (`/p/`, which belong to an existing order).
 * utm_medium is left out on purpose — every character of an SMS is paid for.
 */
export function tagStorefrontLinks(
  body: string,
  storefrontHost: string | null,
  campaignTag: string,
): string {
  if (!storefrontHost) return body;
  const host = storefrontHost.toLowerCase().replace(/^www\./, '');
  // A link ends at whitespace; trailing punctuation belongs to the sentence, not the URL.
  const pattern = /(https?:\/\/)?([\w.-]+\.[a-z]{2,})(\/[^\s]*)?/gi;
  return body.replace(pattern, (match, scheme, h, rest = '', offset: number) => {
    // "info@petmeal.ir" is an email address, not a link.
    if (!scheme && offset > 0 && body[offset - 1] === '@') return match;
    const linkHost = String(h).toLowerCase().replace(/^www\./, '');
    if (linkHost !== host) return match;
    const trail = /[.,!?؟،)]+$/.exec(rest)?.[0] ?? '';
    const path = trail ? rest.slice(0, -trail.length) : rest;
    if (/^\/(l|p)\//.test(path)) return match;
    const [pathname, query = ''] = path.split('?');
    const params = new URLSearchParams(query);
    if (params.has('utm_source')) return match;
    params.set('utm_source', 'sms');
    params.set('utm_campaign', campaignTag);
    return `${scheme ?? ''}${h}${pathname || '/'}?${params.toString()}${trail}`;
  });
}

/** Short, stable campaign tag for reports: the first 8 characters of the campaign id. */
export function smsCampaignTag(campaignId: string): string {
  return `sms-${campaignId.replace(/-/g, '').slice(0, 8)}`;
}
