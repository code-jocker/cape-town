import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { StockMovement } from '../models/StockMovement.js';
import { audit } from '../models/AuditLog.js';
import { AppError } from '../utils/AppError.js';
import { asyncWrap } from '../utils/asyncWrap.js';
import { invalidateMenuCache } from '../middleware/cache.js';
import { setItemAvailability } from '../services/stockService.js';

/** GET /api/menu/items — staff view (includes unavailable + stock). */
export const listItems = asyncWrap(async (req, res) => {
  const filter = {};
  if (req.query.category) filter.category = req.query.category;
  const items = await MenuItem.find(filter)
    .sort({ sortOrder: 1, createdAt: 1 })
    .populate('category', 'name')
    .lean();
  res.json({ ok: true, data: items });
});

/** GET /api/menu/categories */
export const listCategories = asyncWrap(async (req, res) => {
  const categories = await Category.find().sort({ sortOrder: 1 }).lean();
  res.json({ ok: true, data: categories });
});

const touchMenu = () => invalidateMenuCache();

/** POST /api/menu/categories (manager) */
export const createCategory = asyncWrap(async (req, res) => {
  const cat = await Category.create(req.body);
  touchMenu();
  await audit(req.staff, 'category.create', 'Category', cat._id, null, req.body);
  res.status(201).json({ ok: true, data: cat });
});

/** PATCH /api/menu/categories/:id (manager) */
export const updateCategory = asyncWrap(async (req, res) => {
  const before = await Category.findById(req.params.id).lean();
  const cat = await Category.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
  if (!cat) throw new AppError('CATEGORY_NOT_FOUND', 'Category not found', 404);
  touchMenu();
  await audit(req.staff, 'category.update', 'Category', cat._id, before, req.body);
  res.json({ ok: true, data: cat });
});

/** DELETE /api/menu/categories/:id (manager) — blocked while items exist. */
export const deleteCategory = asyncWrap(async (req, res) => {
  const count = await MenuItem.countDocuments({ category: req.params.id });
  if (count > 0) {
    throw new AppError('CATEGORY_NOT_EMPTY', 'Move or delete the items in this category first', 409);
  }
  const cat = await Category.findByIdAndDelete(req.params.id);
  if (!cat) throw new AppError('CATEGORY_NOT_FOUND', 'Category not found', 404);
  touchMenu();
  await audit(req.staff, 'category.delete', 'Category', req.params.id, cat, null);
  res.json({ ok: true, data: null });
});

/** POST /api/menu/items (manager) */
export const createItem = asyncWrap(async (req, res) => {
  const requestedAvailable = req.body.isAvailable !== false;
  const isPaused = !requestedAvailable;
  const trackStock = Boolean(req.body.trackStock);
  const stockQty = Number(req.body.stockQty || 0);
  const item = await MenuItem.create({
    ...req.body,
    isPaused,
    isAvailable: !isPaused && (!trackStock || stockQty > 0)
  });
  if (item.trackStock && item.stockQty > 0) {
    try {
      await StockMovement.create({
        menuItem: item._id,
        type: 'opening_balance',
        quantity: item.stockQty,
        beforeQuantity: 0,
        afterQuantity: item.stockQty,
        reason: 'Opening stock when menu item was created',
        performedBy: req.staff.id
      });
    } catch (err) {
      await MenuItem.deleteOne({ _id: item._id });
      throw err;
    }
  }
  touchMenu();
  await audit(req.staff, 'item.create', 'MenuItem', item._id, null, req.body);
  res.status(201).json({ ok: true, data: item });
});

/** PATCH /api/menu/items/:id (manager) */
export const updateItem = asyncWrap(async (req, res) => {
  const before = await MenuItem.findById(req.params.id).lean();
  const changes = { ...req.body };
  if (before) {
    const legacyPause = before.isAvailable === false
      && (!before.trackStock || Number(before.stockQty || 0) > 0);
    const isPaused = Object.hasOwn(changes, 'isAvailable')
      ? changes.isAvailable === false
      : (before.isPaused ?? legacyPause);
    const trackStock = changes.trackStock ?? before.trackStock;
    const stockQty = changes.stockQty ?? before.stockQty;
    changes.isPaused = isPaused;
    changes.isAvailable = !isPaused && (!trackStock || Number(stockQty || 0) > 0);
  }
  const item = await MenuItem.findByIdAndUpdate(req.params.id, changes, { new: true, runValidators: true });
  if (!item) throw new AppError('ITEM_NOT_FOUND', 'Menu item not found', 404);
  if (before && item.trackStock && Number(before.stockQty || 0) !== Number(item.stockQty || 0)) {
    try {
      await StockMovement.create({
        menuItem: item._id,
        type: 'manual_adjustment',
        quantity: Math.abs(Number(item.stockQty || 0) - Number(before.stockQty || 0)),
        beforeQuantity: Number(before.stockQty || 0),
        afterQuantity: Number(item.stockQty || 0),
        reason: 'Manual stock count adjustment',
        performedBy: req.staff.id
      });
    } catch (err) {
      await MenuItem.updateOne({ _id: item._id, stockQty: item.stockQty }, { $set: { stockQty: before.stockQty } });
      throw err;
    }
  }
  touchMenu();
  await audit(req.staff, 'item.update', 'MenuItem', item._id, before, req.body);
  res.json({ ok: true, data: item });
});

/** DELETE /api/menu/items/:id (manager) */
export const deleteItem = asyncWrap(async (req, res) => {
  const item = await MenuItem.findByIdAndDelete(req.params.id);
  if (!item) throw new AppError('ITEM_NOT_FOUND', 'Menu item not found', 404);
  touchMenu();
  await audit(req.staff, 'item.delete', 'MenuItem', req.params.id, item, null);
  res.json({ ok: true, data: null });
});

/** PATCH /api/menu/items/:id/availability (chef, manager) — broadcast live. */
export const patchAvailability = asyncWrap(async (req, res) => {
  const item = await setItemAvailability(req.params.id, Boolean(req.body.isAvailable));
  await audit(req.staff, 'item.availability', 'MenuItem', req.params.id, null, { isAvailable: item.isAvailable });
  res.json({ ok: true, data: item });
});

/** POST /api/menu/reorder (manager) — { type: 'categories'|'items', ids: [...] } */
export const reorder = asyncWrap(async (req, res) => {
  const { type, ids } = req.body;
  const Model = type === 'categories' ? Category : MenuItem;
  const ops = ids.map((id, i) => ({
    updateOne: { filter: { _id: id }, update: { $set: { sortOrder: i + 1 } } }
  }));
  await Model.bulkWrite(ops);
  touchMenu();
  await audit(req.staff, `${type}.reorder`, type === 'categories' ? 'Category' : 'MenuItem', null, null, ids);
  res.json({ ok: true, data: null });
});


/** GET /api/menu/stock-movements — manager-only inventory audit history. */
export const listStockMovements = asyncWrap(async (req, res) => {
  const filter = {};
  if (req.query.menuItem) filter.menuItem = req.query.menuItem;
  if (req.query.type) filter.type = req.query.type;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
  const [rows, total] = await Promise.all([
    StockMovement.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('menuItem', 'name')
      .populate('order', 'orderNumber')
      .populate('performedBy', 'name')
      .lean(),
    StockMovement.countDocuments(filter)
  ]);
  res.json({ ok: true, data: { rows, page, limit, total, pages: Math.ceil(total / limit) } });
});
