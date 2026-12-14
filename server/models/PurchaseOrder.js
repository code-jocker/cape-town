import mongoose from 'mongoose';
const { Schema } = mongoose;
const lineSchema = new Schema({
  ingredient: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
  quantity: { type: Number, min: 0.000001, required: true },
  unitCost: { type: Number, min: 0, required: true },
  receivedQuantity: { type: Number, min: 0, default: 0 }
}, { _id: false });
const purchaseSchema = new Schema({
  purchaseNumber: { type: String, required: true, unique: true },
  supplier: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
  status: { type: String, enum: ['draft','ordered','part_received','received','cancelled'], default: 'ordered' },
  lines: { type: [lineSchema], validate: v => v.length > 0 },
  notes: { type: String, maxlength: 500, default: '' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  receivedAt: { type: Date, default: null },
  receiptKeys: { type: [String], default: [] }
}, { timestamps: true });
purchaseSchema.index({ status: 1, createdAt: -1 });
export const PurchaseOrder = mongoose.model('PurchaseOrder', purchaseSchema);
