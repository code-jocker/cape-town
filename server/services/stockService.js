import mongoose from 'mongoose';
import { MenuItem } from '../models/MenuItem.js';
import { Ingredient } from '../models/Ingredient.js';
import { IngredientMovement } from '../models/IngredientMovement.js';
import { StockMovement } from '../models/StockMovement.js';
import { invalidateMenuCache } from '../middleware/cache.js';
import { emitMenuAvailability } from '../sockets/emitter.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

/**
 * Decrement stock and write its audit ledger in the same transaction.
 * A stock shortage or ledger failure rolls back every item in the order.
 */
export async function decrementStockForItems(items, context = {}) {
  const tracked = items.filter((it) => it.menuItem && it.trackStock);
  if (!tracked.length && !items.some((it) => (it.recipeIngredients || []).length)) return;

  const ownsSession = !context.dbSession;
  const tx = context.dbSession || await mongoose.startSession();
  const changed = [];
  try {
    const work = async () => {
      changed.length = 0;
      const failed = [];
      for (const item of tracked) {
        const after = await MenuItem.findOneAndUpdate(
          { _id: item.menuItem, stockQty: { $gte: item.quantity } },
          { $inc: { stockQty: -item.quantity } },
          { new: true, session: tx }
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
        throw new AppError('OUT_OF_STOCK', `Not enough stock for: ${failed.join(', ')}`, 409);
      }

      const recipeTotals = new Map();
      for (const item of items) {
        for (const recipe of item.recipeIngredients || []) {
          const key = String(recipe.ingredient);
          const current = recipeTotals.get(key) || { ingredient: recipe.ingredient, quantity: 0 };
          current.quantity += recipe.quantity * item.quantity;
          recipeTotals.set(key, current);
        }
      }
      for (const entry of recipeTotals.values()) {
        const ingredient = await Ingredient.findOneAndUpdate(
          { _id: entry.ingredient, currentStock: { $gte: entry.quantity }, isActive: true },
          { $inc: { currentStock: -entry.quantity } },
          { new: true, session: tx }
        ).select('currentStock averageUnitCost').lean();
        if (!ingredient) throw new AppError('INGREDIENT_OUT_OF_STOCK', 'Insufficient ingredient stock to accept this order', 409);
        await IngredientMovement.create([{
          ingredient: entry.ingredient, type: 'recipe_consumption', quantity: entry.quantity,
          beforeQuantity: ingredient.currentStock + entry.quantity, afterQuantity: ingredient.currentStock,
          unitCost: ingredient.averageUnitCost, reference: String(context.orderId || ''),
          reason: 'Recipe ingredients consumed when order was accepted', performedBy: context.staffId || null
        }], { session: tx });
      }

      await StockMovement.insertMany(changed.map((entry) => ({
        menuItem: entry.item.menuItem,
        order: context.orderId || null,
        type: 'order_decrement',
        quantity: entry.item.quantity,
        beforeQuantity: entry.beforeQuantity,
        afterQuantity: entry.afterQuantity,
        reason: 'Stock reserved when order was accepted',
        performedBy: context.staffId || null
      })), { session: tx, ordered: true });
    };
    if (ownsSession) await tx.withTransaction(work);
    else await work();
  } finally {
    if (ownsSession) await tx.endSession();
  }

  // Availability/cache events are published only after a locally-owned transaction commits.
  if (ownsSession) for (const entry of changed) {
    if (entry.afterQuantity <= 0) {
      try {
        await MenuItem.updateOne({ _id: entry.item.menuItem }, { $set: { isAvailable: false } });
      } catch (err) {
        logger.warn({ err, itemId: String(entry.item.menuItem) }, 'Could not refresh menu availability after stock decrement');
      }
      invalidateMenuCache();
      emitMenuAvailability({ itemId: String(entry.item.menuItem), isAvailable: false });
    }
  }
}

/** Restore stock and record the reversal atomically after order cancellation. */
export async function restoreStockForItems(items, context = {}) {
  const tracked = items.filter((it) => it.menuItem && it.trackStock);
  if (!tracked.length && !items.some((it) => (it.recipeIngredients || []).length)) return;

  const ownsSession = !context.dbSession;
  const tx = context.dbSession || await mongoose.startSession();
  const changed = [];
  try {
    const work = async () => {
      changed.length = 0;
      for (const item of tracked) {
        const after = await MenuItem.findOneAndUpdate(
          { _id: item.menuItem },
          { $inc: { stockQty: item.quantity } },
          { new: true, session: tx }
        ).select('stockQty isAvailable').lean();
        if (!after) continue;
        changed.push({
          item,
          beforeQuantity: after.stockQty - item.quantity,
          afterQuantity: after.stockQty
        });
      }

      const recipeTotals = new Map();
      for (const item of items) {
        for (const recipe of item.recipeIngredients || []) {
          const key = String(recipe.ingredient);
          const current = recipeTotals.get(key) || { ingredient: recipe.ingredient, quantity: 0 };
          current.quantity += recipe.quantity * item.quantity;
          recipeTotals.set(key, current);
        }
      }
      for (const entry of recipeTotals.values()) {
        const ingredient = await Ingredient.findByIdAndUpdate(entry.ingredient,
          { $inc: { currentStock: entry.quantity } }, { new: true, session: tx }).select('currentStock averageUnitCost').lean();
        if (!ingredient) continue;
        await IngredientMovement.create([{
          ingredient: entry.ingredient, type: 'recipe_restore', quantity: entry.quantity,
          beforeQuantity: ingredient.currentStock - entry.quantity, afterQuantity: ingredient.currentStock,
          unitCost: ingredient.averageUnitCost, reference: String(context.orderId || ''),
          reason: context.reason || 'Recipe ingredients restored after order cancellation', performedBy: context.staffId || null
        }], { session: tx });
      }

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
        })), { session: tx, ordered: true });
      }
    };
    if (ownsSession) await tx.withTransaction(work);
    else await work();
  } finally {
    if (ownsSession) await tx.endSession();
  }

  if (ownsSession) for (const entry of changed) {
    if (entry.afterQuantity > 0) {
      try {
        await MenuItem.updateOne({ _id: entry.item.menuItem }, { $set: { isAvailable: true } });
      } catch (err) {
        logger.warn({ err, itemId: String(entry.item.menuItem) }, 'Could not refresh menu availability after stock restoration');
      }
    }
    invalidateMenuCache();
    emitMenuAvailability({ itemId: String(entry.item.menuItem), isAvailable: entry.afterQuantity > 0 });
  }
}

/** Publish derived menu availability after an order stock transaction commits. */
export async function publishStockAvailability(items) {
  const ids = [...new Set(items
    .filter((item) => item.menuItem && item.trackStock)
    .map((item) => String(item.menuItem)))];
  if (!ids.length) return;

  const rows = await MenuItem.find({ _id: { $in: ids } }).select('_id stockQty isAvailable').lean();
  let changed = false;
  for (const row of rows) {
    const isAvailable = row.stockQty > 0;
    if (row.isAvailable === isAvailable) continue;
    await MenuItem.updateOne({ _id: row._id }, { $set: { isAvailable } });
    emitMenuAvailability({ itemId: String(row._id), isAvailable });
    changed = true;
  }
  if (changed) invalidateMenuCache();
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
