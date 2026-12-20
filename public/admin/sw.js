// Deliberately no cached application HTML, bundles, API calls, or order data.
// Every staff navigation goes to the network; an offline launch gets only a
// generic reconnect screen. Bump the version when that screen changes.
const CACHE_PREFIX = 'tier-one-orders-offline-';
const CACHE_NAME = `${CACHE_PREFIX}v2`;
const OFFLINE_URL = '/admin/offline.html';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch(OFFLINE_URL, { cache: 'reload' });
    if (!response.ok || !response.headers.get('Content-Type')?.includes('text/html')
        || await launchFailed(response)) {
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

// A hosting failure can arrive as a successful response containing only
// a request ID. Don't buffer a successful JS or CSS download.
async function launchFailed(response, asset = false) {
  if ([500, 502, 503, 504].includes(response.status)) return true;
  if (response.status !== 200) return false;
  if (asset && !response.headers.get('Content-Type')?.startsWith('text/plain')) return false;
  const text = await response.clone().text();
  return /^\s*Error\s*-\s*Request ID:\s*[A-Z0-9]{26}\s*$/i.test(text);
}

async function recoveryPage(failure) {
  // Keep server failure status codes and diagnostic headers without
  // retaining any server error body, staff HTML or order information.
  let page;
  try {
    const cache = await caches.open(CACHE_NAME);
    page = await cache.match(OFFLINE_URL);
  } catch { /* Storage is sometimes unavailable on a phone. */ }
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    'X-Robots-Tag': 'noindex, nofollow',
  });
  for (const name of ['Retry-After', 'X-Nf-Request-Id']) {
    const value = failure?.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(page?.body ?? '<meta name="viewport" content="width=device-width,initial-scale=1"><p>Tier One Orders could not load.</p><a href="/admin/orders">Try again</a>', {
    status: failure ? (failure.ok ? 503 : failure.status) : 200, headers,
  });
}

async function loadForLaunch(request, asset = false) {
  let failure;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = asset && attempt === 0
        ? await fetch(request)
        : await fetch(request, { cache: 'no-store' });
      if (!await launchFailed(response, asset)) return response;
      failure = response;
      if (response.headers.has('Retry-After')) break;
    } catch {
      if (request.signal?.aborted || self.navigator?.onLine === false) break;
    }
    if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (asset) return failure ?? Response.error();
  return recoveryPage(failure);
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && /^\/admin\/(?:orders|inventory|finance|dealers)\/?$/.test(url.pathname)) {
    event.respondWith(loadForLaunch(event.request));
  } else if (['style', 'script'].includes(event.request.destination)
      && /^\/assets\/(?:index|vendor|rolldown-runtime)-[\w-]+\.(?:css|js)$/.test(url.pathname)) {
    event.respondWith(loadForLaunch(event.request, true));
  }
});
