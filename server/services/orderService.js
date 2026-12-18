import mongoose from 'mongoose';
import { Order, TRANSITIONS, ACTIVE_STATUSES } from '../models/Order.js';
import { MenuItem } from '../models/MenuItem.js';
import { Promo } from '../models/Promo.js';
import { Payment } from '../models/Payment.js';
import { audit } from '../models/AuditLog.js';
import { AppError } from '../utils/AppError.js';
import { nextOrderNumber } from '../utils/orderNumber.js';
import { computeTotals } from './pricingService.js';
import { getOrCreateOpenSession, touchSession, refreshSessionTotals, closeSession } from './sessionService.js';
import { decrementStockForItems, restoreStockForItems, publishStockAvailability } from './stockService.js';
import { getSettings } from './settingsService.js';
import { emitOrderNew, emitOrderUpdated, emitOrderReady, emitStats } from '../sockets/emitter.js';

/** Which roles may perform which status change.
 *  Manager and Chef can cover waiter duties (serve / mark paid) so the
 *  floor keeps moving even when no waiter has a device handy.
 */
const TRANSITION_ROLES = {
  accepted: ['chef', 'manager'],
  preparing: ['chef', 'manager'],
  ready: ['chef', 'manager'],
  served: ['waiter', 'chef', 'manager'],
  cancelled: ['chef', 'waiter', 'manager']
};

/** Validate + snapshot incoming order items against the live menu. */
async function buildItemSnapshots(rawItems) {
  const ids = [...new Set(rawItems.map((i) => i.menuItemId))].filter(Boolean);
  const menuItems = await MenuItem.find({ _id: { $in: ids } }).lean();
  const byId = new Map(menuItems.map((m) => [String(m._id), m]));

  const { isItemAvailableNow } = await import('./pricingService.js');
  const snapshots = [];

  for (const raw of rawItems) {
    const item = byId.get(String(raw.menuItemId));
    if (!item) throw new AppError('ITEM_NOT_FOUND', 'One of the ordered items no longer exists', 400);
    if (!isItemAvailableNow(item)) {
      throw new AppError('ITEM_UNAVAILABLE', `“${item.name.en}” is not available right now`, 409);
    }

    const selectedOptions = [];
    for (const sel of raw.selectedOptions || []) {
      const def = (item.options || []).find((o) => o.name === sel.name);
      if (!def) continue; // ignore unknown option groups (never trust client)
      const validChoices = [];
      for (const label of sel.choices || []) {
        const choice = def.choices.find((c) => c.label === label);
        if (choice) {
          validChoices.push({ label: choice.label, extraPrice: choice.extraPrice });
        }
      }
      if (def.required && validChoices.length === 0) {
        throw new AppError('OPTION_REQUIRED', `“${def.name}” is required for “${item.name.en}”`, 422);
      }
      if (!def.multiple && validChoices.length > 1) validChoices.length = 1;
      if (validChoices.length) selectedOptions.push({ name: def.name, choices: validChoices });
    }

    // Any required option group the client never sent must still be rejected.
    for (const def of item.options || []) {
      if (def.required && !selectedOptions.some((s) => s.name === def.name)) {
        throw new AppError('OPTION_REQUIRED', `“${def.name}” is required for “${item.name.en}”`, 422);
      }
    }

    snapshots.push({
      menuItem: item._id,
      nameSnapshot: { en: item.name.en, fr: item.name.fr || item.name.en, rw: item.name.rw || item.name.en },
      priceSnapshot: item.price,
      quantity: raw.quantity,
      selectedOptions,
      note: (raw.note || '').slice(0, 200),
      allergens: Array.isArray(item.allergens) ? item.allergens : [],
      station: item.station,
      trackStock: item.trackStock === true,
      recipeIngredients: (item.recipeIngredients || []).map((r) => ({ ingredient: r.ingredient, quantity: r.quantity }))
    });
  }
  return snapshots;
}

