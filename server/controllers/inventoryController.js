import mongoose from 'mongoose';
import { nanoid } from 'nanoid';
import { Ingredient } from '../models/Ingredient.js';
import { IngredientMovement } from '../models/IngredientMovement.js';
import { Supplier } from '../models/Supplier.js';
import { PurchaseOrder } from '../models/PurchaseOrder.js';
import { MenuItem } from '../models/MenuItem.js';
import { audit } from '../models/AuditLog.js';
import { AppError } from '../utils/AppError.js';
import { asyncWrap } from '../utils/asyncWrap.js';

const send = (res, data, status = 200) => res.status(status).json({ ok: true, data });
const idOk = id => mongoose.isValidObjectId(id);
export const listIngredients = asyncWrap(async (_req,res) => send(res, await Ingredient.find().sort({name:1}).lean()));
export const createIngredient = asyncWrap(async (req,res) => {
  const tx = await mongoose.startSession();
  let row;
  try {
    await tx.withTransaction(async () => {
      const created = await Ingredient.create([req.body], { session: tx });
      row = created[0];
      if (row.currentStock > 0) {
        await IngredientMovement.create([{
          ingredient: row._id, type: 'opening', quantity: row.currentStock,
          beforeQuantity: 0, afterQuantity: row.currentStock,
          unitCost: row.averageUnitCost, reason: 'Opening balance', performedBy: req.staff.id
        }], { session: tx });
      }
    });
  } finally {
    await tx.endSession();
  }
  await audit(req.staff,'ingredient.create','Ingredient',row._id,null,req.body);
  send(res,row,201);
});
export const updateIngredient = asyncWrap(async (req,res) => {
  const row = await Ingredient.findByIdAndUpdate(req.params.id,req.body,{new:true,runValidators:true});
  if (!row) throw new AppError('INGREDIENT_NOT_FOUND','Ingredient not found',404);
  await audit(req.staff,'ingredient.update','Ingredient',row._id,null,req.body);
  send(res,row);
});
export const adjustStock = asyncWrap(async (req,res) => {
  const tx = await mongoose.startSession();
  let row, before, after;
  try {
    await tx.withTransaction(async () => {
      // Read and write inside one transaction so concurrent adjustments cannot
      // silently overwrite one another with a stale balance.
      row = await Ingredient.findById(req.params.id).session(tx);
      if (!row) throw new AppError('INGREDIENT_NOT_FOUND','Ingredient not found',404);
      before = row.currentStock;
      after = req.body.mode === 'set'
        ? req.body.quantity
        : before + (req.body.mode === 'add' ? req.body.quantity : -req.body.quantity);
      if (after < 0) throw new AppError('INSUFFICIENT_STOCK','Adjustment would make stock negative',409);
      if (after === before) return;
      row.currentStock = after;
      await row.save({ session: tx });
      await IngredientMovement.create([{
        ingredient: row._id, type: 'adjustment', quantity: Math.abs(after - before),
        beforeQuantity: before, afterQuantity: after, reason: req.body.reason,
        performedBy: req.staff.id
      }], { session: tx });
    });
  } finally {
    await tx.endSession();
  }
  if (after !== before) {
    await audit(req.staff,'ingredient.adjust','Ingredient',row._id,{currentStock:before},{currentStock:after,reason:req.body.reason});
  }
  send(res,row);
});
export const recordWastage = asyncWrap(async (req,res) => {
  const tx = await mongoose.startSession();
  let row, before, after;
  try {
    await tx.withTransaction(async () => {
      row = await Ingredient.findById(req.params.id).session(tx);
      if (!row) throw new AppError('INGREDIENT_NOT_FOUND','Ingredient not found',404);
      before = row.currentStock;
      if (before < req.body.quantity) throw new AppError('INSUFFICIENT_STOCK','Wastage exceeds available stock',409);
      after = before - req.body.quantity;
      row.currentStock = after;
      await row.save({ session: tx });
      await IngredientMovement.create([{
        ingredient: row._id, type: 'wastage', quantity: req.body.quantity,
        beforeQuantity: before, afterQuantity: after, reason: req.body.reason,
        performedBy: req.staff.id
      }], { session: tx });
    });
  } finally {
    await tx.endSession();
  }
  await audit(req.staff,'ingredient.wastage','Ingredient',row._id,{currentStock:before},{currentStock:after,reason:req.body.reason});
  send(res,row);
});
export const movements = asyncWrap(async (req,res) => {
  const filter={}; if(req.query.ingredient){if(!idOk(req.query.ingredient)) throw new AppError('INVALID_ID','Invalid ingredient ID',400);filter.ingredient=req.query.ingredient;}
  const limit=Math.min(Math.max(Number(req.query.limit)||100,1),500);
  send(res,await IngredientMovement.find(filter).sort({createdAt:-1}).limit(limit).populate('ingredient','name unit').populate('performedBy','name').lean());
});
export const lowStock = asyncWrap(async (_req,res) => send(res,await Ingredient.find({isActive:true,$expr:{$lte:['$currentStock','$reorderLevel']}}).sort({currentStock:1}).lean()));
export const listSuppliers = asyncWrap(async (_req,res) => send(res,await Supplier.find().sort({name:1}).lean()));
export const createSupplier = asyncWrap(async (req,res) => { const row=await Supplier.create(req.body); await audit(req.staff,'supplier.create','Supplier',row._id,null,{name:row.name}); send(res,row,201); });
export const updateSupplier = asyncWrap(async (req,res) => {
 const row=await Supplier.findByIdAndUpdate(req.params.id,req.body,{new:true,runValidators:true});
 if(!row) throw new AppError('SUPPLIER_NOT_FOUND','Supplier not found',404); await audit(req.staff,'supplier.update','Supplier',row._id,null,req.body); send(res,row);
});
export const listPurchases = asyncWrap(async (_req,res) => send(res,await PurchaseOrder.find().sort({createdAt:-1}).limit(200).populate('supplier','name').populate('lines.ingredient','name unit').lean()));
export const createPurchase = asyncWrap(async (req,res) => {
 const supplier=await Supplier.findById(req.body.supplier); if(!supplier) throw new AppError('SUPPLIER_NOT_FOUND','Supplier not found',404); if(!supplier.isActive) throw new AppError('SUPPLIER_INACTIVE','This supplier is inactive and cannot be used for new purchases',409);
 const purchase=await PurchaseOrder.create({purchaseNumber:'PO-'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+nanoid(5).toUpperCase(),supplier:supplier._id,lines:req.body.lines,notes:req.body.notes||'',createdBy:req.staff.id});
 await audit(req.staff,'purchase.create','PurchaseOrder',purchase._id,null,{purchaseNumber:purchase.purchaseNumber});
 send(res,purchase,201);
});
export const receivePurchase = asyncWrap(async (req,res) => {
 const tx=await mongoose.startSession(); let result;
 try { await tx.withTransaction(async()=>{
   const po=await PurchaseOrder.findOne({_id:req.params.id,status:{$in:['ordered','part_received']}}).session(tx);
   if(!po) throw new AppError('PURCHASE_NOT_RECEIVABLE','Purchase order not found or already closed',409);
   if(po.receiptKeys.includes(req.body.idempotencyKey)) throw new AppError('DUPLICATE_RECEIPT','This receipt was already processed',409);
   for(const received of req.body.lines){
     const line=po.lines.find(x=>String(x.ingredient)===received.ingredient);
     if(!line) throw new AppError('PURCHASE_LINE_NOT_FOUND','Ingredient is not on this purchase order',400);
     const remaining=line.quantity-line.receivedQuantity;
     if(received.quantity>remaining) throw new AppError('RECEIVE_EXCEEDS_ORDER','Received quantity exceeds outstanding quantity',409);
     const ingredient=await Ingredient.findById(line.ingredient).session(tx);
     if(!ingredient) throw new AppError('INGREDIENT_NOT_FOUND','Ingredient not found',404);
     const before=ingredient.currentStock, after=before+received.quantity;
     const oldValue=before*ingredient.averageUnitCost, newValue=received.quantity*line.unitCost;
     ingredient.currentStock=after;
     ingredient.averageUnitCost=after>0?(oldValue+newValue)/after:line.unitCost;
     await ingredient.save({session:tx});
     await IngredientMovement.create([{ingredient:ingredient._id,type:'purchase',quantity:received.quantity,beforeQuantity:before,afterQuantity:after,unitCost:line.unitCost,reference:po.purchaseNumber,reason:'Goods received',performedBy:req.staff.id}],{session:tx});
     line.receivedQuantity+=received.quantity;
   }
   po.receiptKeys.push(req.body.idempotencyKey);
   const all=po.lines.every(x=>x.receivedQuantity>=x.quantity);
   po.status=all?'received':'part_received'; if(all)po.receivedAt=new Date(); await po.save({session:tx}); result=po;
 }); } finally { await tx.endSession(); }
 await audit(req.staff,'purchase.receive','PurchaseOrder',result._id,null,{status:result.status});
 send(res,result);
});
export const saveRecipe = asyncWrap(async (req,res) => {
 const item=await MenuItem.findById(req.params.menuItemId); if(!item) throw new AppError('ITEM_NOT_FOUND','Menu item not found',404);
 const ids=req.body.ingredients.map(x=>x.ingredient);
 const found=await Ingredient.countDocuments({_id:{$in:ids},isActive:true});
 if(found!==ids.length) throw new AppError('INGREDIENT_NOT_FOUND','One or more ingredients are invalid or inactive',400);
 item.recipeIngredients=req.body.ingredients; await item.save();
 await audit(req.staff,'recipe.update','MenuItem',item._id,null,{ingredientCount:ids.length});
 send(res,{menuItemId:item._id,recipeIngredients:item.recipeIngredients});
});
export const recipeList = asyncWrap(async (_req,res) => send(res,await MenuItem.find({'recipeIngredients.0':{$exists:true}}).select('name recipeIngredients').populate('recipeIngredients.ingredient','name unit currentStock').lean()));
export const stocktake = asyncWrap(async (req,res) => {
 const tx=await mongoose.startSession(); const output=[];
 try { await tx.withTransaction(async()=>{
  output.length = 0; // withTransaction may retry its callback after transient errors.
  for(const entry of req.body.entries){
   const row=await Ingredient.findById(entry.ingredient).session(tx);
   if(!row) throw new AppError('INGREDIENT_NOT_FOUND','Ingredient not found',404);
   const before=row.currentStock,after=entry.counted;
   row.currentStock=after; await row.save({session:tx});
   if(before!==after) await IngredientMovement.create([{ingredient:row._id,type:'stocktake',quantity:Math.abs(after-before),beforeQuantity:before,afterQuantity:after,reason:req.body.reason,performedBy:req.staff.id}],{session:tx});
   output.push({ingredient:row.name,before,after,difference:after-before});
  }
 }); } finally { await tx.endSession(); }
 await audit(req.staff,'inventory.stocktake','Ingredient',null,null,{entries:output.length,reason:req.body.reason});
 send(res,output);
});
