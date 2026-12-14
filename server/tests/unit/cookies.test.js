import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCookies, authCookieOptions, AUTH_COOKIE } from '../../utils/cookies.js';

test('parseCookies decodes valid cookie values', () => {
  assert.deepEqual(parseCookies('a=one; ep_token=abc%2Edef'), { a: 'one', ep_token: 'abc.def' });
});

test('parseCookies tolerates malformed percent encoding', () => {
  assert.deepEqual(parseCookies('ep_token=%E0%A4%A; theme=dark'), { ep_token: '%E0%A4%A', theme: 'dark' });
});

test('parseCookies ignores malformed cookie segments and empty names', () => {
  assert.deepEqual(parseCookies('broken; =empty; good=value'), { good: 'value' });
});

test('auth cookie is HTTP-only and cross-site secure in production', () => {
  const options = authCookieOptions(true, 60_000);
  assert.equal(AUTH_COOKIE, 'ep_token');
  assert.equal(options.httpOnly, true);
  assert.equal(options.secure, true);
  assert.equal(options.sameSite, 'none');
  assert.equal(options.path, '/');
  assert.equal(options.maxAge, 60_000);
});