/** Validate a promo code and return {promo, discountDoc} or null. */
async function resolvePromo(code) {
  if (!code) return null;
  const promo = await Promo.findOne({ code: String(code).toUpperCase().trim(), isActive: true }).lean();
  if (!promo) throw new AppError('PROMO_INVALID', 'Promo code not recognized', 422);
  const now = new Date();
  if (promo.validFrom && now < promo.validFrom) throw new AppError('PROMO_NOT_ACTIVE', 'Promo code not active yet', 422);
  if (promo.validTo && now > promo.validTo) throw new AppError('PROMO_EXPIRED', 'Promo code has expired', 422);
  if (promo.maxUses > 0 && promo.used >= promo.maxUses) throw new AppError('PROMO_EXHAUSTED', 'Promo code has no uses left', 422);
  return promo;
}

/**
 * Create an order. All pricing/availability decided HERE, never on the client.
 * Idempotent via unique idempotencyKey (double taps / retries return the
 * original order with duplicate: true).
 */
export async function createOrder({ table, payload }) {
  // Resolve retries before opening a new table session. A replayed request
  // must return the original order's session, not a newly opened session.
  if (payload.idempotencyKey) {
    const existing = await Order.findOne({ idempotencyKey: payload.idempotencyKey }).lean();
    if (existing) {
      if (String(existing.table) !== String(table._id)) {
        throw new AppError('IDEMPOTENCY_KEY_CONFLICT', 'This request key has already been used by another table', 409);
      }
      const { TableSession } = await import('../models/TableSession.js');
      const existingSession = await TableSession.findById(existing.session).select('sessionId').lean();
      return { order: existing, duplicate: true, sessionId: existingSession?.sessionId || null };
    }
  }

  const settings = await getSettings();
  const session = await getOrCreateOpenSession(table._id);

  const snapshots = await buildItemSnapshots(payload.items);
  const promo = await resolvePromo(payload.promoCode);
  const totals = computeTotals(snapshots, settings, promo);
  const orderNumber = await nextOrderNumber();

  const doc = {
    orderNumber,
    table: table._id,
    session: session._id,
    items: snapshots.map(({ _extras, ...s }) => s),
    subtotal: totals.subtotal,
    discount: totals.discount,
    promoCode: promo ? promo.code : '',
    tax: totals.tax,
    serviceCharge: totals.serviceCharge,
    total: totals.total,
    status: 'pending',
    statusHistory: [{ status: 'pending', at: new Date(), by: 'customer', byRole: 'customer' }],
    notes: (payload.notes || '').slice(0, 300),
    idempotencyKey: payload.idempotencyKey
  };

  let order;
  const tx = await mongoose.startSession();
  try {
    await tx.withTransaction(async () => {
      // Reserve a promo use atomically inside the same transaction as the order.
      // This prevents concurrent checkouts from exceeding maxUses.
      if (promo) {
        const now = new Date();
        const reservedPromo = await Promo.findOneAndUpdate(
          {
            _id: promo._id,
            isActive: true,
            $and: [
              { $or: [{ maxUses: 0 }, { used: { $lt: promo.maxUses } }] },
              { $or: [{ validFrom: null }, { validFrom: { $lte: now } }] },
              { $or: [{ validTo: null }, { validTo: { $gte: now } }] }
            ]
          },
          { $inc: { used: 1 } },
          { new: true, session: tx }
        ).lean();
        if (!reservedPromo) {
          throw new AppError('PROMO_EXHAUSTED', 'This promo code is no longer available', 409);
        }
      }

      const created = await Order.create([doc], { session: tx });
      order = created[0].toObject();

      const { TableSession } = await import('../models/TableSession.js');
      const sessionUpdate = await TableSession.updateOne(
        { _id: session._id, status: 'open' },
        { $addToSet: { orders: order._id }, $set: { lastActivityAt: new Date() } },
        { session: tx }
      );
      if (sessionUpdate.matchedCount !== 1) {
        throw new AppError('SESSION_CLOSED', 'The table session is no longer open. Please retry your order.', 409);
      }
      await refreshSessionTotals(session._id, tx);
    });
  } catch (err) {
    if (err.code === 11000 && doc.idempotencyKey) {
      const existing = await Order.findOne({ idempotencyKey: doc.idempotencyKey }).lean();
      if (existing && String(existing.table) === String(table._id)) {
        const { TableSession } = await import('../models/TableSession.js');
        const existingSession = await TableSession.findById(existing.session).select('sessionId').lean();
        return { order: existing, duplicate: true, sessionId: existingSession?.sessionId || null };
      }
      if (existing) {
        throw new AppError('IDEMPOTENCY_KEY_CONFLICT', 'This request key has already been used by another table', 409);
      }
    }
    throw err;
  } finally {
    await tx.endSession();
  }

  const compactItems = order.items.map((i) => ({
    n: i.nameSnapshot.en,
    q: i.quantity,
    note: i.note,
    opts: i.selectedOptions.flatMap((o) => o.choices.map((c) => c.label))
  }));
  emitOrderNew({
    id: String(order._id),
    no: order.orderNumber,
    table: table.number,
    items: compactItems,
    total: order.total
  });
  emitStats(await getStats());

  return { order, duplicate: false, sessionId: session.sessionId };
}

