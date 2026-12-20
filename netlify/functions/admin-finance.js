import { expenseCategories } from "../../src/data/finance.js";
import { authenticateOrderManager } from "./_shared/admin-auth.js";
import { jsonResponse, readJsonBody } from "./_shared/http.js";

const METHODS = "GET, POST, OPTIONS";
const fail = (status, error) => jsonResponse(status, { error }, METHODS);

const validId = id => typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
const dollars = value => typeof value === "string" && /^\d{1,9}(?:\.\d{1,2})?$/.test(value);

function validDate(date) {
  if (date === "") return true;
  if (typeof date !== "string" || !/^20\d\d-\d\d-\d\d$/.test(date)) return false;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === date;
}

export function financeEntry(input, userId) {
  if (!input || typeof input.note !== "string" || input.note.length > 300
      || !Number.isSafeInteger(input.revision) || input.revision < 0 || input.revision >= 2147483647
      || typeof input.value !== "string") return null;
  const common = { note: input.note.trim(), entered_by: userId, revision: input.revision + 1 };
  if (input.type === "expense" && validId(input.id) && input.date && validDate(input.date)
      && typeof input.monthly === "boolean" && typeof input.voided === "boolean"
      && validDate(input.end) && (!input.end || (input.monthly && input.end >= input.date))
      && typeof input.title === "string" && input.title.trim() && input.title.length <= 90
      && expenseCategories.includes(input.category) && dollars(input.value) && Number(input.value) > 0) {
    return { table: "finance_expense_items", row: { ...common, id: input.id, title: input.title.trim(),
      category: input.category, starts_on: input.date, monthly: input.monthly, ends_on: input.end || null,
      amount: input.value, voided: input.voided } };
  }
  if (input.type === "charge" && validId(input.id) && input.date && validDate(input.date)
      && Number.isSafeInteger(input.itemRevision) && input.itemRevision > 0 && input.itemRevision <= 2147483647
      && (input.value === "" || dollars(input.value))) {
    return { table: "finance_expense_overrides", row: { expense_id: input.id, item_revision: input.itemRevision,
      period: input.date.slice(0,7) + "-01", amount: input.value === "" ? null : input.value,
      revision: common.revision, entered_by: userId } };
  }
  if (input.type === "investment" && validId(input.id) && validDate(input.date)
      && typeof input.title === "string" && input.title.trim() && input.title.length <= 90
      && ["Inventory","Equipment","Other"].includes(input.category) && typeof input.voided === "boolean"
      && dollars(input.value) && Number(input.value) > 0 && dollars(input.freight) && Number(input.freight) <= Number(input.value)) {
    return { table: "finance_investments", row: { ...common, id: input.id, title: input.title.trim(),
      category: input.category, paid_on: input.date || null, amount: input.value, freight: input.freight, voided: input.voided } };
  }
  if (input.type === "lot" && validId(input.id)
      && typeof input.estimated === "boolean" && /^\d{1,6}(?:\.\d{1,6})?$/.test(input.value)) {
    return { table: "finance_lot_costs", row: { ...common, lot_id: input.id, cost: input.value, estimated: input.estimated } };
  }
  if (input.type === "previous_expenses" && input.revision > 0 && typeof input.id === "string"
      && /^20\d{2}-(0[1-9]|1[0-2])$/.test(input.id) && dollars(input.value)) {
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
    // An older installed app could submit the combined monthly total as a second expense.
    if (parsed.data?.type === "expenses") return fail(409, "Reopen the app to use the new Expenses tab.");
    const entry = financeEntry(parsed.data, auth.user.id);
    if (!entry) return fail(400, parsed.data?.type === "investment"
      ? "Check the amounts and date. Shipping must be included in the total."
      : "Check the name, dates and amount. Use dollars and cents.");
    const { error } = await auth.supabase.from(entry.table).insert(entry.row);
    if (error?.code === "23505") return fail(409, "This entry changed. Refresh and review it before saving again.");
    if (error) return fail(500, "Could not save this entry. Refresh to check the current value.");
  }
  const [{ data, error }, ledger] = await Promise.all([
    auth.supabase.rpc("finance_expense_report"), auth.supabase.rpc("finance_investment_ledger"),
  ]);
  if (error || !data || ledger.error || !Array.isArray(ledger.data)) return fail(500, request.method === "POST"
    ? "Saved, but the financial report could not reload. Refresh before making more changes."
    : "Financial report unavailable. Please refresh.");
  return jsonResponse(200, { ...data, investments: ledger.data }, METHODS);
}
