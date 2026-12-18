import { $ } from './shared/dom.js';
import { api, apiRetryable, warmApi, ApiError } from './shared/api.js';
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

// Render free instances may sleep after inactivity. Start waking the API as
// soon as this page opens, while the staff member enters their credentials.
void warmApi();

if (params.get('loggedOut') !== '1') {
  api('/api/auth/me', { timeout: 90000 })
    .then((me) => goTo(me.role))
    .catch(() => {
      /* not logged in or API is still waking — keep the login form available */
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
  btn.textContent = 'Connecting…';

  try {
    const me = await apiRetryable('/api/auth/login', {
      method: 'POST', body: { username, password }, timeout: 90000
    });
    goTo(me.role);
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.code === 'ACCOUNT_LOCKED' || err.code === 'RATE_LIMITED' || err.code === 'ACCOUNT_DISABLED') {
        errBox.textContent = err.message;
      } else if (err.code === 'BAD_CREDENTIALS') {
        errBox.textContent = 'Username/email or password is incorrect. Check your details and try again.';
      } else if (err.code === 'REQUEST_TIMEOUT') {
        errBox.textContent = 'The sign-in service is still waking up or is temporarily unavailable. Please wait a moment and try again.';
      } else if (err.code === 'NETWORK_ERROR') {
        errBox.textContent = 'Unable to reach the sign-in server. Check your internet connection or try again in a moment.';
      } else if (err.status >= 500) {
        errBox.textContent = 'The sign-in service is temporarily unavailable. Please try again shortly.';
      } else {
        errBox.textContent = err.message || 'Unable to sign in. Please try again.';
      }
    } else {
      console.error('Staff sign-in failed:', err);
      errBox.textContent = 'An unexpected sign-in error occurred. Refresh the page and try again.';
    }
    errBox.hidden = false;
    $('#password').select();
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.textContent = 'Sign in';
  }
});
