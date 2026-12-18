/**
 * Fetch wrapper for the Cape Town K Hotel API.
 * API is hosted separately from the Firebase static frontend.
 */
export class ApiError extends Error {
  constructor(code, message, status, cause) {
    super(message);
    this.name = 'ApiError';
    this.code = code || 'UNKNOWN';
    this.status = status || 0;
    if (cause) this.cause = cause;
  }
}

export const API_BASE_URL = (window.CAPE_TOWN_API_URL || 'https://cape-town-backend.onrender.com').replace(/\\/$/, '');

export function apiUrl(path) {
  if (!path) return API_BASE_URL;
  if (/^https?:\\/\\//i.test(path)) {
    if (/^https:\\/\\/res\\.cloudinary\\.com\\//i.test(path) && /\\/image\\/upload\\//.test(path) && !/\\/image\\/upload\\/[^/]*,/.test(path)) return path.replace('/image/upload/', '/image/upload/f_auto,q_auto,w_640,c_limit/');
    return path;
  }
  return API_BASE_URL + (path.startsWith('/') ? path : '/' + path);
}

export function assetUrl(path) {
  if (!path) return '';
  if (/^https?:\\/\\//i.test(path)) return path;
  let normalized = String(path).trim().replace(/\\\\/g, '/').replace(/^\\.\\//, '');
  normalized = normalized.replace(/^public\\/uploads\\//, 'uploads/');
  normalized = normalized.replace(/^\\/+public\\/uploads\\//, 'uploads/');
  if (normalized.startsWith('uploads/')) return apiUrl('/' + normalized);
  if (normalized.startsWith('/uploads/')) return apiUrl(normalized);
  return normalized.startsWith('/') ? normalized : '/' + normalized;
}
export const imgUrl = assetUrl;

let authCookieBased = true;
let onUnauthorized = null;
const defaultHeaders = {};
let warmupPromise = null;

export function setOnUnauthorized(fn) { onUnauthorized = fn; }
export function setDefaultHeader(name, value) {
  if (value == null) delete defaultHeaders[name];
  else defaultHeaders[name] = value;
}

async function rawRequest(path, { method = 'GET', body, headers = {}, timeout = 20000, signal } = {}) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const abortFromCaller = () => controller?.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) abortFromCaller();
    else signal.addEventListener('abort', abortFromCaller, { once: true });
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller?.abort();
  }, timeout);

  try {
    let res;
    try {
      res = await fetch(apiUrl(path), {
        method,
        headers: { ...defaultHeaders, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        credentials: authCookieBased ? 'include' : 'same-origin',
        signal: controller?.signal
      });
    } catch (cause) {
      if (timedOut) throw new ApiError('REQUEST_TIMEOUT', 'The sign-in server took too long to respond. Please try again.', 0, cause);
      if (signal?.aborted) throw new ApiError('REQUEST_ABORTED', 'The request was cancelled.', 0, cause);
      throw new ApiError('NETWORK_ERROR', 'Could not reach the sign-in server. Check your connection, then try again.', 0, cause);
    }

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
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', abortFromCaller);
  }
}

export async function api(path, opts = {}) { return rawRequest(path, opts); }

/** Wake a sleeping hosted API while the login form is being displayed. */
export function warmApi() {
  if (!warmupPromise) {
    warmupPromise = rawRequest('/health', { timeout: 90000 })
      .catch(() => null)
      .finally(() => { warmupPromise = null; });
  }
  return warmupPromise;
}

/** Retry only transient transport/gateway failures; never retry invalid credentials. */
export async function apiRetryable(path, opts = {}) {
  const delays = [700, 1800];
  let lastErr;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try { return await rawRequest(path, opts); }
    catch (err) {
      lastErr = err;
      const transient = err instanceof ApiError && (
        ['REQUEST_TIMEOUT', 'NETWORK_ERROR'].includes(err.code) ||
        [502, 503, 504].includes(err.status)
      );
      if (!transient || attempt === delays.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
  throw lastErr;
}
