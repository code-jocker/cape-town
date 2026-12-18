import mongoose from 'mongoose';
import { nanoid } from 'nanoid';
import { TableSession } from '../models/TableSession.js';
import { Order } from '../models/Order.js';
import { AppError } from '../utils/AppError.js';
import { emitSessionClosed } from '../sockets/emitter.js';

/**
 * Get the open session for a table or create one (first order opens it).
 * The random sessionId is what customer devices keep in localStorage.
 */
export async function getOrCreateOpenSession(tableId) {
  let session = await TableSession.findOne({ table: tableId, status: 'open' }).lean();
  if (session) return session;

  try {
    session = await TableSession.create({
      table: tableId,
      sessionId: nanoid(21),
      openedAt: new Date()
    });
    return session.toObject();
  } catch (err) {
    // Two concurrent first orders: loser joins the winner's session.
    if (err.code === 11000) {
      const s = await TableSession.findOne({ table: tableId, status: 'open' }).lean();
      if (s) return s;
    }
    throw err;
  }
}

export async function touchSession(sessionId) {
  await TableSession.updateOne({ _id: sessionId }, { $set: { lastActivityAt: new Date() } });
}

/** Recompute session total + payment status from its orders. */
export async function refreshSessionTotals(sessionId, dbSession = null) {
  let query = Order.find({ session: sessionId }).select('total paymentStatus status');
  if (dbSession) query = query.session(dbSession);
  const orders = await query.lean();
  const billable = orders.filter((o) => o.status !== 'cancelled' && o.paymentStatus !== 'refunded');
  const totalAmount = billable.reduce((sum, order) => sum + order.total, 0);
  const paidCount = billable.filter((order) => order.paymentStatus === 'paid').length;
  const paymentStatus =
    billable.length === 0 ? (orders.length ? 'paid' : 'unpaid')
      : paidCount === billable.length ? 'paid' : paidCount > 0 ? 'partial' : 'unpaid';
  let update = TableSession.updateOne({ _id: sessionId }, { $set: { totalAmount, paymentStatus } });
  if (dbSession) update = update.session(dbSession);
  await update;
  return { totalAmount, paymentStatus };
}

export async function closeSession(sessionId, staff) {
  const tx = await mongoose.startSession();
  let session;
  let updated;
  try {
    await tx.withTransaction(async () => {
      session = await TableSession.findById(sessionId).session(tx).lean();
      if (!session) throw new AppError('SESSION_NOT_FOUND', 'Session not found', 404);
      if (session.status === 'closed') {
        updated = session;
        return;
      }

      const unpaid = await Order.countDocuments({
        session: sessionId,
        status: { $nin: ['paid', 'cancelled'] }
      }).session(tx);
      if (unpaid > 0) {
        throw new AppError(
          'SESSION_HAS_UNPAID',
          'All orders must be paid (or cancelled) before closing the session',
          409
        );
      }

      updated = await TableSession.findOneAndUpdate(
        { _id: sessionId, status: 'open' },
        { $set: { status: 'closed', closedAt: new Date() } },
        { new: true, session: tx }
      ).lean();
      if (!updated) {
        throw new AppError('SESSION_ALREADY_UPDATED', 'The table session changed. Refresh and try again.', 409);
      }
    });
  } finally {
    await tx.endSession();
  }

  if (session.status === 'closed') return updated;
  emitSessionClosed({
    sessionId: session.sessionId,
    tableId: String(session.table),
    by: staff?.name || 'system'
  });
  return updated;
}

/** Auto-close sessions idle for more than N hours (cron). */
export async function autoCloseIdleSessions(hours) {
  const cutoff = new Date(Date.now() - hours * 3600_000);
  const idle = await TableSession.find({ status: 'open', lastActivityAt: { $lt: cutoff } })
    .select('_id')
    .lean();
  let closed = 0;
  for (const s of idle) {
    try {
      await closeSession(s._id, { name: 'auto-close' });
      closed++;
    } catch {
      /* keep closing the rest */
    }
  }
  return closed;
}

/** Resolve a session by its public sessionId (what customers hold). */
export async function findSessionByPublicId(publicSessionId) {
  if (!publicSessionId) return null;
  return TableSession.findOne({ sessionId: String(publicSessionId) }).lean();
}
