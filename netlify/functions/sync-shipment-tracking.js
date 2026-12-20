import { createClient } from "@supabase/supabase-js";
import { getEnv } from "./_shared/http.js";
import { shippoRequest } from "./_shared/shippo.js";

const states = new Set(["PRE_TRANSIT", "TRANSIT", "DELIVERED", "RETURNED", "FAILURE", "UNKNOWN"]);
const supportedCarriers = new Set(["usps", "ups", "fedex", "dhl_express"]);

export async function readTracking(job, request = shippoRequest, signal) {
  const { transaction_id: transactionId, tracking_number: number } = job;
  if (!/^[a-z0-9]{20,64}$/i.test(transactionId) || !number) return null;
  // The transaction is specific to the purchased label, even for recycled
  // tracking numbers. SUCCESS alone only confirms a purchase.
  const label = await request("/transactions/" + transactionId, { signal });
  if (label?.test !== false || label.status !== "SUCCESS" || label.object_id !== transactionId
      || label.tracking_number !== number) return null;
  const status = label.tracking_status;
  const snapshot = states.has(status) ? { status, eventAt: null } : null;

  // Fetch an actual carrier scan time for deliveries. Older labels and some
  // carriers only have a transaction status. Never substitute the poll time.
  const carrier = job.carrier?.trim().toLowerCase();
  if (!supportedCarriers.has(carrier) || !/^[a-z0-9-]{5,160}$/i.test(number)
      || (snapshot && !["DELIVERED", "UNKNOWN"].includes(status))) return snapshot;
  try {
    const details = await request("/tracks/" + carrier + "/" + number, { signal });
    const scan = details?.tracking_status;
    const timestamp = Date.parse(scan?.status_date);
    if (details?.tracking_number === number && details?.carrier?.toLowerCase() === carrier
        && (!details.transaction || details.transaction === transactionId)
        && states.has(scan?.status) && (status !== "DELIVERED" || scan.status === "DELIVERED")
        && timestamp >= Date.parse(job.purchased_at) && timestamp <= Date.now() + 600000) {
      return { status: scan.status, eventAt: new Date(timestamp).toISOString() };
    }
  } catch {
    // A carrier history lookup can expire before the Shippo transaction.
  }
  return snapshot;
}

export async function syncShipments(db, request = shippoRequest) {
  const { data, error } = await db.rpc("claim_shipment_tracking");
  if (error || !Array.isArray(data)) throw new Error("Shipment queue unavailable");
  let saved = 0;
  const queue = [...data];
  // At most four rounds of five requests per scheduled run. Share the timeout
  // across each label's transaction and optional scan lookup.
  async function worker() {
    while (queue.length) {
      const job = queue.shift();
      try {
        const observation = await readTracking(job, request, AbortSignal.timeout(4500));
        if (!observation) continue;
        const result = await db.rpc("record_shipment_tracking", {
          p_order_id: job.order_id, p_transaction_id: job.transaction_id,
          p_tracking_number: job.tracking_number, p_lease: job.lease,
          p_status: observation.status, p_event_at: observation.eventAt,
        });
        if (!result.error && result.data === true) saved++;
      } catch {
        // Keep errors and tracking numbers out of logs. The lease permits retry.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, data.length) }, worker));
  return { checked: data.length, saved };
}

export default async function handler() {
  const url = getEnv("SUPABASE_URL");
  const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key || !getEnv("SHIPPO_API_TOKEN")) throw new Error("Shipment tracking is not configured");
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const { checked, saved } = await syncShipments(db);
  if (checked) console.info("Shipment tracking", { checked, saved });
  return new Response(null, { status: 204 });
}

export const config = { schedule: "*/5 * * * *" };
