import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { isOrderAppLocation } from '../src/order-app.js';
import { STATIC_ROUTES } from '../src/data/routes.js';

test('order app opens the existing protected queue and has real icons and staff shortcuts', () => {
  const manifest = JSON.parse(readFileSync('public/admin/manifest.webmanifest', 'utf8'));
  assert.equal(manifest.start_url, '/admin/orders');
  assert.equal(manifest.display, 'standalone');
  // Authentication lives outside /admin; keep it inside the app's window.
  assert.equal(manifest.scope, '/');
  for (const shortcut of manifest.shortcuts) {
    assert.equal(STATIC_ROUTES.find(route => route.path === shortcut.url)?.staffOnly, true);
  }
  for (const icon of [...manifest.icons, { src: '/admin/icons/helix-apple-touch-icon.png', sizes: '180x180' }]) {
    const bytes = readFileSync(`public${icon.src}`);
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, icon.sizes);
  }
});

test('installation belongs to staff routes and their safe login redirects', () => {
  for (const path of ['/admin', '/admin/orders?q=test', '/admin/inventory', '/login?redirect=%2Fadmin%2Forders', '/signup?redirect=/admin/orders']) {
    assert.equal(isOrderAppLocation(new URL(path, 'https://www.tierone.bio')), true, path);
  }
  for (const path of ['/', '/products', '/account', '/administrator', '/login', '/login?redirect=//evil.example/admin/orders', '/login?redirect=/products']) {
    assert.equal(isOrderAppLocation(new URL(path, 'https://www.tierone.bio')), false, path);
  }
});

async function browserApp(t, { online = true } = {}) {
  const dom = new JSDOM('<head></head><body></body>', { url: 'https://www.tierone.bio/admin/orders' });
  const { window } = dom;
  window.matchMedia = () => ({ matches: false });
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: online });
  Object.defineProperty(window, 'isSecureContext', { value: true });
  const worker = new window.EventTarget();
  const installing = new window.EventTarget();
  const registration = new window.EventTarget();
  const registrations = [];
  let updates = 0;
  registration.installing = installing;
  registration.update = async () => { updates++; };
  worker.register = async (...args) => { registrations.push(args); return registration; };
  Object.defineProperty(window.navigator, 'serviceWorker', { value: worker });
  const previous = new Map();
  for (const [key, value] of Object.entries({ window, document: window.document, navigator: window.navigator })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    window.close();
  });
  const app = await import(`../src/order-app.js?test=${t.name}`);
  app.initOrderApp();
  return { app, window, worker, registration, registrations, installing, getUpdates: () => updates };
}

test('staff metadata survives login, is removed on storefront navigation, and worker scope stays narrow', async t => {
  const { app, window, registrations, getUpdates } = await browserApp(t);
  app.syncOrderAppMetadata(window.location);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(window.document.querySelector('link[rel="manifest"]').getAttribute('href'), '/admin/manifest.webmanifest');
  assert.deepEqual(registrations, [['/admin/sw.js', { scope: '/admin/', updateViaCache: 'none' }]]);
  app.syncOrderAppMetadata(new URL('https://www.tierone.bio/login?redirect=/admin/orders'));
  assert.equal(window.document.querySelectorAll('link[rel="manifest"]').length, 1);
  app.syncOrderAppMetadata(new URL('https://www.tierone.bio/'));
  assert.equal(window.document.querySelectorAll('[data-order-app]').length, 0);
  window.dispatchEvent(new window.Event('focus'));
  assert.equal(getUpdates(), 1);
});

test('installation is prompted only by the operator and dismissed prompts can be offered again', async t => {
  const { app, window } = await browserApp(t);
  let prompts = 0;
  const offer = () => {
    const event = new window.Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => { prompts++; };
    event.userChoice = Promise.resolve({ outcome: 'dismissed' });
    window.dispatchEvent(event);
    return event;
  };
  assert.equal(offer().defaultPrevented, true);
  assert.equal(app.getOrderAppState().canInstall, true);
  assert.equal(prompts, 0);
  await app.installOrderApp();
  assert.equal(prompts, 1);
  assert.equal(app.getOrderAppState().canInstall, false);
  offer();
  assert.equal(app.getOrderAppState().canInstall, true);
  window.dispatchEvent(new window.Event('appinstalled'));
  assert.equal(app.getOrderAppState().installed, true);
  assert.equal(app.getOrderAppState().canInstall, false);
  window.history.replaceState({}, '', '/');
  assert.equal(offer().defaultPrevented, false);
});

test('connection loss requires an explicit reload after reconnecting', async t => {
  const { app, window } = await browserApp(t);
  let notifications = 0;
  const unsubscribe = app.subscribeOrderApp(() => { notifications++; });
  window.dispatchEvent(new window.Event('offline'));
  assert.equal(app.getOrderAppState().online, false);
  window.dispatchEvent(new window.Event('online'));
  assert.equal(app.getOrderAppState().online, true);
  assert.equal(app.getOrderAppState().needsRefresh, true);
  assert.equal(notifications, 2);
  unsubscribe();
});

