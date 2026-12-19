import { createClient } from '@supabase/supabase-js';
import { getEnv } from './_shared/http.js';
import { dispatchOrderPush } from './_shared/order-push.js';

export default async function handler() {
  const url = getEnv('SUPABASE_URL');
  const key = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (url && key) {
    await dispatchOrderPush(createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    }));
  }
  return new Response(null, { status: 204 });
}

export const config = { schedule: '*/5 * * * *' };
