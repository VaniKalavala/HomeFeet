// GST tax invoices (one per payment to HomeFeet) and credit notes (one per
// refunded payment part), numbered in sequence per financial year.
const mongoose = require('mongoose');

const party = { _id: false, name: String, company: String, gstin: String, address: String, stateCode: String, stateName: String, phone: String, email: String };
const taxDocumentSchema = new mongoose.Schema({
  type: { type: String, enum: ['invoice', 'credit_note'], required: true },
  number: { type: String, required: true, unique: true },
  fy: { type: String, required: true },                     // 2026-27
  date: { type: Date, required: true },
  userId: { type: String, required: true, index: true },
  // What it is for: plan | ads | ads_extension | ai | topup
  source: { _id: false, kind: String, paymentId: String, refId: String },
  sourceKey: { type: String, default: '' },                 // invoice: kind:paymentId · credit note: refund:payment:refundId
  seller: party,
  buyer: party,
  placeOfSupply: { _id: false, code: String, name: String },
  interState: { type: Boolean, default: false },
  lines: { type: [{ _id: false, description: String, sac: String, taxable: Number, rate: Number, cgst: Number, sgst: Number, igst: Number, amount: Number }], default: [] },
  totals: { _id: false, taxable: Number, cgst: Number, sgst: Number, igst: Number, gst: Number, total: Number },
  // Credit note: the invoice it reduces, and the refund it comes from.
  refInvoice: { _id: false, id: String, number: String, date: Date },
  refundEntryId: { type: String, default: '' },
  refundId: { type: String, default: '' }
}, { timestamps: true });
taxDocumentSchema.index({ sourceKey: 1 }, { unique: true, partialFilterExpression: { sourceKey: { $gt: '' } } });

module.exports = mongoose.models.TaxDocument || mongoose.model('TaxDocument', taxDocumentSchema);
