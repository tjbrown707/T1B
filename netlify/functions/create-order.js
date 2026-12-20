// Server-authoritative order creation. The browser supplies only customer
// details, product ids, quantities and requested discount codes. Prices are
// recomputed from the catalog, then the order insert and personal-code
// redemption happen in one Postgres transaction.

import { createClient as defaultCreateClient } from "@supabase/supabase-js";
import { PRODUCTS } from "../../src/data/catalog.js";
import { MAX_CART_QUANTITY } from "../../src/data/cart.js";
import { isSaleActive } from "../../src/data/pricing.js";
import { orderTotals, orderLineItems, isShippingDiscountCode } from "../../src/data/order-totals.js";
import { checkoutPaymentMethodLabel } from "../../src/data/order-management.js";
import {
  getEnv,
  jsonResponse,
  readBearerToken,
  readJsonBody,
  rejectCrossOrigin,
} from "./_shared/http.js";
import { sendStaffOrderCreatedEmail } from "./_shared/order-created-email.js";
import { dispatchOrderPush } from "./_shared/order-push.js";
import { deliverOrderReceipt } from "./_shared/order-receipt.js";
import { clientIp, readTurnstileToken, verifyTurnstileToken } from "./_shared/turnstile.js";

import { priceDealerOrder } from "./_shared/dealer-order.js";

const MAX_BODY_BYTES = 32 * 1024;
const ORDER_NUMBER_PATTERN = /^T1B-\d{6}-\d{6}$/;
const CODE_PATTERN = /^[A-Z0-9_@-]{1,64}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CUSTOMER_LIMITS = {
  name: 120,
  email: 254,
  phone: 40,
  address: 200,
  city: 100,
  state: 100,
  zip: 20,
};

