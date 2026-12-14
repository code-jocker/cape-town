import { MenuItem } from '../models/MenuItem.js';
import { StockMovement } from '../models/StockMovement.js';
import { invalidateMenuCache } from '../middleware/cache.js';
import { emitMenuAvailability } from '../sockets/emitter.js';
import { AppError } from '../utils/AppError.js';

/**
 * Decrement stock using conditional atomic updates and persist an audit ledger.
 * If any item or ledger write fails, every quantity already changed is restored.
 */
export async function decrementStockForItems(items, context = {}) {
  const tracked = items.filter((it) => it.menuItem && it.trackStock);
  const changed = [];
  const failed = [];

  for (const item of tracked) {
    const after = await MenuItem.findOneAndUpdate(
      { _id: item.menuItem, stockQty: { $gte: item.quantity } },
      { $inc: { stockQty: -item.quantity } },
      { new: true }
    ).select('stockQty isAvailable').lean();

    if (!after) {
      failed.push(item.nameSnapshot?.en || 'item');
      continue;
    }
    changed.push({
      item,
      beforeQuantity: after.stockQty + item.quantity,
      afterQuantity: after.stockQty
    });
  }

  if (failed.length) {
    for (const entry of changed) {
      await MenuItem.updateOne({ _id: entry.item.menuItem }, { $inc: { stockQty: entry.item.quantity } });
    }
    throw new AppError('OUT_OF_STOCK', `Not enough stock for: ${failed.join(', ')}`, 409);
  }

  try {
    if (changed.length) {
      await StockMovement.insertMany(changed.map((entry) => ({
        menuItem: entry.item.menuItem,
        order: context.orderId || null,
        type: 'order_decrement',
        quantity: entry.item.quantity,
        beforeQuantity: entry.beforeQuantity,
        afterQuantity: entry.afterQuantity,
        reason: 'Stock reserved when order was accepted',
        performedBy: context.staffId || null
      })), { ordered: true });
    }
  } catch (err) {
    for (const entry of changed) {
      await MenuItem.updateOne({ _id: entry.item.menuItem }, { $inc: { stockQty: entry.item.quantity } });
    }
    throw err;
  }

  for (const entry of changed) {
    if (entry.afterQuantity <= 0) {
      await MenuItem.updateOne({ _id: entry.item.menuItem }, { $set: { isAvailable: false } });
      invalidateMenuCache();
      emitMenuAvailability({ itemId: String(entry.item.menuItem), isAvailable: false });
    }
  }
}

/** Restore stock after an accepted/preparing order is cancelled. */
export async function restoreStockForItems(items, context = {}) {
  const changed = [];
  for (const item of items) {
    if (!item.menuItem || !item.trackStock) continue;
    const after = await MenuItem.findOneAndUpdate(
      { _id: item.menuItem },
      { $inc: { stockQty: item.quantity } },
      { new: true }
    ).select('stockQty isAvailable').lean();
    if (!after) continue;
    changed.push({
      item,
      beforeQuantity: after.stockQty - item.quantity,
      afterQuantity: after.stockQty
    });
  }

  try {
    if (changed.length) {
      await StockMovement.insertMany(changed.map((entry) => ({
        menuItem: entry.item.menuItem,
        order: context.orderId || null,
        type: 'order_restore',
        quantity: entry.item.quantity,
        beforeQuantity: entry.beforeQuantity,
        afterQuantity: entry.afterQuantity,
        reason: context.reason || 'Stock restored after order cancellation',
        performedBy: context.staffId || null
      })), { ordered: true });
    }
  } catch (err) {
    for (const entry of changed) {
      await MenuItem.updateOne({ _id: entry.item.menuItem, stockQty: { $gte: entry.item.quantity } }, { $inc: { stockQty: -entry.item.quantity } });
    }
    throw err;
  }

  for (const entry of changed) {
    if (entry.afterQuantity > 0) {
      await MenuItem.updateOne({ _id: entry.item.menuItem }, { $set: { isAvailable: true } });
    }
    invalidateMenuCache();
    emitMenuAvailability({ itemId: String(entry.item.menuItem), isAvailable: entry.afterQuantity > 0 });
  }
}

/** Manual availability toggle (chef/manager). Returns the updated item. */
export async function setItemAvailability(itemId, isAvailable) {
  const item = await MenuItem.findByIdAndUpdate(
    itemId,
    { $set: { isAvailable } },
    { new: true }
  ).lean();
  if (!item) throw new AppError('ITEM_NOT_FOUND', 'Menu item not found', 404);
  invalidateMenuCache();
  emitMenuAvailability({ itemId, isAvailable });
  return item;
}
