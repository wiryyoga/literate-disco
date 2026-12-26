// Service worker Premier: установка как приложения, офлайн-страница, кеш статики и push-уведомления.
// API, опубликованные сайты и админка не кешируются никогда; страницы — сначала из сети.
'use strict';
const V = 'premier-v3';
const PRE = ['/offline.html', '/icons/icon-192.png'];
const MAX_STATIC = 128;
const STATIC = /^\/(js|en\/js|theme|fonts|vendor|icons|core|css)\/|^\/[^/]+\.(css|png|svg|ico|woff2|webp|jpg)$/;
const SKIP = /^\/(api|s|panelp|admin|ws)(\/|$)|^\/sw\.js$/;

self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(PRE.map(url => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(Promise.all([
  caches.keys().then((ks) => Promise.all(ks.filter((k) => /^premier-v\d+$/.test(k) && k !== V).map((k) => caches.delete(k)))),
  caches.open(V).then(trim)
]).then(() => self.clients.claim())); });

// Cache.keys() возвращает записи в порядке добавления. Оставляем последнюю версию каждого файла.
async function trim(cache) {
  const keep = new Set(), old = [];
  for (const req of (await cache.keys()).reverse()) {
    const u = new URL(req.url);
    if (PRE.includes(u.pathname + u.search)) continue;
    u.searchParams.delete('v');
    if (keep.size >= MAX_STATIC || keep.has(u.href)) old.push(cache.delete(req));
    else keep.add(u.href);
  }
  await Promise.all(old);
}

self.addEventListener('fetch', (e) => {
  const r = e.request; if (r.method !== 'GET' || r.headers.has('range')) return;
  const u = new URL(r.url); if (u.origin !== location.origin || SKIP.test(u.pathname)) return;
  if (r.mode === 'navigate') { e.respondWith(fetch(r).catch(() => caches.match('/offline.html', { cacheName: V }))); return; }
  if (!STATIC.test(u.pathname)) return;
  const lookup = caches.open(V).then(async (cache) => ({ cache, hit: await cache.match(r) })).catch(() => ({}));
  const update = lookup.then(async ({ cache, hit }) => {
    if (hit && u.searchParams.has('v') && !u.pathname.endsWith('.html')) return;
    const res = await fetch(r);
    const save = cache && res.ok && res.type === 'basic' && !res.redirected
      ? cache.put(r, res.clone()).then(() => !hit && trim(cache)) : null;
    return { res, save };
  });
  e.respondWith(lookup.then(({ hit }) => hit || update.then(({ res }) => res)).catch(() => Response.error()));
  e.waitUntil(update.then((result) => result && result.save).catch(() => {}));
});

self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Premier', { body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', tag: d.tag || undefined, data: { url: d.url || '/chat' } }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/chat', location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const same = list.find((w) => new URL(w.url).origin === location.origin);
    if (same) return same.focus().then((w) => (w && w.url !== url && 'navigate' in w ? w.navigate(url).catch(() => w) : w));
    return self.clients.openWindow(url);
  }));
});