export function createOrderHandler({
  createClient = defaultCreateClient,
  fetchImpl = globalThis.fetch,
} = {}) {
  return async function handler(request, context) {
  const blocked = rejectCrossOrigin(request, "POST, OPTIONS");
  if (blocked) return blocked;
  if (request.method === "OPTIONS") return jsonResponse(204, null, "POST, OPTIONS");
  if (request.method !== "POST") return fail(405, "Method not allowed");

  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (parsed.error) return fail(parsed.error === "Request is too large." ? 413 : 400, parsed.error);

  const validated = validateOrderRequest(parsed.data);
  if (validated.error) return fail(400, validated.error);
  const input = validated.data;

  const token = readBearerToken(request);
  if (!token) return fail(401, "Please sign in to place an order.");

  const turnstile = await verifyTurnstileToken(input.turnstileToken, {
    fetchImpl,
    remoteIp: clientIp(request),
  });
  if (!turnstile.ok) {
    return fail(403, turnstile.error || "Bot verification failed. Please try again.");
  }

  const supabaseUrl = getEnv("SUPABASE_URL");
  const serviceRoleKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("create-order: Supabase env vars missing");
    return fail(500, "Order system unavailable. Please contact sales@tierone.bio.");
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let userId;
  let verifiedUser;
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user?.id || data.user.is_anonymous) return fail(401, "Your session has expired. Please sign in again.");
    userId = data.user.id;
    verifiedUser = data.user;
  } catch {
    return fail(503, "We could not verify your sign-in. Please try again.");
  }

  let discount = null;
  let personalDiscountCode = null;
  let freeShipping = false;
  const resolveDiscounts = async () => {
    for (const code of input.discountCodes) {
      const resolved = await resolveDiscount(supabase, code, userId, input.orderNumber);
      if (!resolved) throw Object.assign(new Error(`Discount code ${code} is not valid.`), { status: 400 });
      if (resolved.type === "shipping") {
        freeShipping = true;
      } else {
        if (discount) throw Object.assign(new Error("Only one discount code can be applied to an order."), { status: 400 });
        discount = resolved;
        if (resolved.source === "personal") personalDiscountCode = code;
      }
    }
    return { discount, freeShipping, personalDiscountCode };
  };

  let dealerSale = null;
  if (input.dealerOrder) {
    try { dealerSale = await priceDealerOrder(supabase, input, verifiedUser, resolveDiscounts); }
    catch (error) { return fail(error.status || 409, error.message); }
    personalDiscountCode = dealerSale.personalDiscountCode || null;
    // The dealer is the buyer/payer. Receipts and shipment messages go only
    // to their verified account, never to a downstream customer with margins.
    input.customer.email = verifiedUser.email;
  } else {
    try { await resolveDiscounts(); }
    catch (error) { return fail(error.status || 400, error.message); }
  }
  const totals = dealerSale ? {
    subtotal: dealerSale.dealerSubtotal, discountAmount: dealerSale.dealerDiscountAmount || 0,
    shipping: dealerSale.shipping, total: dealerSale.dealerTotal,
  } : orderTotals(input.items, { discount, freeShipping });
  const lineItems = dealerSale ? dealerSale.dealerItems : orderLineItems(input.items);
  const itemsText = lineItems
    .map(line => `${line.name} ${line.dose} x${line.qty}${dealerSale?.discount ? ' (before code)' : ` @ $${line.unitPrice.toFixed(2)}`}${line.bulk ? " (bulk)" : ""} = $${line.lineTotal.toFixed(2)}`)
    .join("\n") + (dealerSale ? `\n\nDealer: ${dealerSale.dealerName}\nCustomer reference: ${dealerSale.customerReference}\nCollect from customer: $${dealerSale.customerTotal.toFixed(2)}\nPay Tier One: $${dealerSale.dealerTotal.toFixed(2)}\nDealer keeps: $${dealerSale.retained.toFixed(2)} before expenses\nDelivery: ${dealerSale.delivery === 'LOCAL_HANDOFF' ? 'Dealer pickup and hand-delivery' : dealerSale.delivery === 'SHIP_TO_DEALER' ? 'Ship to dealer' : 'Ship to customer'}` : '');

  const row = {
    allow_backorder: true,
    user_id: userId,
    order_number: input.orderNumber,
    status: "AWAITING PAYMENT",
    items: lineItems,
    items_text: itemsText,
    subtotal: totals.subtotal,
    discount_code: input.discountCodes.join(", ") || null,
    discount_amount: totals.discountAmount,
    shipping: totals.shipping,
    total: totals.total,
    payment_method: input.paymentMethod,
    customer_name: input.customer.name,
    customer_email: input.customer.email,
    customer_phone: input.customer.phone,
    ship_address: input.customer.address,
    ship_city: input.customer.city,
    ship_state: input.customer.state,
    ship_zip: input.customer.zip,
    ...(dealerSale ? { dealer_sale: dealerSale } : {}),
  };

  const { data, error } = await supabase.rpc("create_order_transaction", {
    order_payload: row,
    personal_discount_code: personalDiscountCode,
  });
  if (error) {
    if (/dealer_(?:rate_changed|not_active)/.test(String(error.message))) {
      return fail(409, "Your dealer settings changed. Refresh the quote and try again.");
    }
    if (String(error.message).includes("discount_code_not_redeemable")) {
      return fail(409, "That personal discount code was just used or has expired. Please review your order.");
    }
    if (String(error.message).includes("insufficient_inventory:")) {
      const productId = String(error.message).split("insufficient_inventory:")[1]?.split(/\s|\n/)[0] || "";
      const product = PRODUCTS.find(entry => entry.id === productId);
      return fail(409, `${product ? `${product.name} ${product.dose}` : "One item"} no longer has enough available inventory for this order.`);
    }
    console.error("create-order: transaction failed:", error);
    return fail(500, "We could not save your order. Please try again.");
  }

  const saved = Array.isArray(data) ? data[0] : data;
  if (!saved) {
    console.error("create-order: transaction returned no order");
    return fail(500, "We could not confirm your order. Please try again.");
  }

  // The order number is generated in the browser and can be replayed. Only
  // return an existing order when every immutable field exactly matches this
  // request; otherwise a collision could disclose another customer's order.
  if (!ordersMatch(saved, row)) {
    console.error(`create-order: order number collision for ${input.orderNumber}`);
    return fail(409, "That order reference is already in use. Please start a new order.");
  }
  if (saved.dealer_sale && ['CANCELLED', 'REFUNDED'].includes(saved.payment_status)) {
    return fail(409, 'This dealer order was cancelled or refunded. Review your order history and start a new order before paying.');
  }

  // The database queues alerts on INSERT only. The scheduled worker also
  // recovers committed orders if this request ends before dispatch.
  if (context?.waitUntil) context.waitUntil(dispatchOrderPush(supabase, saved.id));

  // The customer receipt is copied from this saved, server-priced row into a
  // protected outbox before Resend is called. The current staff alert remains
  // server-side and keeps its own stable Resend idempotency key.
  const [receipt, staffNotificationSent] = await Promise.all([
    deliverOrderReceipt({
      supabase,
      orderId: saved.id,
      fetchImpl,
    }),
    sendStaffOrderCreatedEmail(saved, { fetchImpl }),
  ]);

  return jsonResponse(200, {
    ok: true,
    orderNumber: saved.order_number,
    status: saved.status,
    backorderPending: saved.backorder_pending === true,
    estimatedShipDate: saved.estimated_ship_date || null,
    discountCode: saved.discount_code || "",
    totals: {
      subtotal: Number(saved.subtotal),
      discountAmount: Number(saved.discount_amount),
      shipping: Number(saved.shipping),
      total: Number(saved.total),
    },
    itemsText: saved.items_text || "",
    items: Array.isArray(saved.items) ? saved.items : [],
    ...(saved.dealer_sale ? { dealerSale: saved.dealer_sale, paymentStatus: saved.payment_status || 'AWAITING_PAYMENT' } : {}),
    receiptSent: receipt.ok === true,
    staffNotificationSent,
  }, "POST, OPTIONS");
  };
}

