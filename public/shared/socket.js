/**
 * Socket.IO connection manager. The Socket.IO client bundle and websocket
 * endpoint are served by the Render API origin, not Firebase Hosting.
 */
import { el } from './dom.js';
import { API_BASE_URL } from './api.js';

let socket = null;
const handlers = new Map();
let onReconnect = null;
const connectionHandlers = new Set();
let banner = null;
let bannerMode = 'none';
let customerCtx = { tableToken: null, orderIds: [] };

export async function connectSocket({ mode = 'staff', tableToken = null, orderIds = [], onReady } = {}) {
  bannerMode = mode;
  if (mode === 'customer') customerCtx = { tableToken, orderIds: [...orderIds] };
  ensureBanner();
  await loadIoScript();
  socket = window.io(API_BASE_URL, {
    withCredentials: true,
    reconnection: true,
    reconnectionDelay: 500,
    reconnectionDelayMax: 5000,
    transports: ['websocket', 'polling']
  });
  socket.on('connect', () => {
    hideBanner();
    const payload = mode === 'customer' ? { tableToken: customerCtx.tableToken, orderIds: customerCtx.orderIds } : {};
    socket.emit('join', payload);
    notifyConnection(true);
    if (onReconnect && socket.recovered !== true) onReconnect();
    if (onReady) onReady();
  });
  socket.on('disconnect', () => { notifyConnection(false); showBanner('reconnecting'); });
  socket.io.on('reconnect_attempt', () => { notifyConnection(false); showBanner('reconnecting'); });
  for (const [event, fns] of handlers) for (const fn of fns) socket.on(event, fn);
}

export function joinCustomerOrders(orderIds) {
  customerCtx.orderIds = [...orderIds];
  if (socket && socket.connected && customerCtx.tableToken) socket.emit('join', { tableToken: customerCtx.tableToken, orderIds: customerCtx.orderIds });
}
export function setOnReconnect(fn) { onReconnect = fn; if (socket && socket.connected) fn(); }
export function on(event, fn) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event).add(fn);
  if (socket) socket.on(event, fn);
  return () => { const set = handlers.get(event); if (set) set.delete(fn); };
}
export function emit(event, payload) { if (socket && socket.connected) socket.emit(event, payload); }
export function is_connected() { return !!(socket && socket.connected); }
export function onConnectionChange(fn) {
  connectionHandlers.add(fn);
  fn(is_connected());
  return () => connectionHandlers.delete(fn);
}
function notifyConnection(connected) {
  for (const fn of connectionHandlers) {
    try { fn(connected); } catch {}
  }
}

function loadIoScript() {
  if (window.io) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = API_BASE_URL + '/socket.io/socket.io.js';
    script.onload = resolve;
    script.onerror = () => reject(new Error('Socket.IO client bundle failed to load from the API server'));
    document.head.appendChild(script);
  });
}
function ensureBanner() {
  if (banner) return;
  banner = el('div', { class: 'conn-banner', role: 'status', 'aria-live': 'polite', text: 'Connection lost — reconnecting…' });
  document.body.appendChild(banner);
}
function showBanner(kind) {
  if (!banner || bannerMode === 'none') return;
  banner.classList.add('show');
  banner.classList.toggle('reconnecting', kind === 'reconnecting');
  banner.textContent = kind === 'reconnecting' ? 'Reconnecting…' : 'You are offline — orders may not send';
}
function hideBanner() { if (banner) banner.classList.remove('show'); }
