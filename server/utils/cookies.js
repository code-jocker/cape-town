import crypto from 'node:crypto';

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      // Ignore malformed cookie values instead of turning a bad client header
      // into a server error. Authentication will treat an invalid token as absent.
      out[key] = raw;
    }
  }
  return out;
}

export const AUTH_COOKIE = 'ep_token';

export function authCookieOptions(isProd, maxAgeMs) {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
    maxAge: maxAgeMs
  };
}

export const newId = () => crypto.randomUUID();
