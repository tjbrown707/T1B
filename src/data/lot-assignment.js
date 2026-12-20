export function canAssignOrderLots(order) {
  return order?.inventory_accounting_mode === "TRACKED"
    && order?.payment_status === "PAID"
    && order?.fulfillment_status === "READY_TO_PICK"
    && !order?.backorder_pending && !order?.lots_locked_at
    && !order?.packingSlipPrintRecorded
    && Array.isArray(order?.lot_choices) && order.lot_choices.length > 0;
}

const arizonaDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Phoenix", year: "numeric", month: "2-digit", day: "2-digit",
});

function usableLot(lot, today) {
  return !lot.isProvisional && !!lot.lotNumber?.trim() && (!lot.expiresOn || lot.expiresOn >= today);
}

export function initialLotQuantities(products, confirmed = false, now = new Date()) {
  const today = arizonaDate.format(now);
  const quantities = {};
  for (const product of products) {
    let remaining = product.quantity;
    // order_lot_choices returns received_at, created_at, id order. Capacity
    // includes this order's own stock and excludes other orders' reservations.
    for (const lot of product.lots) {
      const available = usableLot(lot, today) ? Math.max(0, lot.capacity) : 0;
      const quantity = confirmed ? (lot.assigned || 0) : Math.min(remaining, available);
      quantities[lot.id] = String(quantity);
      remaining -= quantity;
    }
  }
  return quantities;
}

export function validateLotQuantities(products, quantities) {
  const today = arizonaDate.format(new Date());
  const assignments = [];
  for (const product of products) {
    let total = 0;
    for (const lot of product.lots) {
      const raw = String(quantities[lot.id] ?? "0").trim();
      const quantity = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(quantity) || quantity < 0) {
        return { error: "Enter a whole number of vials for each lot." };
      }
      if (quantity > lot.capacity) return { error: `Lot ${lot.lotNumber} has only ${lot.capacity} vials available for this order. Refresh if inventory changed.` };
      if (quantity > 0 && !usableLot(lot, today)) {
        return { error: `Lot ${lot.lotNumber} needs a valid, unexpired lot record in Inventory before assignment.` };
      }
      total += quantity;
      if (quantity > 0) assignments.push({ lotId: lot.id, quantity });
    }
    if (total !== product.quantity) return { error: `Assign exactly ${product.quantity} vials for ${product.productId}; currently ${total} are selected.` };
  }
  return { assignments };
}
