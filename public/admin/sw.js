// Deliberately no cached application HTML, bundles, API calls, or order data.
// Every staff navigation goes to the network; an offline launch gets only a
// generic reconnect screen. Bump the version when that screen changes.
const CACHE_PREFIX = 'tier-one-orders-offline-';
const CACHE_NAME = `${CACHE_PREFIX}v1`;
const OFFLINE_URL = '/admin/offline.html';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch(OFFLINE_URL, { cache: 'reload' });
    if (!response.ok || !response.headers.get('Content-Type')?.includes('text/html')) {
      throw new Error('Offline document could not be loaded.');
    }
    const cache = await caches.open(CACHE_NAME);
    await cache.put(OFFLINE_URL, response);
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'ACTIVATE_UPDATE') self.skipWaiting();
  if (event.data?.type === 'CHECK_ALERTS') event.ports[0]?.postMessage('READY');
});

self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { /* Always display a visible, generic notification. */ }
  const test = payload?.type === 'test';
  const order = payload?.type === 'order';
  const id = order && /^[a-f0-9-]{36}$/.test(payload.id) ? payload.id : null;
  event.waitUntil(self.registration.showNotification(order ? 'New order' : 'Tier One Orders', {
    body: test ? 'Order alerts are working.' : 'Open Tier One Orders to review the order list.',
    icon: '/admin/icons/helix-192.png',
    ...(id && { tag: id }),
    data: { order },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window' });
    const app = windows.find(client => new URL(client.url).pathname.startsWith('/admin/'));
    if (!app) return self.clients.openWindow('/admin/orders');
    // Don't automatically navigate away from an unfinished staff form.
    if (event.notification.data?.order) app.postMessage({ type: 'OPEN_ORDER_ALERT' });
    return app.focus();
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || event.request.mode !== 'navigate'
      || url.origin !== self.location.origin || !url.pathname.startsWith('/admin/')) return;
  event.respondWith((async () => {
    try {
      return await fetch(event.request, { cache: 'no-store' });
    } catch {
      const cache = await caches.open(CACHE_NAME);
      return await cache.match(OFFLINE_URL) || new Response('Tier One Orders is offline. Reconnect and reload.', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  })());
});