/**
 * Apply a status transition with optimistic locking:
 * atomic findOneAndUpdate on current status so two chefs can never
 * double-process the same order.
 */
export async function transitionOrder(orderId, nextStatus, staff, cancelReason = '') {
  const tx = await mongoose.startSession();
  let updated;
  let current;
  try {
    await tx.withTransaction(async () => {
      const order = await Order.findById(orderId).session(tx).lean();
      if (!order) throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);

      current = order.status;
      if (nextStatus === 'paid') {
        throw new AppError('PAYMENT_REQUIRED', 'Orders can only be marked paid through the payment service', 409);
      }
      if (current === nextStatus) {
        updated = order;
        return;
      }
      if (nextStatus === 'ready' && !order.items.every((item) => item.prepStatus === 'ready')) {
        throw new AppError('ITEMS_NOT_READY', 'Every kitchen, bar and dessert item must be marked ready before the order can be completed', 409);
      }
      if (!TRANSITIONS[current]?.includes(nextStatus)) {
        throw new AppError('INVALID_TRANSITION', `Cannot move an order from “${current}” to “${nextStatus}”`, 409);
      }
      if (!TRANSITION_ROLES[nextStatus]?.includes(staff.role)) {
        throw new AppError('FORBIDDEN', `Role “${staff.role}” cannot set status “${nextStatus}”`, 403);
      }
      if (nextStatus === 'cancelled' && !String(cancelReason || '').trim()) {
        throw new AppError('CANCEL_REASON_REQUIRED', 'A reason is required to cancel an order', 422);
      }

      updated = await Order.findOneAndUpdate(
        { _id: orderId, status: current },
        {
          $set: {
            status: nextStatus,
            ...(nextStatus === 'cancelled' ? { cancelReason: cancelReason.trim() } : {})
          },
          $push: {
            statusHistory: {
              status: nextStatus,
              at: new Date(),
              by: staff.name,
              byRole: staff.role
            }
          }
        },
        { new: true, session: tx }
      ).lean();

      if (!updated) {
        throw new AppError('ORDER_ALREADY_UPDATED', 'The order was just updated by someone else — refresh', 409);
      }

      if (nextStatus === 'accepted') {
        await decrementStockForItems(updated.items, { orderId: updated._id, staffId: staff.id, dbSession: tx });
      }
      if (nextStatus === 'cancelled' && ['accepted', 'preparing'].includes(current)) {
        await restoreStockForItems(updated.items, {
          orderId: updated._id, staffId: staff.id, reason: cancelReason.trim(), dbSession: tx
        });
      }
      if (nextStatus === 'cancelled') await refreshSessionTotals(updated.session, tx);
    });
  } finally {
    await tx.endSession();
  }

  if (current === nextStatus) return updated;
  if (nextStatus === 'accepted' || (nextStatus === 'cancelled' && ['accepted', 'preparing'].includes(current))) {
    await publishStockAvailability(updated.items);
  }

  const compact = {
    id: String(updated._id),
    orderId: String(updated._id),
    no: updated.orderNumber,
    status: nextStatus,
    table: updated.table,
    by: staff.name
  };
  emitOrderUpdated(compact);
  if (nextStatus === 'ready') {
    emitOrderReady({ id: String(updated._id), orderId: String(updated._id), no: updated.orderNumber, table: updated.table });
  }
  await audit(staff, `order.${nextStatus}`, 'Order', updated._id, { status: current }, { status: nextStatus, reason: cancelReason });
  emitStats(await getStats());
  return updated;
}

