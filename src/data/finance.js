// The database rounds costs once per month. Add those reported cents so
// yearly values always reconcile with the displayed monthly breakdown.
const counters = ["orders", "units", "missing", "missing_payment", "estimated", "fallback_date", "fallback_lot", "missing_postage"];
const amounts = ["revenue", "cost", "postage", "expenses"];

export function financialTotals(months) {
  const result = {};
  for (const key of counters) result[key] = months.reduce((sum, m) => sum + Number(m[key] ?? 0), 0);
  for (const key of amounts) result[key] = months.reduce((sum, m) => sum + Math.round(Number(m[key] ?? 0) * 100), 0);
  if (result.missing) result.cost = null;
  if (result.missing_payment) result.revenue = null;
  result.gross = result.cost == null || result.revenue == null ? null : result.revenue - result.cost;
  result.net = result.gross == null ? null : result.gross - result.postage - result.expenses;
  result.margin = result.revenue && result.net != null ? result.net * 100 / result.revenue : null;
  result.grossMargin = result.revenue && result.gross != null ? result.gross * 100 / result.revenue : null;
  return result;
}

export function yearMonths(data, year) {
  return Array.from({ length: 12 }, (_, i) => {
    const month = year + "-" + String(i + 1).padStart(2, "0");
    const entry = data.find(m => m.month === month) ?? { month };
    return { ...entry, totals: financialTotals([entry]) };
  });
}

export function investmentTotals(entries, period = "") {
  const totals = { amount: 0, freight: 0, inventory: 0, undated: 0, count: 0 };
  for (const row of entries) {
    if (row.voided || (period && !row.paid_on?.startsWith(period))) continue;
    const cents = Math.round(Number(row.amount) * 100);
    totals.count++;
    totals.amount += cents;
    totals.freight += Math.round(Number(row.freight) * 100);
    if (row.category === "Inventory") totals.inventory += cents;
    if (!row.paid_on) totals.undated += cents;
  }
  return totals;
}

export const expenseCategories = [
  "Packaging", "Testing", "Website", "Marketing", "Payment fees", "Supplies", "Utilities", "Other overhead",
];

export function periodExpenses(data, period) {
  const items = new Map(data.expenseItems.map(item => [item.id, item]));
  const breakdown = new Map();
  const charges = [];
  for (const c of data.charges) {
    if (!c.due.startsWith(period)) continue;
    const item = items.get(c.id);
    const cents = Math.round(c.amount * 100);
    if (cents) breakdown.set(item.category, (breakdown.get(item.category) || 0) + cents);
    charges.push({ ...c, item, cents });
  }
  const previous = data.months.filter(m => m.month.startsWith(period) && m.previous_expenses > 0);
  if (previous.length) breakdown.set("Previous monthly totals", previous.reduce((sum,m) => sum + Math.round(m.previous_expenses * 100), 0));
  return { charges, previous, breakdown: [...breakdown].sort((a,b) => b[1] - a[1]) };
}