test('an initially offline app also requires a reload after reconnecting', async t => {
  const { app, window } = await browserApp(t, { online: false });
  window.dispatchEvent(new window.Event('online'));
  assert.equal(app.getOrderAppState().needsRefresh, true);
});

test('waiting updates do not activate until the operator requests them', async t => {
  const { app, window, registration, installing } = await browserApp(t);
  Object.defineProperty(window.navigator.serviceWorker, 'controller', { value: {} });
  app.syncOrderAppMetadata(window.location);
  await new Promise(resolve => setTimeout(resolve, 0));
  let messages = 0;
  registration.waiting = { postMessage: message => { assert.deepEqual(message, { type: 'ACTIVATE_UPDATE' }); messages++; } };
  registration.dispatchEvent(new window.Event('updatefound'));
  installing.dispatchEvent(new window.Event('statechange'));
  assert.equal(app.getOrderAppState().updateAvailable, true);
  assert.equal(messages, 0);
  app.loadOrderAppUpdate();
  assert.equal(messages, 1);
});

function workerHarness() {
  const listeners = {};
  const stored = new Map();
  const deleted = [];
  const calls = [];
  let network = async () => new Response('<html>Reconnect</html>', { headers: { 'Content-Type': 'text/html' } });
  let skips = 0, claims = 0;
  const self = {
    location: { origin: 'https://www.tierone.bio' },
    addEventListener: (type, callback) => { listeners[type] = callback; },
    clients: { claim: async () => { claims++; } },
    skipWaiting: () => { skips++; },
  };
  vm.runInNewContext(readFileSync('public/admin/sw.js', 'utf8'), {
    self, URL, Response, Headers, setTimeout: fn => fn(),
    fetch: async (...args) => { calls.push(args); return network(...args); },
    caches: {
      open: async () => ({ put: async (key, value) => stored.set(key, value), match: async key => stored.get(key) }),
      keys: async () => ['tier-one-orders-offline-v0', 'tier-one-orders-offline-v1', 'tier-one-orders-offline-v2', 'another-app-cache'],
      delete: async name => deleted.push(name),
    },
  });
  async function lifecycle(type) {
    let promise;
    listeners[type]({ waitUntil: value => { promise = value; } });
    await promise;
  }
  function request(path, { method = 'GET', mode = 'navigate', destination = 'document' } = {}) {
    let response;
    listeners.fetch({ request: { url: new URL(path, self.location.origin).href, method, mode, destination }, respondWith: value => { response = value; } });
    return response;
  }
  return { self, lifecycle, request, listeners, stored, deleted, calls, setNetwork: value => { network = value; }, getSkips: () => skips, getClaims: () => claims };
}

test('order and test pushes display safe text, open only orders, and preserve active forms', async () => {
  const { self, listeners } = workerHarness();
  let shown, opened, pending, focused, message;
  const waitUntil = p => { pending = p; };
  self.registration = { showNotification: async (title, options) => { shown = { title, ...options }; } };
  const id = '55555555-1111-4111-8111-111111111111';
  listeners.push({ data: { json: () => ({ type: 'order', id, name: 'Private', url: 'https://bad.example' }) }, waitUntil });
  await pending;
  assert.equal(shown.title, 'New order');
  assert.equal(shown.tag, id);
  assert.doesNotMatch(JSON.stringify(shown), /Private|bad.example/);
  self.clients.openWindow = async path => { opened = path; };
  self.clients.matchAll = async () => [];
  const notification = { ...shown, close() {} };
  listeners.notificationclick({ notification, waitUntil });
  await pending;
  assert.equal(opened, '/admin/orders');
  opened = null;
  self.clients.matchAll = async () => [{ url: 'https://www.tierone.bio/admin/inventory',
    focus() { focused = true; }, postMessage(m) { message = m.type; } }];
  listeners.notificationclick({ notification, waitUntil });
  await pending;
  assert.equal(opened, null);
  assert.equal(focused, true);
  assert.equal(message, 'OPEN_ORDER_ALERT');
  listeners.push({ data: { json: () => ({ type: 'test' }) }, waitUntil });
  await pending;
  assert.match(shown.body, /alerts are working/);
});

test('worker caches only a generic offline page and cleans up only its own older caches', async () => {
  const worker = workerHarness();
  await worker.lifecycle('install');
  assert.deepEqual([...worker.stored.keys()], ['/admin/offline.html']);
  assert.equal(worker.getSkips(), 0);
  await worker.lifecycle('activate');
  assert.deepEqual(worker.deleted, ['tier-one-orders-offline-v0', 'tier-one-orders-offline-v1']);
  assert.equal(worker.getClaims(), 1);
  worker.listeners.message({ data: { type: 'ACTIVATE_UPDATE' } });
  assert.equal(worker.getSkips(), 1);
});