/**
 * Update one order line independently for its preparation station.
 * A parent order becomes ready only after every line is ready.
 * Compare-and-set on the previous line state prevents two devices from
 * completing or advancing the same line concurrently.
 */
export async function updateItemPreparation(orderId, itemIndex, nextStatus, staff) {
  const order = await Order.findById(orderId).lean();
  if (!order) throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
  if (order.status !== 'preparing') {
    throw new AppError('ORDER_NOT_PREPARING', 'Accept and start this order before processing individual items', 409);
  }
  if (!order.items?.[itemIndex]) throw new AppError('ITEM_NOT_FOUND', 'Order item not found', 404);

  const item = order.items[itemIndex];
  const current = item.prepStatus || 'queued';
  const allowed = {
    queued: ['preparing'],
    preparing: ['paused', 'ready'],
    paused: ['preparing', 'ready'],
    ready: []
  };
  if (current === nextStatus) return order;
  if (!allowed[current]?.includes(nextStatus)) {
    throw new AppError('INVALID_ITEM_TRANSITION', `Cannot move an item from "${current}" to "${nextStatus}"`, 409);
  }

  const path = `items.${itemIndex}.prepStatus`;
  const filter = { _id: orderId, status: 'preparing' };
  if (item.prepStatus == null) filter[path] = { $exists: false };
  else filter[path] = current;

  const now = new Date();
  const set = { [path]: nextStatus };
  if (nextStatus === 'preparing' && !item.startedAt) set[`items.${itemIndex}.startedAt`] = now;
  if (nextStatus === 'preparing') set[`items.${itemIndex}.assignedTo`] = staff.id;
  if (nextStatus === 'ready') set[`items.${itemIndex}.completedAt`] = now;

  const updated = await Order.findOneAndUpdate(filter, {
    $set: set,
    $push: {
      [`items.${itemIndex}.prepHistory`]: { status: nextStatus, at: now, by: staff.name, byRole: staff.role }
    }
  }, { new: true }).lean();

  if (!updated) {
    throw new AppError('ITEM_ALREADY_UPDATED', 'This item was updated on another device. Refresh the kitchen board.', 409);
  }

  let finalOrder = updated;
  if (updated.items.every((line) => (line.prepStatus || 'queued') === 'ready')) {
    finalOrder = await Order.findOneAndUpdate(
      { _id: orderId, status: 'preparing', items: { $not: { $elemMatch: { prepStatus: { $ne: 'ready' } } } } },
      {
        $set: { status: 'ready' },
        $push: { statusHistory: { status: 'ready', at: now, by: staff.name, byRole: staff.role } }
      },
      { new: true }
    ).lean() || updated;
    if (finalOrder.status === 'ready') {
      emitOrderReady({ id: String(orderId), orderId: String(orderId), no: finalOrder.orderNumber, table: finalOrder.table });
      await audit(staff, 'order.ready', 'Order', orderId, { status: 'preparing' }, { status: 'ready', completedBy: staff.name });
    }
  }

  emitOrderUpdated({
    id: String(orderId), orderId: String(orderId), no: finalOrder.orderNumber,
    status: finalOrder.status, table: finalOrder.table, by: staff.name,
    itemIndex, itemStatus: nextStatus
  });
  await audit(staff, `order.item.${nextStatus}`, 'Order', orderId,
    { itemIndex, status: current, station: item.station },
    { itemIndex, status: nextStatus, station: item.station });
  emitStats(await getStats());
  return finalOrder;
}

