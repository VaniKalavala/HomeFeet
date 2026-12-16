// A builder buying AI calling minutes online (Razorpay). 1 unit = 1 minute.
const mongoose = require('mongoose');

const aiMinutePurchaseSchema = new mongoose.Schema({
  builderUserId: { type: String, required: true, index: true },
  boughtBy: { type: String, default: '' },          // user id of who paid (builder or team admin)
  units: { type: Number, required: true },
  rate: { type: Number, required: true },           // INR per unit, before GST
  base: { type: Number, required: true },           // units x rate (INR)
  gstPercent: { type: Number, required: true },
  gst: { type: Number, required: true },            // INR
  total: { type: Number, required: true },          // INR, charged
  orderId: { type: String, required: true, unique: true },
  paymentId: { type: String, default: '' },
  status: { type: String, enum: ['created', 'paid'], default: 'created', index: true },
  paidAt: { type: Date, default: null },
  refunded: { type: Number, default: 0 }             // INR given back (HomeFeet balance refund)
}, { timestamps: true });

module.exports = mongoose.models.AiMinutePurchase || mongoose.model('AiMinutePurchase', aiMinutePurchaseSchema);
