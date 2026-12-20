// Authenticated staff order queue. A normal Supabase access token is checked
// server-side and the user must have app_metadata.role admin/order_manager.

import { printFulfillment } from "./_shared/print-fulfillment.js";
import { printNodeConfig } from "./_shared/printnode.js";
import { loadLotChoices } from "./_shared/lot-assignment.js";
import { Buffer } from "node:buffer";
import {
  PAYMENT_RECEIVED_OPTIONS,
  isOrderStatus,
} from "../../src/data/order-management.js";
import { authenticateOrderManager } from "./_shared/admin-auth.js";
import { jsonResponse, readJsonBody } from "./_shared/http.js";
import { drainStaffPaymentEmailQueue, loadStaffPaymentEmails } from "./_shared/staff-payment-email-queue.js";


const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 24 * 1024;
const METHODS = "GET, PATCH, OPTIONS";
const ORDER_FIELDS = [
  "id", "user_id", "profile_synced_at", "order_number", "status", "items", "items_text", "subtotal",
  "discount_code", "discount_amount", "shipping", "total", "payment_method",
  "customer_name", "customer_email", "customer_phone", "ship_address",
  "ship_city", "ship_state", "ship_zip", "created_at", "updated_at",
  "payment_status", "fulfillment_status", "fulfillment_method",
  "payment_received_via", "payment_amount_received", "payment_confirmed_at",
  "inventory_accounting_mode", "reservation_expires_at", "backorder_pending", "estimated_ship_date",
  "dealer_sale", "lot_assignment_version", "lots_confirmed_at", "lots_locked_at",
].join(",");

export default async function handler(request) {
  if (request.method === "OPTIONS") return jsonResponse(204, null, METHODS);
  if (!["GET", "PATCH"].includes(request.method)) return fail(405, "Method not allowed");

  const auth = await authenticateOrderManager(request, fail);
  if (auth.response) return auth.response;

  if (request.method === "GET") return listOrders(auth.supabase, new URL(request.url).searchParams);
  return updateOrderWorkflow(auth.supabase, auth.user, request);
}

async function listOrders(supabase, params) {
  const orderId = (params.get("orderId") || "").trim();
  if (orderId && !UUID_PATTERN.test(orderId)) return fail(400, "Invalid order id.");
  const status = (params.get("status") || "").trim().toUpperCase();
  if (status && !isOrderStatus(status)) return fail(400, "Unknown order status filter.");

  const search = sanitiseSearch(params.get("q"));
  const limit = parseLimit(params.get("limit"));
  const rawCursor = params.get("cursor");
  const cursor = rawCursor ? decodeCursor(rawCursor) : null;
  if (rawCursor && !cursor) return fail(400, "Invalid pagination cursor.");

  let query = supabase
    .from("orders")
    .select(ORDER_FIELDS, cursor ? {} : { count: "exact" })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);

  if (orderId) query = query.eq("id", orderId).limit(1);
  if (status) query = query.eq("status", status);
  if (search) {
    const pattern = `%${search}%`;
    query = query.or([
      `order_number.ilike.${pattern}`,
      `customer_name.ilike.${pattern}`,
      `customer_email.ilike.${pattern}`,
      `customer_phone.ilike.${pattern}`,
    ].join(","));
  }
  if (cursor) {
    query = query.or(`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`);
  }

  const { data, error, count } = await query;
  if (error) {
    console.error("admin-orders: list failed:", error);
    return fail(500, "Orders could not be loaded.");
  }

  const rows = Array.isArray(data) ? data : [];
  const hasMore = !orderId && rows.length > limit;
  const orders = hasMore ? rows.slice(0, limit) : rows;
  let allocations;
  let shipments;
  let notifications;
  let paymentEmails;
  let packingSlipPrintRecords;
  let lotChoices;
  let profiles;
  try {
    [allocations, shipments, notifications, paymentEmails, packingSlipPrintRecords, lotChoices, profiles] = await Promise.all([
      loadOrderAllocations(supabase, orders.map(order => order.id)),
      loadOrderShipments(supabase, orders.map(order => order.id)),
      loadOrderNotifications(supabase, orders.map(order => order.id)),
      loadStaffPaymentEmails(supabase, orders.map(order => order.id)),
      loadPackingSlipPrintRecords(supabase, orders.map(order => order.id)),
      loadLotChoices(supabase, orders.map(order => order.id)),
      loadCurrentProfiles(supabase, orders),
    ]);
  } catch (hydrationError) {
    console.error("admin-orders: related records failed:", hydrationError);
    return fail(500, "Order inventory, shipping, print, and email details could not be loaded.");
  }
  const hydrated = orders.map(order => ({
    ...order,
    ...lotChoices.get(order.id),
    currentProfile: profiles.get(order.user_id) ?? null,
    allocations: allocations.get(order.id) || [],
    shipment: shipments.get(order.id) || null,
    trackingEmail: notifications.get(`${order.id}:${order.fulfillment_method}`) || null,
    paymentEmails: paymentEmails.get(order.id) || [],
    packingSlipPrintRecorded: packingSlipPrintRecords.has(order.id),
    orderCopyPrintRecorded: packingSlipPrintRecords.orderCopies.has(order.id),
  }));
  const nextCursor = hasMore && orders.length > 0 ? encodeCursor(orders[orders.length - 1]) : null;
  return jsonResponse(200, {
    orders: hydrated,
    nextCursor,
    total: cursor ? null : (count ?? hydrated.length),
  }, METHODS);
}

