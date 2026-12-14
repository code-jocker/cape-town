import mongoose from 'mongoose';
const { Schema } = mongoose;
const supplierSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  contactName: { type: String, trim: true, maxlength: 120, default: '' },
  email: { type: String, trim: true, lowercase: true, maxlength: 160, default: '' },
  phone: { type: String, trim: true, maxlength: 40, default: '' },
  address: { type: String, trim: true, maxlength: 300, default: '' },
  notes: { type: String, maxlength: 500, default: '' },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });
supplierSchema.index({ name: 1 });
export const Supplier = mongoose.model('Supplier', supplierSchema);
