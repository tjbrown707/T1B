import { generateRequestDetails } from 'web-push';
import { getEnv } from './http.js';
import { hasOrderManagerRole } from '../../../src/data/order-management.js';

export function pushConfig() {
  const value = getEnv('T1_ORDER_PUSH_VAPID_20261219');
  if (!value) return null;
  const { publicKey, privateKey } = JSON.parse(value);
  if (publicKey?.length !== 87 || privateKey?.length !== 43) throw new Error('Invalid push configuration');
  return { publicKey, privateKey, subject: 'mailto:sales@tierone.bio' };
}

// A subscription is untrusted input. Never send signed requests to arbitrary URLs.
export function validEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && !url.hash && url.pathname.length > 1
      && ['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com'].includes(url.hostname);
  } catch { return false; }
}

export function validSubscription(sub) {
  return validEndpoint(sub?.endpoint) && typeof sub.keys?.auth === 'string'
    && /^[\w-]{22}$/.test(sub.keys.auth) && typeof sub.keys.p256dh === 'string'
    && /^[\w-]{87}$/.test(sub.keys.p256dh);
}

export async function sendPush(sub, config, id, fetchImpl = fetch) {
  if (!validSubscription(sub)) return 400;
  const { endpoint, headers, body } = generateRequestDetails({ endpoint: sub.endpoint, keys: sub.keys },
    JSON.stringify({ type: id ? 'order' : 'test', id }), {
      vapidDetails: config, TTL: id ? 3600 : 60, urgency: 'high',
      ...(id && { topic: id.replaceAll('-', '') }),
    });
  const response = await fetchImpl(endpoint, {
    method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(4500),
  });
  return response.status;
}

async function deliver(supabase, job, config, send) {
  const { data, error } = await supabase.auth.admin.getUserById(job.user_id);
  if (error && error.status !== 404) throw new Error('Staff lookup unavailable');
  const user = data?.user;
  const allowed = user?.email_confirmed_at && hasOrderManagerRole(user)
    && !(Date.parse(user.banned_until) > Date.now());
  const status = allowed ? await send(job, config, job.id) : 410;
  let result;
  if (status === 404 || status === 410) {
    // Cascades pending alerts for expired devices and former staff.
    result = await supabase.from('order_push_devices').delete()
      .eq('id', job.device_id).eq('user_id', job.user_id);
  } else if (status >= 200 && status < 300) {
    result = await supabase.from('order_push_queue').delete().eq('id', job.id).eq('lease', job.lease);
  } else {
    console.warn('Order push service returned HTTP', status);
    // The lease expires automatically, including on timeout or interrupted sends.
    return;
  }
  if (result.error) throw new Error('Could not finish push delivery');
}

export async function dispatchOrderPush(supabase, orderId = null, send = sendPush) {
  try {
    const config = pushConfig();
    if (!config) return;
    const { data, error } = await supabase.rpc('claim_order_push', { p_order_id: orderId });
    if (error) throw new Error('Push queue unavailable');
    const results = await Promise.allSettled(data.map(job => deliver(supabase, job, config, send)));
    if (results.some(r => r.status === 'rejected')) console.warn('Some order alerts need a retry');
  } catch {
    // Never log provider exceptions (can contain credentials), or fail checkout.
    console.warn('Order alerts could not be processed');
  }
}
