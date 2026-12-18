import { $ } from './shared/dom.js';
import { api, ApiError } from './shared/api.js';
import { homeFor } from './shared/auth.js';

const form = $('#login-form');
const errBox = $('#login-error');
const btn = $('#login-btn');

const params = new URLSearchParams(location.search);
const next = params.get('next');

function goTo(role) {
  if (next && next.startsWith('/') && !next.startsWith('//')) location.href = next;
  else location.href = homeFor(role);
}

// Do not bounce back to a protected dashboard immediately after logout,
// even if a browser delays applying the cookie-expiry response.
if (params.get('loggedOut') !== '1') {
  api('/api/auth/me')
    .then((me) => goTo(me.role))
    .catch(() => {
      /* not logged in — show the form */
    });
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errBox.hidden = true;
  const username = $('#username').value.trim();
  const password = $('#password').value;
  if (!username || !password) {
    errBox.textContent = 'Enter your username or email and password.';
    errBox.hidden = false;
    return;
  }

  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = 'Signing in…';

  try {
    const me = await api('/api/auth/login', { method: 'POST', body: { username, password } });
    goTo(me.role);
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.code === 'ACCOUNT_LOCKED' || err.code === 'RATE_LIMITED') {
        errBox.textContent = err.message;
      } else if (err.code === 'ACCOUNT_DISABLED') {
        errBox.textContent = err.message;
      } else if (err.code === 'BAD_CREDENTIALS') {
        errBox.textContent = 'Username/email or password is incorrect. Check your details and try again.';
      } else if (err.status >= 500) {
        errBox.textContent = 'The sign-in service is temporarily unavailable. Please try again shortly.';
      } else {
        errBox.textContent = err.message || 'Unable to sign in. Please try again.';
      }
    } else {
      console.error('Staff sign-in failed:', err);
      errBox.textContent = 'Cannot connect to the sign-in service. Check your internet connection and try again.';
    }
    errBox.hidden = false;
    $('#password').select();
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.textContent = 'Sign in';
  }
});