const handler = createOrderHandler();
export default handler;

export function validateOrderRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Invalid request." };

  const orderNumber = typeof body.orderNumber === "string" ? body.orderNumber.trim() : "";
  if (!ORDER_NUMBER_PATTERN.test(orderNumber)) return { error: "Invalid order reference." };
  if (body.researchAcknowledged !== true) return { error: "The research-use acknowledgement is required." };
  if (body.dealerOrder !== undefined && typeof body.dealerOrder !== "boolean") return { error: "Invalid dealer order." };
  const dealerOrder = body.dealerOrder === true;
  if (dealerOrder && (!['LOCAL_HANDOFF', 'SHIP_TO_DEALER', 'SHIP_TO_CUSTOMER'].includes(body.dealerDelivery)
      || typeof body.customerReference !== 'string' || !body.customerReference.trim() || body.customerReference.trim().length > 120
      || typeof body.quotedDealerTotal !== 'number' || !Number.isFinite(body.quotedDealerTotal) || body.quotedDealerTotal < 0
      || typeof body.quotedCustomerTotal !== 'number' || !Number.isFinite(body.quotedCustomerTotal) || body.quotedCustomerTotal < 0)) return { error: "Dealer delivery, customer reference, and current quote are required." };

  const sourceCustomer = body.customer && typeof body.customer === "object" && !Array.isArray(body.customer)
    ? body.customer
    : {};
  const customer = {};
  for (const [field, maxLength] of Object.entries(CUSTOMER_LIMITS)) {
    const value = typeof sourceCustomer[field] === "string" ? sourceCustomer[field].trim() : "";
    if (!value) return { error: "Shipping details are incomplete." };
    if (value.length > maxLength) return { error: "One or more shipping details are too long." };
    customer[field] = value;
  }
  if (!EMAIL_PATTERN.test(customer.email)) return { error: "Enter a valid email address." };

  if (!Array.isArray(body.items) || body.items.length === 0) return { error: "Your cart is empty." };
  if (body.items.length > PRODUCTS.length) return { error: "Your cart contains too many items." };
  const items = [];
  const seenIds = new Set();
  for (const raw of body.items) {
    const product = PRODUCTS.find(productEntry => productEntry.id === raw?.id);
    if (!product) return { error: "Your cart contains an item we no longer stock." };
    const qty = Number(raw?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_CART_QUANTITY) {
      return { error: `Quantity for ${product.name} is not valid.` };
    }
    if (seenIds.has(product.id)) return { error: "Your cart lists the same item twice." };
    seenIds.add(product.id);
    items.push({ id: product.id, qty });
  }

  const paymentMethod = checkoutPaymentMethodLabel(body.paymentMethod);
  if (!paymentMethod) return { error: "Choose Cash App, Venmo, or Zelle as the payment method." };
  const turnstileToken = readTurnstileToken(body.turnstileToken);
  if (!turnstileToken) return { error: "Bot verification failed. Please try again." };

  const rawCodes = body.discountCodes ?? [];
  if (!Array.isArray(rawCodes) || rawCodes.length > 2) return { error: "Too many discount codes were supplied." };
  const discountCodes = [];
  for (const rawCode of rawCodes) {
    if (typeof rawCode !== "string") return { error: "Invalid discount code." };
    const code = rawCode.trim().toUpperCase();
    if (!CODE_PATTERN.test(code)) return { error: "Invalid discount code." };
    if (!discountCodes.includes(code)) discountCodes.push(code);
  }

  return { data: { orderNumber, customer, items, paymentMethod, discountCodes, turnstileToken,
    ...(dealerOrder ? { dealerOrder, dealerDelivery: body.dealerDelivery, customerReference: body.customerReference.trim(), quotedDealerTotal: body.quotedDealerTotal, quotedCustomerTotal: body.quotedCustomerTotal } : {}),
  } };
}

