/**
 * Manager dashboard shell + hash router.
 * Each view is a lazy-loaded module exporting { title, render(root) }.
 */
import { $, $$, el } from '../shared/dom.js';
import { connectSocket, on, onConnectionChange } from '../shared/socket.js';
import { requireStaff, logout } from '../shared/auth.js';
import { initModal, toast } from './ui.js';

const NAV = [
  { route: 'dashboard', label: 'Dashboard', ico: '📊', load: () => import('./views/dashboard.js') },
  { route: 'orders', label: 'Orders', ico: '🧾', load: () => import('./views/orders.js?v=20261218-2') },
  { route: 'menu', label: 'Menu', ico: '🍽️', load: () => import('./views/menu.js') },
  { route: 'inventory', label: 'Inventory & purchasing', ico: '📦', load: () => import('./views/inventory.js') },
  { route: 'tables', label: 'Tables & QR', ico: '🔳', load: () => import('./views/tables.js') },
  { route: 'feedback', label: 'Feedback & ratings', ico: '⭐', load: () => import('./views/feedback.js') },
  { route: 'staff', label: 'Staff', ico: '👥', load: () => import('./views/staff.js') },
  { route: 'promos', label: 'Promos', ico: '🏷️', load: () => import('./views/promos.js') },
  { route: 'reports', label: 'Reports', ico: '📈', load: () => import('./views/reports.js') },
  { route: 'settings', label: 'Settings', ico: '⚙️', load: () => import('./views/settings.js') },
  { route: 'audit', label: 'Audit log', ico: '📜', load: () => import('./views/audit.js') }
];
const QUICK_NAV = ['dashboard', 'orders', 'menu', 'feedback', 'tables'];
const liveListeners = new Set();
export function onLiveStats(fn) { liveListeners.add(fn); return () => liveListeners.delete(fn); }

function buildNav() {
  const nav = $('#side-nav');
  const mobile = $('#mobile-nav');
  nav.replaceChildren(); mobile.replaceChildren();
  for (const item of NAV) nav.append(el('a', { href: `#/${item.route}`, 'data-route': item.route }, el('span', { class: 'ico', text: item.ico }), el('span', { text: item.label })));
  for (const route of QUICK_NAV) {
    const item = NAV.find((entry) => entry.route === route);
    mobile.append(el('a', { href: `#/${item.route}`, 'data-route': item.route, 'aria-label': item.label }, el('span', { class: 'ico', 'aria-hidden': 'true', text: item.ico }), el('span', { text: item.label })));
  }
  mobile.append(el('button', { type: 'button', id: 'mobile-more', 'aria-label': 'More manager pages' }, el('span', { class: 'ico', text: '•••' }), el('span', { text: 'More' })));
  $('#mobile-more').addEventListener('click', () => { $('#sidebar').classList.add('open'); $('#side-backdrop').classList.add('show'); });
}
let navigationVersion = 0;
async function router() {
  const version = ++navigationVersion;
  const route = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('?')[0];
  const item = NAV.find((n) => n.route === route) || NAV[0];
  $$('#side-nav a, #mobile-nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === item.route));
  $('#page-title').textContent = item.label;
  $('#sidebar').classList.remove('open');
  $('#side-backdrop').classList.remove('show');
  const root = $('#content');
  root.replaceChildren();
  root.setAttribute('aria-busy', 'true');
  root.append(el('div', { class: 'page-loading', role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', { text: `Loading ${item.label}…` })
  ));
  try {
    const mod = await item.load();
    if (version !== navigationVersion) return;
    const viewRoot = document.createElement('div');
    await mod.render(viewRoot);
    if (version !== navigationVersion) return;
    root.replaceChildren(...viewRoot.childNodes);
  } catch (err) {
    if (version !== navigationVersion) return;
    root.replaceChildren(el('div', { class: 'panel text-danger', role: 'alert' },
      el('p', { text: `Could not load ${item.label}: ${err.message || 'Unexpected error'}` }),
      el('button', { class: 'btn btn-primary', type: 'button', text: 'Try again', onclick: () => router() })
    ));
  } finally {
    if (version === navigationVersion) root.setAttribute('aria-busy', 'false');
  }
}
function clock() { $('#clock').textContent = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
async function boot() {
  const me = await requireStaff(['manager']);
  $('#whoami').textContent = me.name; initModal(); buildNav(); clock();
  const clockTimer = setInterval(clock, 30000);
  window.addEventListener('pagehide', () => clearInterval(clockTimer), { once: true });
  $('#logout').addEventListener('click', logout);
  $('#refresh-page').addEventListener('click', () => router());
  const sidebar = $('#sidebar'); const backdrop = $('#side-backdrop');
  const setSidebar = (open) => { sidebar.classList.toggle('open', open); backdrop.classList.toggle('show', open); };
  $('#menu-toggle').addEventListener('click', () => setSidebar(!sidebar.classList.contains('open')));
  backdrop.addEventListener('click', () => setSidebar(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setSidebar(false); });
  $('#collapse-toggle').addEventListener('click', () => { sidebar.classList.toggle('collapsed'); localStorage.setItem('sidebarCollapsed', String(sidebar.classList.contains('collapsed'))); });
  if (localStorage.getItem('sidebarCollapsed') === 'true') sidebar.classList.add('collapsed');
  window.addEventListener('hashchange', router);
  on('stats:update', (payload) => { for (const fn of liveListeners) { try { fn(payload); } catch {} } });
  on('order:new', () => toast('New order received'));
  on('order:updated', (p) => { if (p?.status === 'ready') toast(`Order ${p.no || ''} is ready`); });
  const unsubscribeConnection = onConnectionChange((connected) => {
    $('#live-dot').classList.toggle('off', !connected);
    $('#live-dot').title = connected ? 'Live updates connected' : 'Live updates disconnected';
    $('#live-status').textContent = connected ? 'Live' : 'Offline updates';
  });
  window.addEventListener('pagehide', unsubscribeConnection, { once: true });
  // Realtime is optional: never hold the first manager screen behind it.
  await router();
  connectSocket({ mode: 'staff' })
    .catch(() => {
      $('#live-dot').classList.add('off');
      $('#live-status').textContent = 'Live updates unavailable';
      toast('Live updates unavailable. Dashboard remains usable.', 'warning');
    });
}
boot();
