import mongoose from 'mongoose';
const { Schema } = mongoose;
const movementSchema = new Schema({
  ingredient: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true, index: true },
  type: { type: String, enum: ['opening','purchase','adjustment','wastage','recipe_consumption','recipe_restore','stocktake'], required: true },
  quantity: { type: Number, required: true, min: 0.000001 },
  beforeQuantity: { type: Number, required: true, min: 0 },
  afterQuantity: { type: Number, required: true, min: 0 },
  unitCost: { type: Number, min: 0, default: 0 },
  reference: { type: String, maxlength: 100, default: '' },
  reason: { type: String, maxlength: 300, default: '' },
  performedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });
movementSchema.index({ ingredient: 1, createdAt: -1 });
export const IngredientMovement = mongoose.model('IngredientMovement', movementSchema);
