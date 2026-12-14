import mongoose from 'mongoose';
const { Schema } = mongoose;
const ingredientSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120, unique: true },
  sku: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  unit: { type: String, enum: ['g','kg','ml','l','each','portion'], required: true },
  currentStock: { type: Number, min: 0, default: 0 },
  reorderLevel: { type: Number, min: 0, default: 0 },
  averageUnitCost: { type: Number, min: 0, default: 0 },
  isActive: { type: Boolean, default: true },
  notes: { type: String, maxlength: 300, default: '' }
}, { timestamps: true });
ingredientSchema.index({ isActive: 1, name: 1 });
export const Ingredient = mongoose.model('Ingredient', ingredientSchema);
