const apiBase = (process.env.API_BASE_URL || 'https://cape-town-backend.onrender.com').replace(/\/+$/, '');
const frontendBase = (process.env.FRONTEND_URL || 'https://digital-menu-scan.web.app').replace(/\/+$/, '');
const timeout = 15000;

async function check(name, url, validate) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout), redirect: 'follow' });
  const result = await validate(response);
  if (!result.ok) {
    throw new Error(`${name} failed: HTTP ${response.status}; ${result.message || response.url}`);
  }
  console.log(`PASS ${name}: HTTP ${response.status}`);
}

await check('API liveness', `${apiBase}/health`, async (res) => {
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok && body?.ok === true && body?.data?.status === 'up', message: JSON.stringify(body) };
});

await check('API readiness', `${apiBase}/health/ready`, async (res) => {
  const body = await res.json().catch(() => ({}));
  return {
    ok: res.ok && body?.ok === true && body?.data?.checks?.database === 'connected' && body?.data?.checks?.durableImageStorage === 'configured',
    message: JSON.stringify(body)
  };
});

await check('Public menu API', `${apiBase}/api/public/menu?lang=en`, async (res) => {
  const body = await res.json().catch(() => ({}));
  return {
    ok: res.ok && body?.ok === true && Array.isArray(body?.data?.items) && Array.isArray(body?.data?.categories),
    message: JSON.stringify(body).slice(0, 500)
  };
});

for (const [name, path] of [
  ['Firebase login page', '/login.html'],
  ['Firebase manager app', '/manager/index.html'],
  ['Firebase customer menu', '/customer/index.html']
]) {
  await check(name, `${frontendBase}${path}`, async (res) => {
    const html = await res.text();
    return { ok: res.ok && /<html|<!doctype html/i.test(html), message: res.url };
  });
}

// This endpoint is intentionally protected. A 401 from Render proves the
// Firebase redirect reached the authenticated API instead of Firebase's 404.
await check('Firebase QR PDF redirect', `${frontendBase}/api/tables/qr-sheet.pdf`, async (res) => {
  const contentType = res.headers.get('content-type') || '';
  const reachedApi = new URL(res.url).hostname === new URL(apiBase).hostname;
  const expected = reachedApi && (res.status === 401 || (res.ok && contentType.includes('application/pdf')));
  return { ok: expected, message: `finalUrl=${res.url}; contentType=${contentType}` };
});

console.log('Production smoke checks passed.');
