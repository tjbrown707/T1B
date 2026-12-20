import test from 'node:test';
import assert from 'node:assert/strict';
import { financialTotals, investmentTotals, yearMonths } from '../src/data/finance.js';
import { financeEntry } from '../netlify/functions/admin-finance.js';

test("annual margins use total collections, including losses and months with expenses only", () => {
  const months = yearMonths([
    { month:"2026-01", orders:1, revenue:100.05, cost:20.05, postage:5 },
    { month:"2026-02", orders:2, revenue:200, cost:15, expenses:10 },
    { month:"2026-04", expenses:15 },
    { month:"2025-09", revenue:1000 },
  ],"2026");
  const t = financialTotals(months);
  assert.equal(months.length,12);
  assert.equal(months[3].totals.net,-1500);
  assert.equal(months[3].totals.margin,null);
  assert.equal(t.orders,3);
  assert.equal(t.gross,26500);
  assert.equal(t.net,23500);
  assert.equal(t.margin,23500*100/30005);
});

test("missing lot prices and unrecorded collections never become profits", () => {
  const missing = financialTotals([{ revenue:45, missing:1 }]);
  assert.equal(missing.revenue,4500);
  assert.equal(missing.net,null);
  assert.equal(missing.margin,null);
  assert.equal(financialTotals([{ missing_payment:1 }]).revenue,null);
  assert.equal(financialTotals([{ revenue:0, cost:12 }]).net,-1200);
});

test("lot and expense writes are bounded, attributed and versioned", () => {
  const input = { id:"11111111-1111-4111-8111-111111111111", type:"lot", note:"  freight included ", revision:1, estimated:false, value:"3.123456", entered_by:"forged" };
  const entry = financeEntry(input,"actor");
  assert.equal(entry.row.entered_by,"actor");
  assert.equal(entry.row.revision,2);
  assert.equal(entry.row.note,"freight included");
  for (const value of ["-1","", "1e6","4.1234567",null,1]) assert.equal(financeEntry({...input,value},"actor"),null);
  const expense = { ...input, type:"expenses", id:"2026-01", value:"45.01" };
  assert.equal(financeEntry(expense,"actor").row.period,"2026-01-01");
  assert.equal(financeEntry({...expense,id:"2026-13"},"actor"),null);
  assert.equal(financeEntry({...expense,revision:-1},"actor"),null);
});

test("investment counts total paid once, keeps undated purchases and excludes voids", () => {
  const entries = [
    { amount: 129.99, freight: 10, paid_on: "2026-11-20", category: "Inventory" },
    { amount: 400, freight: 0, paid_on: null, category: "Equipment" },
    { amount: 25, freight: 0, paid_on: "2026-12-15", category: "Inventory" },
    { amount: 600, freight: 0, paid_on: "2026-11-30", voided: true },
  ];
  assert.deepEqual(investmentTotals(entries), { amount:55499, freight:1000, inventory:15499, undated:40000, count:3 });
  assert.equal(investmentTotals(entries,"2026").amount,15499);
  assert.equal(investmentTotals(entries,"2026-11").amount,12999);
  assert.equal(financialTotals([]).net,0);
});

test("investment validation allows unknown dates and disallows impossible dates and freight", () => {
  const input = { type:"investment", id:"11111111-1111-4111-8111-111111111111", revision:0, value:"75.05",
    date:"", title:"New purchase", category:"Inventory", note:"", freight:"5", voided:false };
  assert.equal(financeEntry(input,"actor").row.paid_on,null);
  assert.equal(financeEntry({...input,date:"2026-02-29"},"actor"),null);
  assert.equal(financeEntry({...input,date:"2026-02-28"},"actor").row.paid_on,"2026-02-28");
  assert.equal(financeEntry({...input,freight:"75.06"},"actor"),null);
});