/** Mark every item for one kitchen station ready in a single document transaction. */
export async function markStationItemsReady(orderId, station, staff) {
  if (!['chef', 'manager'].includes(staff.role)) {
    throw new AppError('FORBIDDEN', 'Only kitchen staff or managers can mark items ready', 403);
  }
  const tx = await mongoose.startSession();
  let updated;
  let changedCount = 0;
  try {
    await tx.withTransaction(async () => {
      changedCount = 0; // withTransaction may retry the callback.
      const order = await Order.findById(orderId).session(tx);
      if (!order) throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
      if (order.status === 'ready') {
        updated = order.toObject();
        return;
      }
      if (order.status !== 'preparing') {
        throw new AppError('ORDER_NOT_PREPARING', 'Accept and start this order before marking items ready', 409);
      }

      const targets = order.items.filter((item) => station === 'all' || item.station === station);
      if (!targets.length) throw new AppError('NO_STATION_ITEMS', 'There are no items for this station on the order', 409);

      const now = new Date();
      for (const item of targets) {
        const current = item.prepStatus || 'queued';
        if (current === 'ready') continue;
        if (current === 'queued' || current === 'paused') {
          if (!item.startedAt) item.startedAt = now;
          item.prepStatus = 'preparing';
          item.assignedTo = staff.id;
          item.prepHistory.push({ status: 'preparing', at: now, by: staff.name, byRole: staff.role });
        }
        item.prepStatus = 'ready';
        item.completedAt = now;
        item.prepHistory.push({ status: 'ready', at: now, by: staff.name, byRole: staff.role });
        changedCount += 1;
      }

      if (changedCount > 0 && order.items.every((item) => (item.prepStatus || 'queued') === 'ready')) {
        order.status = 'ready';
        order.statusHistory.push({ status: 'ready', at: now, by: staff.name, byRole: staff.role });
      }
      if (changedCount > 0) await order.save({ session: tx });
      updated = order.toObject();
    });
  } finally {
    await tx.endSession();
  }

  if (changedCount > 0) {
    emitOrderUpdated({
      id: String(updated._id), orderId: String(updated._id), no: updated.orderNumber,
      status: updated.status, table: updated.table, by: staff.name, station
    });
    if (updated.status === 'ready') {
      emitOrderReady({ id: String(updated._id), orderId: String(updated._id), no: updated.orderNumber, table: updated.table });
      await audit(staff, 'order.ready', 'Order', updated._id, { status: 'preparing' }, {
        status: 'ready', completedBy: staff.name, station
      });
    }
    await audit(staff, 'order.station.ready', 'Order', updated._id, null, { station, changedCount });
    emitStats(await getStats());
  }
  return { order: updated, changedCount };
}

