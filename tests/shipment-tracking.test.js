import test from "node:test";
import assert from "node:assert/strict";
import { readTracking, syncShipments } from "../netlify/functions/sync-shipment-tracking.js";

const job = { transaction_id: "a".repeat(32), order_id: "order", tracking_number: "94001002003",
  purchased_at: "2025-03-04T13:00:00Z", carrier: "USPS", lease: "lease" };
const label = { object_id: job.transaction_id, status: "SUCCESS", test: false,
  tracking_number: job.tracking_number, tracking_status: "DELIVERED" };
const details = { transaction: job.transaction_id, carrier: "usps", tracking_number: job.tracking_number,
  tracking_status: { status: "DELIVERED", status_date: "2025-03-07T19:45:00Z" } };
const lookup = (transaction, tracking = details) => async (path, options) => {
  assert.equal(options.method, undefined);
  if (path === "/transactions/" + job.transaction_id) return transaction;
  assert.equal(path, "/tracks/usps/" + job.tracking_number);
  return tracking;
};

test("only successful live transactions with matching tracking and transaction IDs are accepted", async () => {
  for (const invalid of [{ test: true }, { test: undefined }, { status: "REFUNDED" },
    { object_id: "other" }, { tracking_number: "different" }]) {
    assert.equal(await readTracking(job, lookup({ ...label, ...invalid })), null);
  }
  for (const status of ["PRE_TRANSIT", "TRANSIT", "FAILURE", "RETURNED"]) {
    assert.deepEqual(await readTracking(job, lookup({ ...label, tracking_status: status })), { status, eventAt: null });
  }
});

test("show scan date for the correct label, never a previous shipment or the time of the poll", async () => {
  assert.deepEqual(await readTracking(job, lookup(label)), { status: "DELIVERED", eventAt: "2025-03-07T19:45:00.000Z" });
  for (const invalid of [{ tracking_number: "other" }, { transaction: "other" }, { carrier: "ups" },
    { tracking_status: { status: "DELIVERED", status_date: "2024-01-22T00:00:00Z" } },
    { tracking_status: { status: "TRANSIT", status_date: "2025-03-05T00:00:00Z" } }]) {
    assert.deepEqual(await readTracking(job, lookup(label, { ...details, ...invalid })), { status: "DELIVERED", eventAt: null });
  }
});

test("one provider failure cannot lose other deliveries or create false successes", async () => {
  const writes = [];
  const db = { rpc: async (name, args) => {
    if (name === "claim_shipment_tracking") return { data: [job, { ...job, transaction_id: "b".repeat(32) }] };
    assert.equal(name, "record_shipment_tracking");
    writes.push(args);
    return { data: true };
  } };
  const request = async path => {
    if (path === "/transactions/" + job.transaction_id) return label;
    throw new Error("provider unavailable");
  };
  assert.deepEqual(await syncShipments(db, request), { checked: 2, saved: 1 });
  assert.deepEqual(writes, [{ p_order_id: job.order_id, p_transaction_id: job.transaction_id,
    p_tracking_number: job.tracking_number, p_lease: job.lease, p_status: "DELIVERED", p_event_at: null }]);
});