test('worker never handles APIs, mutations, storefront pages, login, or third party requests', () => {
  const worker = workerHarness();
  for (const [path, options] of [
    ['/.netlify/functions/admin-orders', { mode: 'cors' }],
    ['/.netlify/functions/admin-orders', { method: 'PATCH', mode: 'cors' }],
    ['/admin/orders', { method: 'POST' }],
    ['/admin/other', {}],
    ['/admin/icons/helix-192.png', { mode: 'no-cors' }],
    ['/login?redirect=/admin/orders', {}],
    ['/products', {}],
    ['https://other.example/admin/orders', {}],
  ]) assert.equal(worker.request(path, options), undefined, path);
  assert.equal(worker.calls.length, 0);
  assert.equal(worker.stored.size, 0);
});

test('staff navigation is live, server failures remain failures, and offline fallback contains no order data', async () => {
  const worker = workerHarness();
  await worker.lifecycle('install');
  worker.setNetwork(async () => new Response('private order data', { status: 200 }));
  assert.equal(await (await worker.request('/admin/orders?q=customer')).text(), 'private order data');
  assert.equal(worker.calls.at(-1)[1].cache, 'no-store');
  worker.setNetwork(async () => new Response('service error', { status: 503 }));
  assert.equal((await worker.request('/admin/orders')).status, 503);
  worker.setNetwork(async () => { throw new TypeError('offline'); });
  const offline = await (await worker.request('/admin/orders')).text();
  assert.equal(offline, '<html>Reconnect</html>');
  assert.equal(offline.includes('private order data'), false);
  assert.deepEqual([...worker.stored.keys()], ['/admin/offline.html']);
});

test('failed offline document downloads prevent installation instead of caching an error', async () => {
  const worker = workerHarness();
  worker.setNetwork(async () => new Response('not found', { status: 404 }));
  await assert.rejects(worker.lifecycle('install'), /Offline document/);
  assert.equal(worker.stored.size, 0);
});

test('staff launches recover once from a server failure, a bare request ID or a dropped connection', async () => {
  for (const fail of [
    () => new Response('gateway failure', { status: 502 }),
    () => new Response('Error - Request ID: 01AAAAAAAAAAAAAAAAAAAAAAAA\n'),
    () => { throw new TypeError('temporary disconnect'); },
  ]) {
    const worker = workerHarness();
    let attempts = 0;
    worker.setNetwork(async () => ++attempts === 1 ? fail() : new Response('<html>Live</html>'));
    const response = await worker.request('/admin/orders');
    assert.equal(await response.text(), '<html>Live</html>');
    assert.equal(attempts, 2);
    assert.equal(worker.stored.size, 0);
  }
});

test('persistent launch errors show recovery without hiding the HTTP failure or retrying indefinitely', async () => {
  const worker = workerHarness();
  await worker.lifecycle('install');
  let attempts = 0;
  worker.setNetwork(async () => {
    attempts++;
    return new Response('upstream error', { status: 500, headers: { 'X-Nf-Request-Id': 'sample' } });
  });
  const response = await worker.request('/admin/finance');
  assert.equal(attempts, 2);
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('X-Nf-Request-Id'), 'sample');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(await response.text(), '<html>Reconnect</html>');
  assert.deepEqual([...worker.stored.keys()], ['/admin/offline.html']);
});

test('auth, rate limits, missing pages and retry-after directives do not trigger retries', async () => {
  for (const status of [401, 403, 404, 429, 503]) {
    const worker = workerHarness();
    worker.setNetwork(async () => new Response('server response', { status, headers: { 'Retry-After': '10' } }));
    const response = await worker.request('/admin/orders');
    assert.equal(worker.calls.length, 1);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Retry-After'), '10');
    if (status === 503) assert.match(await response.text(), /Try again/);
    else assert.equal(await response.text(), 'server response');
  }
});

test('only same-origin startup bundles retry, without putting assets into the offline cache', async () => {
  for (const [path, destination] of [['/assets/vendor-test.css', 'style'], ['/assets/index-test.js', 'script'], ['/assets/rolldown-runtime-test.js','script']]) {
    const worker = workerHarness();
    const options = { mode: 'cors', destination };
    assert.equal(worker.request('https://other.example' + path, options), undefined);
    assert.equal(worker.request('/.netlify/functions/admin-orders', options), undefined);
    assert.equal(worker.request('/assets/other-test.js', options), undefined);
    let calls = 0;
    worker.setNetwork(async () => ++calls === 1 ? new Response('error', { status: 500 }) : new Response('asset'));
    assert.equal(await (await worker.request(path, options)).text(), 'asset');
    assert.equal(calls, 2);
    assert.equal(worker.calls[0][1], undefined);
    assert.equal(worker.calls[1][1].cache, 'no-store');
    worker.setNetwork(async () => new Response('server error', { status: 502 }));
    assert.equal((await worker.request(path, options)).status, 502);
    assert.equal(worker.stored.size, 0);
  }
});
