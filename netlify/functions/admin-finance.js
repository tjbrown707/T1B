import { authenticateOrderManager } from "./_shared/admin-auth.js";
import { jsonResponse, readJsonBody } from "./_shared/http.js";

const METHODS = "GET, POST, OPTIONS";
const fail = (status, error) => jsonResponse(status, { error }, METHODS);

export function financeEntry(input, userId) {
  if (!input || typeof input.note !== "string" || input.note.length > 300
      || !Number.isSafeInteger(input.revision) || input.revision < 0 || input.revision >= 2147483647
      || typeof input.value !== "string") return null;
  const common = { note: input.note.trim(), entered_by: userId, revision: input.revision + 1 };
  if (input.type === "lot" && typeof input.id === "string"
      && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(input.id)
      && typeof input.estimated === "boolean" && /^\d{1,6}(?:\.\d{1,6})?$/.test(input.value)) {
    return { table: "finance_lot_costs", row: { ...common, lot_id: input.id, cost: input.value, estimated: input.estimated } };
  }
  if (input.type === "expenses" && typeof input.id === "string"
      && /^20\d{2}-(0[1-9]|1[0-2])$/.test(input.id) && /^\d{1,9}(?:\.\d{1,2})?$/.test(input.value)) {
    return { table: "finance_expenses", row: { ...common, period: input.id + "-01", amount: input.value } };
  }
  return null;
}

export default async function handler(request) {
  if (request.method === "OPTIONS") return jsonResponse(204, null, METHODS);
  if (!["GET", "POST"].includes(request.method)) return fail(405, "Method not allowed.");
  const auth = await authenticateOrderManager(request, fail);
  if (auth.response) return auth.response;
  if (auth.user.app_metadata?.role !== "admin") return fail(403, "Administrator access required.");
  if (request.method === "POST") {
    const parsed = await readJsonBody(request, 4096);
    const entry = financeEntry(parsed.data, auth.user.id);
    if (!entry) return fail(400, "Enter a valid amount, lot or month.");
    const { error } = await auth.supabase.from(entry.table).insert(entry.row);
    if (error?.code === "23505") return fail(409, "This entry changed. Refresh and review it before saving again.");
    if (error) return fail(500, "Could not save this entry. Refresh to check the current value.");
  }
  const { data, error } = await auth.supabase.rpc("finance_snapshot");
  if (error || !data) return fail(500, request.method === "POST"
    ? "Saved, but the financial report could not reload. Refresh before making more changes."
    : "Financial report unavailable. Please refresh.");
  return jsonResponse(200, data, METHODS);
}
