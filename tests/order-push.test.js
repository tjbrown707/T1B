import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { generateVAPIDKeys } from 'web-push';
import { createPushHandler } from '../netlify/functions/admin-order-push.js';
import { validEndpoint, sendPush, dispatchOrderPush, pushConfig } from '../netlify/functions/_shared/order-push.js';

const keys = generateVAPIDKeys();
const subscription = {
  endpoint: 'https://web.push.apple.com/example',
  keys: { auth: Buffer.alloc(16, 1).toString('base64url'), p256dh: generateVAPIDKeys().publicKey },
};
const id = '22222222-2222-4222-8222-222222222222';
const user = { id: 'staff', email_confirmed_at: '2026-01-01', app_metadata: { role: 'order_manager' } };
const post = body => new Request('https://www.tierone.bio/.netlify/functions/admin-order-push', {
  method: 'POST', body: JSON.stringify(body),
});
function setup(t) {
  const old = globalThis.Netlify;
  globalThis.Netlify = { env: { get: name => name === 'T1_ORDER_PUSH_VAPID_20261219' ? JSON.stringify(keys) : undefined } };
  t.after(() => { globalThis.Netlify = old; });
}

test('push requests are encrypted, scoped to allowed providers and never follow redirects', async t => {
  setup(t);
  for (const endpoint of ['http://web.push.apple.com/x', 'https://web.push.apple.com@evil.example/foo',
    'https://web.push.apple.com.other.test/foo', 'https://web.push.apple.com:9090/foo', 'http://localhost/x']) {
    assert.equal(validEndpoint(endpoint), false);
  }
  const status = await sendPush(subscription, pushConfig(), id, async (endpoint, { headers, body, redirect }) => {
    assert.equal(endpoint, subscription.endpoint);
    assert.equal(redirect, 'error');
    assert.equal(headers.Topic, id.replaceAll('-', ''));
    assert.equal(headers['Content-Encoding'], 'aes128gcm');
    assert.match(headers.Authorization, /^vapid /);
    assert.equal(body.includes(id), false);
    assert.equal(JSON.stringify(headers).includes(keys.privateKey), false);
    return { status: 201 };
  });
  assert.equal(status, 201);
});

test('deployment probes return only configuration status, even when HEAD is forwarded as GET', async t => {
  setup(t);
  const handler = createPushHandler();
  for (const method of ['GET', 'HEAD']) {
    const response = await handler(new Request('https://www.tierone.bio/.netlify/functions/admin-order-push', { method }));
    assert.equal(response.status, 204);
    assert.equal(await response.text(), '');
  }
  globalThis.Netlify.env.get = () => undefined;
  assert.equal((await handler(new Request('https://www.tierone.bio/.netlify/functions/admin-order-push'))).status, 503);
});

test('only staff can enroll, test or disable their own device, and only the public key is exposed', async t => {
  setup(t);
  const denied = createPushHandler(async (_, fail) => ({ response: fail(403, 'Staff only') }));
  for (const action of ['status', 'enable', 'test', 'disable']) {
    assert.equal((await denied(post({ action, subscription }))).status, 403);
  }
  const filters = [];
  let stored, sent;
  const db = {
    upsert(row) { stored = row; return {}; },
    select() { return this; }, delete() { return this; },
    eq(key, value) { filters.push([key, value]); return this; },
    maybeSingle() { return { data: stored }; },
  };
  const handler = createPushHandler(async () => ({ user, supabase: { from: () => db } }),
    async data => { sent = data; return 201; });
  assert.deepEqual(await (await handler(post({ action: 'status' }))).json(), { enabled: false, publicKey: keys.publicKey });
  assert.equal((await handler(post({ action: 'enable', subscription: { ...subscription, keys: {} } }))).status, 400);
  assert.equal((await handler(post({ action: 'enable', subscription, user_id: 'other' }))).status, 200);
  assert.deepEqual(stored, { ...subscription, user_id: user.id });
  for (const action of ['test', 'disable']) {
    assert.equal((await handler(post({ action, endpoint: subscription.endpoint }))).status, 200);
    assert.deepEqual(filters.splice(0), [['user_id', user.id], ['endpoint', subscription.endpoint]]);
  }
  assert.deepEqual(sent, stored);
});

test('accepted deliveries acknowledge only their lease, revoked staff and stale endpoints are removed, failures retry', async t => {
  setup(t);
  const removed = [];
  const sent = [];
  const jobs = ['ok', 'revoked', 'gone', 'timeout', 'lookup-error'].map(device_id => ({
    id: device_id, device_id, user_id: device_id, lease: 'lease-' + device_id,
  }));
  const supabase = {
    rpc(name, args) {
      assert.equal(name, 'claim_order_push');
      assert.equal(args.p_order_id, id);
      return { data: jobs };
    },
    auth: { admin: { getUserById: async key => key === 'lookup-error' ? { error: { status: 503 } }
      : { data: { user: key === 'revoked' ? { ...user, app_metadata: {} } : user } } } },
    from(name) {
      const record = { name };
      return { delete() { removed.push(record); return this; }, eq(k, v) { record[k] = v; return this; } };
    },
  };
  await dispatchOrderPush(supabase, id, async job => {
    sent.push(job.id);
    if (job.id === 'timeout') throw new Error('timeout');
    return job.id === 'ok' ? 201 : 410;
  });
  assert.deepEqual(sent.sort(), ['gone', 'ok', 'timeout']);
  assert.deepEqual(removed.sort((a,b) => a.id.localeCompare(b.id)), [
    { name: 'order_push_devices', id: 'gone', user_id: 'gone' },
    { name: 'order_push_queue', id: 'ok', lease: 'lease-ok' },
    { name: 'order_push_devices', id: 'revoked', user_id: 'revoked' },
  ]);
});
