import mongoose from 'mongoose';

const { Schema } = mongoose;

const stockMovementSchema = new Schema({
  menuItem: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true, index: true },
  order: { type: Schema.Types.ObjectId, ref: 'Order', default: null, index: true },
  type: {
    type: String,
    enum: ['order_decrement', 'order_restore', 'manual_adjustment', 'purchase_receive', 'wastage', 'opening_balance'],
    required: true
  },
  quantity: { type: Number, required: true, min: 1 },
  beforeQuantity: { type: Number, required: true, min: 0 },
  afterQuantity: { type: Number, required: true, min: 0 },
  reason: { type: String, maxlength: 300, default: '' },
  performedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

stockMovementSchema.index({ menuItem: 1, createdAt: -1 });
stockMovementSchema.index({ createdAt: -1 });

export const StockMovement = mongoose.model('StockMovement', stockMovementSchema);
