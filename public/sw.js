/* Cape Town K Hotel service worker. */
const VERSION='ep-v15',STATIC=`${VERSION}-static`,RUNTIME=`${VERSION}-runtime`;
const PRECACHE=['/menu','/kitchen/index.html','/waiter/index.html','/manager/index.html','/login.html','/offline.html','/shared/base.css','/shared/browser-check.js','/shared/api.js','/shared/audio.js','/shared/auth.js','/shared/dom.js','/shared/format.js','/shared/i18n.js','/shared/socket.js','/shared/store.js','/shared/theme.js','/shared/haptics.js','/shared/pull-to-refresh.js','/shared/image-visibility.css','/customer/style.css','/customer/menu.js','/customer/cart.js','/customer/tracker.js','/kitchen/kitchen.css','/kitchen/mobile.css','/kitchen/kitchen.js','/kitchen/mobile.js','/waiter/waiter.css','/waiter/waiter.js','/manager/manager.css','/manager/responsive.css','/manager/feedback.css','/manager/manager.js','/manager/ui.js','/manager/views/audit.js','/manager/views/dashboard.js','/manager/views/menu.js','/manager/views/orders.js','/manager/views/promos.js','/manager/views/reports.js','/manager/views/settings.js','/manager/views/staff.js','/manager/views/tables.js','/manager/views/feedback.js','/login.js','/manifest.json','/icons/icon-192.png','/icons/icon-512.png','/icons/logo.svg'];
self.addEventListener('install',e=>e.waitUntil(caches.open(STATIC).then(c=>Promise.all(PRECACHE.map(u=>c.add(u).catch(()=>{})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>!k.startsWith(VERSION)).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);if(u.origin!==self.location.origin)return;
  // Keep authentication code fresh after Firebase deployments. Never serve an
  // older login bundle/API wrapper before checking the deployed version.
  if(['/login.js','/shared/api.js'].includes(u.pathname)){e.respondWith(networkFirst(r,STATIC));return;}
  if(u.pathname.startsWith('/api/')){if(u.pathname==='/api/public/menu')e.respondWith(networkFirst(r,RUNTIME));return;}
  if(r.mode==='navigate'||u.pathname==='/menu'){e.respondWith(networkFirst(r,STATIC,['/offline.html']));return;}
  e.respondWith(staleWhileRevalidate(r,STATIC));
});
async function matchCache(n,k){try{return await caches.match(k,{cacheName:n});}catch{return undefined;}}
function putCache(n,r,s){try{caches.open(n).then(c=>c.put(r,s.clone())).catch(()=>{});}catch{}}
function offline(){return new Response('Offline',{status:503,headers:{'Content-Type':'text/plain'}});}
async function networkFirst(r,n,f=[]){try{const s=await fetch(r);if(s?.ok)putCache(n,r,s);return s;}catch{for(const k of [r,...f]){const c=await matchCache(n,k);if(c)return c;}return offline();}}
async function staleWhileRevalidate(r,n){const c=await matchCache(n,r);fetch(r).then(s=>{if(s?.ok)putCache(n,r,s);}).catch(()=>{});if(c)return c;try{return await fetch(r);}catch{return offline();}}
