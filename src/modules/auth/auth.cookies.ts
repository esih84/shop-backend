import type { CookieOptions, Response } from 'express';

export const ACCESS_TOKEN_COOKIE = 'access_token';
export const REFRESH_TOKEN_COOKIE = 'refresh_token';

const ACCESS_MAX_AGE = 60 * 60 * 1000; // 1 hour
const REFRESH_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days

function baseOptions(): CookieOptions {
  const isProd = process.env.NODE_ENV === 'production';
  // Without a domain the cookie is host-only (api.example.com) and the storefront
  // origin never sees it, so its server-side session check fails. Set
  // COOKIE_DOMAIN=.example.com to share it across api/store/dashboard subdomains.
  const domain = process.env.COOKIE_DOMAIN?.trim() || undefined;
  return {
    httpOnly: true,
    secure: isProd,
    // In production, 'none' is required if the frontend and backend are on different domains
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
    ...(domain ? { domain } : {}),
  };
}

/** Sets the token cookies on the response. */
export function setAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
): void {
  res.cookie(ACCESS_TOKEN_COOKIE, tokens.accessToken, {
    ...baseOptions(),
    maxAge: ACCESS_MAX_AGE,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshToken, {
    ...baseOptions(),
    maxAge: REFRESH_MAX_AGE,
  });
}

/** Clears the token cookies (logout). */
export function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_TOKEN_COOKIE, baseOptions());
  res.clearCookie(REFRESH_TOKEN_COOKIE, baseOptions());
}
