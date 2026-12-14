/**
 * Staff auth helpers shared by the kitchen, waiter and manager apps.
 * Auth is a httpOnly cookie, so the browser attaches it automatically;
 * these helpers only resolve "who am I" and gate pages by role.
 */
import { api, setOnUnauthorized } from './api.js';

let me = null;
let logoutPromise = null;

/** Redirect unauthenticated staff to the login page (once). */
export function installAuthRedirect() {
  setOnUnauthorized(() => {
    const back = encodeURIComponent(location.pathname + location.search);
    if (!location.pathname.endsWith('/login.html')) location.replace(`/login.html?next=${back}`);
  });
}

/**
 * Resolve the current staff member. Redirects unauthenticated staff to login.
 * @param {string[]} [roles] allowed roles; omit to allow any staff
 * @returns {Promise<{id,name,role}>}
 */
export async function requireStaff(roles) {
  installAuthRedirect();
  try {
    me = await api('/api/auth/me');
  } catch (e) {
    const back = encodeURIComponent(location.pathname + location.search);
    location.replace(`/login.html?next=${back}`);
    return new Promise(() => {});
  }
  if (roles && roles.length && !roles.includes(me.role)) {
    document.body.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'guard-message';
    box.textContent = `Your role (${me.role}) cannot open this page.`;
    const link = document.createElement('a');
    link.href = homeFor(me.role);
    link.className = 'btn btn-primary';
    link.textContent = 'Go to my screen';
    box.append(document.createElement('br'), link);
    document.body.append(box);
    return new Promise(() => {});
  }
  return me;
}

export function currentStaff() {
  return me;
}

/** Default landing page per role. */
export function homeFor(role) {
  if (role === 'chef') return '/kitchen/';
  if (role === 'waiter') return '/waiter/';
  return '/manager/';
}

/** End the server cookie session before returning to a clean login screen. */
export function logout() {
  if (logoutPromise) return logoutPromise;
  me = null;
  const button = document.querySelector('#logout');
  if (button) {
    button.disabled = true;
    button.textContent = 'Signing out…';
    button.setAttribute('aria-busy', 'true');
  }
  logoutPromise = (async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', timeout: 8000 });
    } catch (error) {
      // Always leave the protected UI. The server-side expiry response is
      // authoritative; the login page will not auto-redirect on this visit.
    } finally {
      location.replace('/login.html?loggedOut=1');
    }
  })();
  return logoutPromise;
}