export function ordersMatch(saved, expected) {
  const fields = [
    "user_id", "order_number", "items_text", "discount_code", "payment_method",
    "customer_email",
  ];
  if (fields.some(field => (saved[field] ?? null) !== (expected[field] ?? null))) return false;
  const original = saved.checkout_contact ?? saved;
  const contactFields = ["customer_name", "customer_phone", "ship_address", "ship_city", "ship_state", "ship_zip"];
  if (contactFields.some(field => (original[field] ?? null) !== (expected[field] ?? null))) return false;

  const moneyFields = ["subtotal", "discount_amount", "shipping", "total"];
  if (moneyFields.some(field => Math.round(Number(saved[field]) * 100) !== Math.round(Number(expected[field]) * 100))) {
    return false;
  }
  return canonicalJson(saved.items) === canonicalJson(expected.items)
    && canonicalJson(saved.dealer_sale ?? null) === canonicalJson(expected.dealer_sale ?? null);
}

async function resolveDiscount(supabase, code, userId, orderNumber) {
  if (isSaleActive()) return null;

  const sitewideCodes = readSitewideCodes();
  if (!sitewideCodes) return null;
  const sitewide = sitewideCodes[code];
  if (isShippingDiscountCode(code)) {
    return sitewide && typeof sitewide === "object"
      ? { type: "shipping", value: 0, source: "sitewide" }
      : null;
  }
  if (sitewide && typeof sitewide === "object") return normalise(sitewide, "sitewide");

  if (!userId) return null;
  const { data, error } = await supabase
    .from("discount_codes")
    .select("code, type, value, expires_at, redeemed_at, order_number")
    .eq("code", code)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !canUsePersonalDiscount(data, orderNumber)) return null;
  return normalise(data, "personal");
}

export function canUsePersonalDiscount(discount, orderNumber, now = Date.now()) {
  if (!discount) return false;
  // A response can be lost after the transaction commits. Let that exact order
  // resume; the transaction's conflict path will not redeem the code again.
  if (discount.redeemed_at) return discount.order_number === orderNumber;
  if (!discount.expires_at) return true;
  const expiry = new Date(discount.expires_at).getTime();
  return Number.isFinite(expiry) && expiry > now;
}

function normalise(match, source) {
  const type = match.type === "fixed" ? "fixed" : "percent";
  const value = Number(match.value);
  if (!Number.isFinite(value) || value <= 0 || (type === "percent" && value > 100)) return null;
  return { type, value, source };
}

function readSitewideCodes() {
  try {
    const parsed = JSON.parse(getEnv("DISCOUNT_CODES") || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (error) {
    console.error("create-order: DISCOUNT_CODES is not valid JSON:", error);
    return null;
  }
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function fail(status, error) {
  return jsonResponse(status, { ok: false, error }, "POST, OPTIONS");
}

export const config = {
  path: "/.netlify/functions/create-order",
  rateLimit: {
    windowLimit: 8,
    windowSize: 60,
    aggregateBy: ["ip", "domain"],
  },
};
