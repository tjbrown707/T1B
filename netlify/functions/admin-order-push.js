import { authenticateOrderManager } from './_shared/admin-auth.js';
import { jsonResponse, readJsonBody, rejectCrossOrigin } from './_shared/http.js';
import { pushConfig, sendPush, validEndpoint, validSubscription } from './_shared/order-push.js';

const methods = 'POST, GET, HEAD, OPTIONS';
const fail = (status, error) => jsonResponse(status, { error }, methods);
const success = payload => jsonResponse(200, payload, methods);

export function createPushHandler(authenticate = authenticateOrderManager, send = sendPush) {
  return async request => {
    const blocked = rejectCrossOrigin(request, methods);
    if (blocked) return blocked;
    if (request.method === 'OPTIONS') return jsonResponse(204, null, methods);
    try {
      // Netlify can forward HEAD requests as GET. Neither exposes keys or device information.
      if (request.method === 'HEAD' || request.method === 'GET') {
        return jsonResponse(pushConfig() ? 204 : 503, null, methods);
      }
      if (request.method !== 'POST') return fail(405, 'Method not allowed.');
      const { response, user, supabase } = await authenticate(request, fail);
      if (response) return response;
      const parsed = await readJsonBody(request, 4096);
      if (parsed.error) return fail(400, parsed.error);
      const { action, endpoint, subscription } = parsed.data ?? {};
      const devices = () => supabase.from('order_push_devices');
      const owned = query => query.eq('user_id', user.id).eq('endpoint', endpoint);
      if (action === 'disable' && validEndpoint(endpoint)) {
        const { error } = await owned(devices().delete());
        if (error) throw error;
        return success({ enabled: false });
      }
      const config = pushConfig();
      if (!config) return fail(503, 'Order alerts are not configured.');
      if (action === 'enable' && validSubscription(subscription)) {
        const { auth, p256dh } = subscription.keys;
        const { error } = await devices().upsert({
          user_id: user.id, endpoint: subscription.endpoint, keys: { auth, p256dh },
        }, { onConflict: 'endpoint' });
        if (error) throw error;
        return success({ enabled: true });
      }
      if (action === 'status' && !endpoint) return success({ enabled: false, publicKey: config.publicKey });
      if (!validEndpoint(endpoint) || !['test', 'status'].includes(action)) return fail(400, 'Invalid notification request.');
      const { data, error } = await owned(devices().select('id,endpoint,keys')).maybeSingle();
      if (error) throw error;
      if (action === 'status') return success({ enabled: Boolean(data), publicKey: config.publicKey });
      if (!data) return fail(409, 'Enable alerts on this device first.');
      const status = await send(data, config, null);
      if (status === 404 || status === 410) {
        await owned(devices().delete()).eq('id', data.id);
        return fail(410, 'This subscription expired. Enable alerts again.');
      }
      if (status < 200 || status >= 300) return fail(502, 'Test alert could not be sent. Try again.');
      return success({ accepted: true });
    } catch {
      return fail(503, 'Order alerts are temporarily unavailable. Try again.');
    }
  };
}

export default createPushHandler();
export const config = {
  path: '/.netlify/functions/admin-order-push',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