// Keep historical destinations visible beside the customer's current details.
async function loadCurrentProfiles(supabase, orders) {
  const ids = [...new Set(orders.map(order => order.user_id).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabase.from("profiles")
    .select("id,full_name,phone,address,city,state,zip,updated_at").in("id", ids);
  if (error) throw error;
  return new Map((data || []).map(profile => [profile.id, profile]));
}

async function loadOrderAllocations(supabase, orderIds) {
  const grouped = new Map();
  if (orderIds.length === 0) return grouped;
  const { data, error } = await supabase
    .from("inventory_reservations")
    .select("order_id,product_id,quantity,state,inventory_lots(id,lot_number,supplier_batch_id,is_provisional,expires_on,storage_location)")
    .in("order_id", orderIds)
    .order("created_at", { ascending: true });
  if (error) {
    console.error("admin-orders: allocation read failed:", error);
    throw new Error("Order inventory allocations could not be loaded.");
  }
  for (const allocation of data || []) {
    const list = grouped.get(allocation.order_id) || [];
    list.push({
      productId: allocation.product_id,
      quantity: allocation.quantity,
      state: allocation.state,
      lot: allocation.inventory_lots || null,
    });
    grouped.set(allocation.order_id, list);
  }
  return grouped;
}

async function loadOrderShipments(supabase, orderIds) {
  const grouped = new Map();
  if (orderIds.length === 0) return grouped;
  const { data, error } = await supabase
    .from("order_shipments")
    .select("order_id,status,carrier,service_name,postage_amount,currency,tracking_number,tracking_url,label_url,parcel,error_message,carrier_status,carrier_event_at,tracking_checked_at")
    .in("order_id", orderIds);
  if (error) {
    console.error("admin-orders: shipment read failed:", error);
    throw new Error("Shipment details could not be loaded.");
  }
  for (const shipment of data || []) grouped.set(shipment.order_id, shipment);
  return grouped;
}

async function loadOrderNotifications(supabase, orderIds) {
  const grouped = new Map();
  if (orderIds.length === 0) return grouped;
  const { data, error } = await supabase
    .from("order_notification_outbox")
    .select("order_id,fulfillment_method,template_version,status,attempt_count,next_attempt_at,sent_at,last_error,updated_at")
    .eq("notification_type", "ORDER_PROCESSED")
    .in("order_id", orderIds);
  if (error) {
    console.error("admin-orders: tracking-email read failed:", error);
    throw new Error("Order tracking-email details could not be loaded.");
  }
  for (const notification of data || []) grouped.set(`${notification.order_id}:${notification.fulfillment_method}`, notification);
  return grouped;
}

async function loadPackingSlipPrintRecords(supabase, orderIds) {
  const recorded = new Set();
  recorded.orderCopies = new Set();
  if (orderIds.length === 0) return recorded;
  const { data, error } = await supabase
    .from("order_events")
    .select("order_id,event_type,details")
    .in("event_type", ["FULFILLMENT_PACKET_PRINTED", "ORDER_PACKING_SLIP_PRINTED"])
    .in("order_id", orderIds);
  if (error) {
    console.error("admin-orders: packing-slip print audit read failed:", error);
    throw new Error("Packing-slip print details could not be loaded.");
  }
  for (const event of data || []) {
    const jobId = Number(event?.details?.printnode_job_id);
    if (Number.isInteger(jobId) && jobId > 0) {
      if (event.event_type === "ORDER_PACKING_SLIP_PRINTED") recorded.orderCopies.add(event.order_id);
      else if (event.event_type === "FULFILLMENT_PACKET_PRINTED") recorded.add(event.order_id);
    }
  }
  return recorded;
}

export async function updateOrderWorkflow(supabase, user, request) {
  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (parsed.error) return fail(parsed.error === "Request is too large." ? 413 : 400, parsed.error);

  const orderId = typeof parsed.data?.orderId === "string" ? parsed.data.orderId.trim() : "";
  const action = typeof parsed.data?.action === "string" ? parsed.data.action.trim() : "";
  const expectedPaymentStatus = typeof parsed.data?.expectedPaymentStatus === "string"
    ? parsed.data.expectedPaymentStatus.trim().toUpperCase()
    : "";
  const expectedFulfillmentStatus = typeof parsed.data?.expectedFulfillmentStatus === "string"
    ? parsed.data.expectedFulfillmentStatus.trim().toUpperCase()
    : "";
  const fulfillmentMethod = typeof parsed.data?.fulfillmentMethod === "string"
    ? parsed.data.fulfillmentMethod.trim().toUpperCase()
    : "";
  const paymentReceivedVia = typeof parsed.data?.paymentReceivedVia === "string"
    ? parsed.data.paymentReceivedVia.trim()
    : "";
  if (!UUID_PATTERN.test(orderId)) return fail(400, "Invalid order id.");
  const rpc = workflowRpc(action, {
    orderId,
    expectedPaymentStatus,
    expectedFulfillmentStatus,
    fulfillmentMethod,
    expectedFulfillmentMethod: parsed.data?.expectedFulfillmentMethod,
    paymentReceivedVia,
    paymentAmountReceived: parsed.data?.paymentAmountReceived,
    expectedPaymentAmount: parsed.data?.expectedPaymentAmount,
    assignments: parsed.data?.assignments,
    expectedLotAssignmentVersion: parsed.data?.expectedLotAssignmentVersion,
    actorUserId: user.id,
  });
  if (!rpc) return fail(400, "Choose a valid order action.");

  const { data, error } = await supabase.rpc(rpc.name, rpc.args);
  if (error) return workflowError(error, action);
  const updated = Array.isArray(data) ? data[0] : data;
  if (!updated) return fail(404, "Order not found.");

  // The payment audit queued this notice in the same transaction. Sending
  // failures never undo payment; the scheduled worker recovers the saved row.
  let paymentEmail = null;
  if (action === "confirm_payment" || action === "update_payment_amount") {
    try {
      const results = await drainStaffPaymentEmailQueue({ supabase, orderId, limit: 2 });
      paymentEmail = results.find(result => result.warning) || results.at(-1) || null;
    } catch (emailError) {
      console.error("admin-orders: payment email failed", emailError);
      paymentEmail = { state: "QUEUED", sent: false, warning: "Payment is saved. The staff payment email is queued for automatic retry." };
    }
  }

  // Payment is already durable. Printing failure is separate from payment,
  // allocation and assignment success. Retries share one fulfillment print key.
  let packingSlip = null;
  if (["confirm_payment", "assign_lots", "allocate_backorder"].includes(action) && updated.payment_status === "PAID") {
    try {
      if (updated.backorder_pending) packingSlip = { printed: false, deferred: true, reason: "backorder" };
      else if ((await loadLotChoices(supabase, [orderId])).get(orderId)?.lot_selection_required) {
        packingSlip = { printed: false, deferred: true, reason: "lots" };
      } else {
        packingSlip = (await printFulfillment({ supabase, user }, orderId, printNodeConfig(), { automatic: true })).body;
      }
    } catch (printError) {
      console.error("admin-orders: automatic packing-slip print failed", printError);
      packingSlip = { printed: false, error: "Automatic printing could not be confirmed. Check the printer queue, then use Print Packing Slip if needed." };
    }
  }

  let allocations;
  let shipments;
  let notifications;
  let paymentEmails;
  let packingSlipPrintRecords;
  let lotChoices;
  let freshOrder;
  let profiles;
  try {
    [allocations, shipments, notifications, paymentEmails, packingSlipPrintRecords, lotChoices, profiles, freshOrder] = await Promise.all([
      loadOrderAllocations(supabase, [orderId]),
      loadOrderShipments(supabase, [orderId]),
      loadOrderNotifications(supabase, [orderId]),
      loadStaffPaymentEmails(supabase, [orderId]),
      loadPackingSlipPrintRecords(supabase, [orderId]),
      loadLotChoices(supabase, [orderId]),
      loadCurrentProfiles(supabase, [updated]),
      packingSlip ? supabase.from("orders").select(ORDER_FIELDS).eq("id", orderId).maybeSingle() : Promise.resolve({ data: updated }),
    ]);
    if (freshOrder.error) throw freshOrder.error;
  } catch (hydrationError) {
    console.error("admin-orders: updated order hydration failed:", hydrationError);
    return jsonResponse(200, {
      order: { ...updated, lot_selection_required: updated.inventory_accounting_mode === "TRACKED" },
      packingSlip,
      paymentEmail,
      warning: "The order was updated, but its related details could not be reloaded. Refresh the page.",
    }, METHODS);
  }
  if (action === "confirm_payment" || action === "update_payment_amount") {
    const pending = (paymentEmails.get(orderId) || []).filter(email => email.status !== "SENT");
    if (pending.length) {
      const needsReview = pending.some(email => email.status === "NEEDS_REVIEW");
      paymentEmail = { state: needsReview ? "NEEDS_REVIEW" : "QUEUED", sent: false,
        warning: needsReview ? "Payment is saved. A staff payment email needs attention; check the email configuration and function logs."
          : "Payment is saved. A staff payment email is queued for automatic retry." };
    }
  }
  const order = {
    ...updated,
    ...(freshOrder.data?.id ? freshOrder.data : {}),
    ...lotChoices.get(orderId),
    currentProfile: profiles.get(updated.user_id) ?? null,
    allocations: allocations.get(orderId) || [],
    shipment: shipments.get(orderId) || null,
    trackingEmail: notifications.get(`${orderId}:${updated.fulfillment_method}`) || null,
    paymentEmails: paymentEmails.get(orderId) || [],
    packingSlipPrintRecorded: packingSlipPrintRecords.has(orderId),
    orderCopyPrintRecorded: packingSlipPrintRecords.orderCopies.has(orderId),
  };
  console.info(`admin-orders: staff ${user.id} performed ${action} on ${order.order_number}`);
  return jsonResponse(200, { order, packingSlip, paymentEmail }, METHODS);
}

export function workflowRpc(action, input) {
  if (action === "assign_lots") {
    if (!Number.isInteger(input.expectedLotAssignmentVersion) || input.expectedLotAssignmentVersion < 0
        || !Array.isArray(input.assignments) || input.assignments.length < 1 || input.assignments.length > 200
        || input.assignments.some(row => !UUID_PATTERN.test(row?.lotId) || !Number.isInteger(row?.quantity) || row.quantity < 1 || row.quantity > 100000)
        || new Set(input.assignments.map(row => row.lotId.toLowerCase())).size !== input.assignments.length) return null;
    return { name: "assign_order_lots", args: {
      p_order_id: input.orderId, p_expected_version: input.expectedLotAssignmentVersion,
      p_assignments: input.assignments, p_actor_user_id: input.actorUserId,
    } };
  }
  if (action === "update_fulfillment_method") {
    if (!["SHIP", "LOCAL_HANDOFF"].includes(input.fulfillmentMethod)
        || !["SHIP", "LOCAL_HANDOFF"].includes(input.expectedFulfillmentMethod)
        || !["AWAITING_PAYMENT", "PAID"].includes(input.expectedPaymentStatus)
        || !["ON_HOLD", "READY_TO_PICK", "PICKED", "PACKED"].includes(input.expectedFulfillmentStatus)) return null;
    return { name: "update_order_fulfillment_method", args: {
      p_order_id: input.orderId,
      p_expected_fulfillment_method: input.expectedFulfillmentMethod,
      p_fulfillment_method: input.fulfillmentMethod,
      p_expected_payment_status: input.expectedPaymentStatus,
      p_expected_fulfillment_status: input.expectedFulfillmentStatus,
      p_actor_user_id: input.actorUserId,
    } };
  }
  const fulfillmentMethod = input.fulfillmentMethod || "SHIP";
  const paymentReceivedVia = input.paymentReceivedVia || "Other";
  const paymentAmountReceived = parsePaymentAmount(input.paymentAmountReceived);
  if (action === "allocate_backorder" && input.expectedPaymentStatus === "PAID") {
    return { name: "allocate_backorder", args: { p_order_id: input.orderId, p_actor_user_id: input.actorUserId } };
  }
  if (action === "confirm_payment"
      && input.expectedPaymentStatus === "AWAITING_PAYMENT"
      && ["SHIP", "LOCAL_HANDOFF"].includes(fulfillmentMethod)
      && PAYMENT_RECEIVED_OPTIONS.includes(paymentReceivedVia)
      && paymentAmountReceived !== null) {
    return {
      name: "confirm_order_payment",
      args: {
        p_order_id: input.orderId,
        p_expected_payment_status: input.expectedPaymentStatus,
        p_fulfillment_method: fulfillmentMethod,
        p_payment_received_via: paymentReceivedVia,
        p_payment_amount_received: paymentAmountReceived,
        p_actor_user_id: input.actorUserId,
      },
    };
  }
  const expectedPaymentAmount = parsePaymentAmount(input.expectedPaymentAmount);
  if (action === "update_payment_amount"
      && input.expectedPaymentStatus === "PAID"
      && paymentAmountReceived !== null
      && expectedPaymentAmount !== null) {
    return {
      name: "update_order_payment_amount",
      args: {
        p_order_id: input.orderId,
        p_expected_payment_amount: expectedPaymentAmount,
        p_payment_amount_received: paymentAmountReceived,
        p_actor_user_id: input.actorUserId,
      },
    };
  }
  if (action === "cancel_unpaid" && input.expectedPaymentStatus === "AWAITING_PAYMENT") {
    return {
      name: "cancel_unpaid_order",
      args: {
        p_order_id: input.orderId,
        p_expected_payment_status: input.expectedPaymentStatus,
        p_actor_user_id: input.actorUserId,
      },
    };
  }
  if (action === "reopen_cancelled" && input.expectedPaymentStatus === "CANCELLED") {
    return {
      name: "reopen_cancelled_order",
      args: {
        p_order_id: input.orderId,
        p_expected_payment_status: input.expectedPaymentStatus,
        p_actor_user_id: input.actorUserId,
      },
    };
  }
  const targets = { mark_picked: "PICKED", mark_packed: "PACKED", mark_handed_off: "DELIVERED" };
  if (targets[action] && /^[A-Z_]{3,30}$/.test(input.expectedFulfillmentStatus)) {
    return {
      name: "advance_order_fulfillment",
      args: {
        p_order_id: input.orderId,
        p_expected_fulfillment_status: input.expectedFulfillmentStatus,
        p_target_fulfillment_status: targets[action],
        p_actor_user_id: input.actorUserId,
      },
    };
  }
  return null;
}

export function workflowError(error, action) {
  const message = String(error?.message || "");
  if (message.includes("manual_lot_assignment_required")) return fail(409, "Assign shipment lots in the order details before picking or printing.");
  if (message.includes("lot_assignment_locked")) return fail(409, "Lots are locked after picking or opening a fulfillment document. Refresh this order to see its current state.");
  if (message.includes("lot_assignment_insufficient_stock")) return fail(409, "A selected lot no longer has enough stock. Refresh the order and choose available lots.");
  if (message.includes("lot_assignment_quantity_mismatch")) return fail(400, "Assign the exact ordered quantity of each product.");
  if (message.includes("invalid_assignment_lot")) return fail(400, "Choose real, unexpired lots for the ordered products.");
  if (message.includes("invalid_lot_assignment")) return fail(400, "Enter valid lot quantities without duplicate lots.");
  if (message.includes("insufficient_inventory:")) {
    if (action === "allocate_backorder") return fail(409, "This backorder is still waiting for stock. Receive enough inventory for the complete order, then try again.");
    if (action === "reopen_cancelled") {
      return fail(409, "One or more originally allocated lots do not have enough available inventory to reopen this order.");
    }
    return fail(409, "There is not enough available inventory to confirm this payment.");
  }
  if (message.includes("actor_required")) {
    return fail(403, "A signed-in staff account is required to update this order.");
  }
  if (message.includes("status_conflict")
      || message.includes("order_payment_status_conflict")
      || message.includes("order_not_cancelled")) {
    return fail(409, "Someone else updated this order. Refresh it before trying again.");
  }
  if (message.includes("order_reopen_state_mismatch")) {
    return fail(409, "This order is not in a fully cancelled state. Refresh it before trying again.");
  }
  if (message.includes("order_not_found")) {
    return fail(404, "Order not found.");
  }
  if (message.includes("payment_amount_conflict")) {
    return fail(409, "The recorded payment amount changed. Refresh the order before correcting it.");
  }
  if (message.includes("paid_order_requires_refund")) {
    return fail(409, "A paid order cannot be cancelled as unpaid. Use the refund workflow instead.");
  }
  if (message.includes("local_handoff_requires_printnode_packing_slip")) {
    return fail(409, "Print the packing slip through PrintNode before marking this order handed off.");
  }
  if (message.includes("fulfillment_method_shipment_locked")) return fail(409, "A shipping label is purchased or being purchased. Resolve the shipment before changing delivery method.");
  if (message.includes("fulfillment_method_email_sending")) return fail(409, "A customer email is being sent. Refresh and try again shortly.");
  if (message.includes("fulfillment_method_order_locked")) return fail(409, "Delivery method cannot change on a completed or cancelled order.");
  if (message.includes("invalid_fulfillment_method")
      || message.includes("invalid_payment_received_via")
      || message.includes("invalid_payment_amount")
      || message.includes("invalid_fulfillment_transition")) {
    return fail(400, "Choose a valid payment amount, payment method, and fulfillment option.");
  }
  if (message.includes("inventory_counter_mismatch")
      || message.includes("inventory_reservation_mismatch")
      || message.includes("reservation_state_conflict")
      || message.includes("precounted_order_has_reservations")) {
    console.error(`admin-orders: inventory integrity error during ${action}:`, error);
    return fail(409, "Inventory needs review before this order can move forward.");
  }
  console.error(`admin-orders: ${action} failed:`, error);
  return fail(500, "The order could not be updated.");
}

export function parsePaymentAmount(value) {
  const raw = typeof value === "string" ? value.trim() : value;
  if (raw === "" || raw === null || raw === undefined) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount < 0 || amount >= 100000000) return null;
  const cents = Math.round(amount * 100);
  if (Math.abs((amount * 100) - cents) > 0.000001) return null;
  return cents / 100;
}

export function sanitiseSearch(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[^a-z0-9@._+\-\s]/gi, "").trim().slice(0, 80);
}

export function parseLimit(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return 50;
  return Math.min(100, Math.max(10, parsed));
}

export function encodeCursor(order) {
  return Buffer.from(JSON.stringify({
    createdAt: new Date(order.created_at).toISOString(),
    id: order.id,
  })).toString("base64url");
}

export function decodeCursor(value) {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!UUID_PATTERN.test(parsed?.id)) return null;
    const timestamp = new Date(parsed?.createdAt);
    if (Number.isNaN(timestamp.getTime())) return null;
    return { id: parsed.id, createdAt: timestamp.toISOString() };
  } catch {
    return null;
  }
}

export const config = {
  path: "/.netlify/functions/admin-orders",
  rateLimit: {
    windowLimit: 180,
    windowSize: 60,
    aggregateBy: ["ip", "domain"],
  },
};

function fail(status, error) {
  return jsonResponse(status, { error }, METHODS);
}
