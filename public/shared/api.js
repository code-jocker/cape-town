/**
 * Fetch wrapper for the Cape Town K Hotel API.
 * API is hosted separately from the Firebase static frontend.
 */
export class ApiError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'ApiError';
    this.code = code || 'UNKNOWN';
    this.status = status || 0;
  }
}

export const API_BASE_URL = (window.CAPE_TOWN_API_URL || 'https://cape-town-backend.onrender.com').replace(/\/$/, '');

export function apiUrl(path) {
  if (!path) return API_BASE_URL;
  if (/^https?:\/\//i.test(path)) {
    // Cloudinary's automatic format/quality and bounded width keep QR menus
    // fast on mobile without changing the stored original asset URL.
    if (/^https:\/\/res\.cloudinary\.com\//i.test(path) && /\/image\/upload\//.test(path) && !/\/image\/upload\/[^/]*,/.test(path)) {
      return path.replace('/image/upload/', '/image/upload/f_auto,q_auto,w_640,c_limit/');
    }
    return path;
  }
  return API_BASE_URL + (path.startsWith('/') ? path : '/' + path);
}

export function assetUrl(path) {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  // Support historical DB values: uploads/x, /uploads/x, public/uploads/x.
  let normalized = String(path).trim().replace(/\\/g, '/').replace(/^\.\//, '');
  normalized = normalized.replace(/^public\/uploads\//, 'uploads/');
  normalized = normalized.replace(/^\/+public\/uploads\//, 'uploads/');
  if (normalized.startsWith('uploads/')) return apiUrl('/' + normalized);
  if (normalized.startsWith('/uploads/')) return apiUrl(normalized);
  // Preserve app-shell assets on Firebase and normalize other root-relative paths.
  return normalized.startsWith('/') ? normalized : '/' + normalized;
}
export const imgUrl = assetUrl;

let authCookieBased = true;
let onUnauthorized = null;
const defaultHeaders = {};

export function setOnUnauthorized(fn) { onUnauthorized = fn; }
export function setDefaultHeader(name, value) {
  if (value == null) delete defaultHeaders[name];
  else defaultHeaders[name] = value;
}

async function rawRequest(path, { method = 'GET', body, headers = {}, timeout = 12000, signal } = {}) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), timeout) : setTimeout(() => {}, 0);
  if (signal && controller) signal.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    const res = await fetch(apiUrl(path), {
      method,
      headers: { ...defaultHeaders, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      credentials: authCookieBased ? 'include' : 'same-origin',
      signal: controller ? controller.signal : undefined
    });
    let json = null;
    try { json = await res.json(); } catch {}
    if (res.status === 401 && onUnauthorized) onUnauthorized();
    if (json && typeof json.ok === 'boolean') {
      const errObj = json.error || {};
      if (!json.ok) throw new ApiError(errObj.code, errObj.message || 'Request failed', res.status);
      return json.data;
    }
    if (!res.ok) throw new ApiError('HTTP_' + res.status, res.statusText || 'Request failed', res.status);
    return json;
  } finally { clearTimeout(timer); }
}

export async function api(path, opts = {}) { return rawRequest(path, opts); }
export async function apiRetryable(path, opts = {}) {
  const delays = [400, 1200];
  let lastErr;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try { return await rawRequest(path, opts); }
    catch (err) {
      lastErr = err;
      if (err instanceof ApiError || attempt === delays.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
  throw lastErr;
}