/** Record one full payment atomically with the order status and session totals. */
export async function payOrder(orderId, method, staff) {
  const tx = await mongoose.startSession();
  let updated;
  let paymentAmount = 0;
  try {
    await tx.withTransaction(async () => {
      const order = await Order.findById(orderId).session(tx).lean();
      if (!order) throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
      if (order.status === 'cancelled') throw new AppError('ORDER_CANCELLED', 'Cannot pay a cancelled order', 409);
      if (order.paymentStatus === 'paid') throw new AppError('ALREADY_PAID', 'Order is already paid', 409);
      if (!['ready', 'served'].includes(order.status)) {
        throw new AppError('NOT_SERVED', 'Order must be ready or served before payment', 409);
      }

      const now = new Date();
      const history = [];
      if (order.status === 'ready') {
        history.push({ status: 'served', at: now, by: staff.name, byRole: staff.role });
      }
      history.push({ status: 'paid', at: now, by: staff.name, byRole: staff.role });

      await Payment.create([{
        session: order.session,
        orders: [order._id],
        amount: order.total,
        method,
        receivedBy: staff.id
      }], { session: tx });

      updated = await Order.findOneAndUpdate(
        { _id: orderId, status: order.status, paymentStatus: { $ne: 'paid' } },
        {
          $set: { status: 'paid', paymentStatus: 'paid', paymentMethod: method },
          $push: { statusHistory: { $each: history } }
        },
        { new: true, session: tx }
      ).lean();
      if (!updated) {
        throw new AppError('PAYMENT_CONFLICT', 'The order changed while payment was being recorded. No payment was recorded.', 409);
      }

      await refreshSessionTotals(order.session, tx);
      paymentAmount = order.total;
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError('ALREADY_PAID', 'A payment has already been recorded for this order', 409);
    }
    throw err;
  } finally {
    await tx.endSession();
  }

  await audit(staff, 'order.paid', 'Order', updated._id, null, { method, amount: paymentAmount });
  emitOrderUpdated({
    id: String(updated._id),
    orderId: String(updated._id),
    no: updated.orderNumber,
    status: 'paid',
    table: updated.table,
    by: staff.name
  });
  emitStats(await getStats());
  return updated;
}

/** Settle every unpaid order in one MongoDB transaction and one payment record. */
export async function paySession(sessionId, method, staff) {
  const tx = await mongoose.startSession();
  let result;
  let paidOrders = [];
  try {
    await tx.withTransaction(async () => {
      const { TableSession } = await import('../models/TableSession.js');
      const tableSession = await TableSession.findById(sessionId).session(tx).lean();
      if (!tableSession) throw new AppError('SESSION_NOT_FOUND', 'Table session not found', 404);
      if (tableSession.status !== 'open') throw new AppError('SESSION_CLOSED', 'This table session is already closed', 409);

      const allOrders = await Order.find({ session: sessionId, status: { $ne: 'cancelled' } }).session(tx).lean();
      const unpaid = allOrders.filter((o) => o.paymentStatus === 'unpaid');
      if (!unpaid.length) throw new AppError('NOTHING_TO_PAY', 'No unpaid orders in this session', 409);
      const blocked = unpaid.filter((o) => !['ready', 'served'].includes(o.status));
      if (blocked.length) {
        throw new AppError('ORDERS_NOT_READY', 'All orders must be ready or served before the bill can be settled', 409);
      }

      const amount = unpaid.reduce((sum, order) => sum + order.total, 0);
      const now = new Date();
      const paymentOrders = unpaid.map((order) => order._id);
      await Payment.create([{
        session: sessionId,
        orders: paymentOrders,
        amount,
        method,
        receivedBy: staff.id
      }], { session: tx });

      const operations = unpaid.map((order) => {
        const history = [];
        if (order.status === 'ready') {
          history.push({ status: 'served', at: now, by: staff.name, byRole: staff.role });
        }
        history.push({ status: 'paid', at: now, by: staff.name, byRole: staff.role });
        return {
          updateOne: {
            filter: { _id: order._id, status: order.status, paymentStatus: { $ne: 'paid' } },
            update: {
              $set: { status: 'paid', paymentStatus: 'paid', paymentMethod: method },
              $push: { statusHistory: { $each: history } }
            }
          }
        };
      });
      const updateResult = await Order.bulkWrite(operations, { session: tx, ordered: true });
      if (updateResult.modifiedCount !== unpaid.length) {
        throw new AppError('PAYMENT_CONFLICT', 'One or more orders changed while the bill was being settled. No payment was recorded.', 409);
      }

      const billableOrders = allOrders.filter((order) => order.paymentStatus !== 'refunded');
      const totalAmount = billableOrders.reduce((sum, order) => sum + order.total, 0);
      const sessionUpdate = await TableSession.updateOne(
        { _id: sessionId, status: 'open' },
        { $set: { totalAmount, paymentStatus: 'paid', lastActivityAt: now } },
        { session: tx }
      );
      if (sessionUpdate.matchedCount !== 1) {
        throw new AppError('SESSION_CLOSED', 'The table session changed while payment was being recorded. No payment was recorded.', 409);
      }
      paidOrders = unpaid.map((order) => ({ ...order, status: 'paid', paymentStatus: 'paid', paymentMethod: method }));
      result = { amount, totalAmount, paymentStatus: 'paid' };
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError('ALREADY_PAID', 'A payment has already been recorded for one or more orders', 409);
    }
    throw err;
  } finally {
    await tx.endSession();
  }

  await audit(staff, 'session.paid', 'TableSession', sessionId, null, {
    method,
    amount: result.amount,
    orderIds: paidOrders.map((order) => String(order._id))
  });
  for (const order of paidOrders) {
    emitOrderUpdated({
      id: String(order._id),
      orderId: String(order._id),
      no: order.orderNumber,
      status: 'paid',
      table: order.table,
      by: staff.name
    });
  }
  emitStats(await getStats());
  return result;
}

/** Refund one fully paid order and preserve the refund in the payment ledger. */
export async function refundOrder(orderId, reason, idempotencyKey, staff) {
  const existingRefund = await Payment.findOne({ 'refunds.idempotencyKey': idempotencyKey }).lean();
  if (existingRefund) {
    const refund = existingRefund.refunds.find((entry) => entry.idempotencyKey === idempotencyKey);
    if (String(refund?.order) !== String(orderId)) {
      throw new AppError('IDEMPOTENCY_KEY_CONFLICT', 'This refund key has already been used for another order', 409);
    }
    return { refunded: true, duplicate: true, amount: refund.amount };
  }

  const tx = await mongoose.startSession();
  let updatedOrder;
  let refundAmount = 0;
  try {
    await tx.withTransaction(async () => {
      const order = await Order.findById(orderId).session(tx).lean();
      if (!order) throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
      if (order.paymentStatus !== 'paid' || order.status !== 'paid') {
        throw new AppError('ORDER_NOT_PAID', 'Only fully paid orders can be refunded', 409);
      }

      const payment = await Payment.findOne({
        orders: order._id,
        'refunds.order': { $ne: order._id },
        'refunds.idempotencyKey': { $ne: idempotencyKey }
      }).session(tx);
      if (!payment) {
        throw new AppError('REFUND_NOT_AVAILABLE', 'No refundable payment record was found for this order', 409);
      }

      payment.refunds.push({
        order: order._id,
        amount: order.total,
        reason: reason.trim(),
        idempotencyKey,
        refundedBy: staff.id,
        refundedAt: new Date()
      });
      await payment.save({ session: tx });

      updatedOrder = await Order.findOneAndUpdate(
        { _id: order._id, status: 'paid', paymentStatus: 'paid' },
        { $set: { paymentStatus: 'refunded' } },
        { new: true, session: tx }
      ).lean();
      if (!updatedOrder) throw new AppError('REFUND_CONFLICT', 'The order changed while the refund was being recorded', 409);

      await refreshSessionTotals(order.session, tx);
      refundAmount = order.total;
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError('DUPLICATE_REFUND', 'A refund has already been recorded with this key or for this order', 409);
    }
    throw err;
  } finally {
    await tx.endSession();
  }

  await audit(staff, 'order.refunded', 'Order', updatedOrder._id, { paymentStatus: 'paid' }, {
    paymentStatus: 'refunded', amount: refundAmount, reason: reason.trim(), idempotencyKey
  });
  emitOrderUpdated({
    id: String(updatedOrder._id), orderId: String(updatedOrder._id),
    no: updatedOrder.orderNumber, status: updatedOrder.status, paymentStatus: 'refunded',
    table: updatedOrder.table, by: staff.name
  });
  emitStats(await getStats());
  return { refunded: true, duplicate: false, amount: refundAmount, order: updatedOrder };
}


/** Customer feedback (once per order, only after served). */
export async function addFeedback(orderId, rating, comment) {
  const updated = await Order.findOneAndUpdate(
    {
      _id: orderId,
      status: { $in: ['served', 'paid'] },
      $or: [{ 'feedback.rating': null }, { 'feedback.rating': { $exists: false } }]
    },
    {
      $set: {
        feedback: {
          rating,
          comment: (comment || '').slice(0, 500),
          createdAt: new Date()
        }
      }
    },
    { new: true, projection: { _id: 1 } }
  ).lean();

  if (updated) return { ok: true };

  const current = await Order.findById(orderId).select('status feedback.rating').lean();
  if (!current) throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
  if (!['served', 'paid'].includes(current.status)) {
    throw new AppError('TOO_EARLY', 'Feedback opens after the order is served', 409);
  }
  throw new AppError('FEEDBACK_EXISTS', 'Feedback already submitted', 409);
}

/** Live stats snapshot (manager overview + throttled socket updates). */
export async function getStats() {
  const { kigaliDateKey } = await import('../utils/orderNumber.js');
  const todayStart = new Date(`${kigaliDateKey()}T00:00:00+02:00`);

  const [activeOrders, openSessions, salesAgg, prepAgg, openRequests] = await Promise.all([
    Order.countDocuments({ status: { $in: ACTIVE_STATUSES } }),
    (async () => {
      const { TableSession } = await import('../models/TableSession.js');
      return TableSession.countDocuments({ status: 'open' });
    })(),
    Order.aggregate([
      { $match: { createdAt: { $gte: todayStart }, paymentStatus: 'paid', status: { $ne: 'cancelled' } } },
      { $group: { _id: null, revenue: { $sum: '$total' }, count: { $sum: 1 } } }
    ]),
    Order.aggregate([
      { $match: { createdAt: { $gte: new Date(Date.now() - 24 * 3600_000) } } },
      {
        $addFields: {
          readyEntry: {
            $arrayElemAt: [{ $filter: { input: '$statusHistory', cond: { $eq: ['$$this.status', 'ready'] } } }, 0]
          }
        }
      },
      { $match: { readyEntry: { $ne: null } } },
      { $project: { readyAt: '$readyEntry.at', createdAt: 1 } },
      { $group: { _id: null, avgMin: { $avg: { $divide: [{ $subtract: ['$readyAt', '$createdAt'] }, 60000] } } } }
    ]),
    (async () => {
      const { ServiceRequest } = await import('../models/ServiceRequest.js');
      return ServiceRequest.countDocuments({ status: 'open' });
    })()
  ]);

  return {
    activeOrders,
    tablesInUse: openSessions,
    salesToday: salesAgg[0]?.revenue || 0,
    ordersToday: salesAgg[0]?.count || 0,
    avgPrepMin: Math.round(prepAgg[0]?.avgMin || 0),
    openRequests
  };
}

/** Rough customer-facing ETA from kitchen load + item prep times. */
export async function estimateWaitMinutes() {
  const active = await Order.countDocuments({ status: { $in: ['pending', 'accepted', 'preparing'] } });
  const agg = await MenuItem.aggregate([
    { $match: { isAvailable: true } },
    { $group: { _id: null, maxPrep: { $max: '$prepTimeMinutes' } } }
  ]);
  const base = agg[0]?.maxPrep || 10;
  return Math.min(60, base + active * 2);
}

export const orderHelpers = { closeSession, touchSession };
