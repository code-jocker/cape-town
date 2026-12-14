import { config } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CORS controls browser response visibility; it is not a CSRF defense.
 * For production mutations, reject untrusted Origin values and require an
 * Origin header whenever the request is authenticated by the staff cookie.
 */
export function enforceTrustedOrigin(req, _res, next) {
  if (!config.isProd || SAFE_METHODS.has(req.method)) return next();

  const origin = req.get('origin');
  if (origin && !config.corsOrigin.includes(origin)) {
    throw new AppError('ORIGIN_NOT_ALLOWED', 'This request origin is not trusted', 403);
  }

  const cookieHeader = req.headers.cookie || '';
  const usesStaffCookie = cookieHeader.split(';').some((part) => part.trim().startsWith('ep_token='));
  if (!origin && usesStaffCookie) {
    throw new AppError('ORIGIN_REQUIRED', 'An Origin header is required for authenticated browser changes', 403);
  }

  next();
}
