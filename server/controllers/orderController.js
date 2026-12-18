import { Order, ACTIVE_STATUSES } from '../models/Order.js';
import { AppError } from '../utils/AppError.js';
import { asyncWrap } from '../utils/asyncWrap.js';
import { transitionOrder, payOrder, refundOrder, getStats, updateItemPreparation, markStationItemsReady } from '../services/orderService.js';
import { audit } from '../models/AuditLog.js';

const PAGE_MAX = 100;

/** GET /api/orders?status=&table=&from=&to=&page=&limit= — staff list. */
export const listOrders = asyncWrap(async (req, res) => {
  const { status, table, from, to } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(PAGE_MAX, Math.max(1, parseInt(req.query.limit, 10) || 25));
  const filter = {};
  if (status === 'active') filter.status = { $in: ACTIVE_STATUSES };
  else if (status && status !== 'all') filter.status = status;
  if (table) filter.table = table;
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = new Date(`${from}T00:00:00+02:00`);
    if (to) filter.createdAt.$lte = new Date(`${to}T23:59:59+02:00`);
  }
  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('table', 'number').lean(),
    Order.countDocuments(filter)
  ]);
  res.json({ ok: true, data: { orders, page, pages: Math.max(1, Math.ceil(total / limit)), total } });
});

/** GET /api/orders/feedback — manager-only customer ratings and comments. */
export const listFeedback = asyncWrap(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
  const filter = { 'feedback.rating': { $gte: 1, $lte: 5 } };
  const [rows, total, summary, distribution] = await Promise.all([
    Order.find(filter).select('orderNumber table feedback createdAt').sort({ 'feedback.createdAt': -1, createdAt: -1 })
      .skip((page - 1) * limit).limit(limit).populate('table', 'number').lean(),
    Order.countDocuments(filter),
    Order.aggregate([{ $match: filter }, { $group: { _id: null, average: { $avg: '$feedback.rating' }, total: { $sum: 1 } } }]),
    Order.aggregate([{ $match: filter }, { $group: { _id: '$feedback.rating', count: { $sum: 1 } } }])
  ]);
  const counts = Object.fromEntries([1,2,3,4,5].map((rating) => [rating, 0]));
  for (const item of distribution) counts[item._id] = item.count;
  res.json({ ok: true, data: {
    rows, page, limit, total, pages: Math.max(1, Math.ceil(total / limit)),
    averageRating: Number((summary[0]?.average || 0).toFixed(2)), ratingCounts: counts
  } });
});

/** GET /api/orders/:id */
export const getOrder = asyncWrap(async (req, res) => {
  const order = await Order.findById(req.params.id).populate('table', 'number label').lean();
  if (!order) throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
  res.json({ ok: true, data: order });
});

/** PATCH /api/orders/:id/status — chef, waiter, manager. */
export const patchStatus = asyncWrap(async (req, res) => {
  const order = await transitionOrder(req.params.id, req.body.status, req.staff, req.body.reason || '');
  res.json({ ok: true, data: order });
});

/** PATCH /api/orders/:id/items/:itemIndex/preparation — independent station item workflow. */
export const patchItemPreparation = asyncWrap(async (req, res) => {
  const itemIndex = Number.parseInt(req.params.itemIndex, 10);
  if (!Number.isInteger(itemIndex) || itemIndex < 0 || itemIndex > 49) {
    throw new AppError('INVALID_ITEM_INDEX', 'Invalid order item index', 400);
  }
  const order = await updateItemPreparation(req.params.id, itemIndex, req.body.status, req.staff);
  res.json({ ok: true, data: order });
});

/** PATCH /api/orders/:id/mark-ready — complete selected station items atomically. */
export const markReady = asyncWrap(async (req, res) => {
  const result = await markStationItemsReady(req.params.id, req.body.station, req.staff);
  res.json({ ok: true, data: result });
});

/** PATCH /api/orders/:id/priority — manager-only kitchen priority control. */
export const patchPriority = asyncWrap(async (req, res) => {
  const before = await Order.findById(req.params.id).select('priority status').lean();
  if (!before) throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
  if (['paid', 'cancelled', 'served'].includes(before.status)) throw new AppError('ORDER_LOCKED', 'Completed orders cannot be reprioritized', 409);
  const order = await Order.findOneAndUpdate(
    { _id: req.params.id, status: before.status },
    { $set: { priority: req.body.priority } },
    { new: true }
  ).lean();
  if (!order) throw new AppError('ORDER_ALREADY_UPDATED', 'The order changed. Refresh and try again.', 409);
  await audit(req.staff, 'order.priority', 'Order', req.params.id, { priority: before.priority || 'normal' }, { priority: order.priority });
  res.json({ ok: true, data: order });
});

/** PATCH /api/orders/:id — manager: edit notes. */
export const patchOrder = asyncWrap(async (req, res) => {
  const before = await Order.findById(req.params.id).lean();
  if (!before) throw new AppError('ORDER_NOT_FOUND', 'Order not found', 404);
  if (['paid', 'cancelled'].includes(before.status)) throw new AppError('ORDER_LOCKED', 'Paid or cancelled orders cannot be edited', 409);
  const order = await Order.findByIdAndUpdate(req.params.id, { $set: { notes: String(req.body.notes || '').slice(0, 300) } }, { new: true }).lean();
  await audit(req.staff, 'order.edit', 'Order', req.params.id, { notes: before.notes }, { notes: order.notes });
  res.json({ ok: true, data: order });
});

/** POST /api/orders/:id/cancel — reason required. */
export const cancelOrder = asyncWrap(async (req, res) => {
  const order = await transitionOrder(req.params.id, 'cancelled', req.staff, req.body.reason);
  res.json({ ok: true, data: order });
});

/** POST /api/orders/:id/pay — waiter, manager. */
export const pay = asyncWrap(async (req, res) => {
  const order = await payOrder(req.params.id, req.body.method, req.staff);
  res.json({ ok: true, data: order });
});

/** POST /api/orders/:id/refund — manager-only full refund. */
export const refund = asyncWrap(async (req, res) => {
  const result = await refundOrder(req.params.id, req.body.reason, req.body.idempotencyKey, req.staff);
  res.json({ ok: true, data: result });
});

/** GET /api/orders/stats/live — overview snapshot (manager). */
export const liveStats = asyncWrap(async (req, res) => {
  res.json({ ok: true, data: await getStats() });
});
