// HomeFeet balance (lib/balance.js): money the builder added (top-ups),
// services HomeFeet charged by hand (design / voice-over), dues settled out of
// a refund, and refund requests (approved by admin, paid through Razorpay).
const mongoose = require('mongoose');

const balanceEntrySchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },          // the builder / owner account
  kind: { type: String, enum: ['topup', 'charge', 'settlement', 'refund'], required: true },
  service: { type: String, default: '' },                         // charge: design | voiceover | other
  amount: { type: Number, required: true },                       // INR (refund: amount asked / paid)
  note: { type: String, default: '' },
  by: { type: String, default: '' },
  // topup: created | paid · refund: requested | paid | partial | rejected · others: done
  status: { type: String, default: 'done', index: true },
  orderId: { type: String, default: '' },
  paymentId: { type: String, default: '' },
  refunded: { type: Number, default: 0 },                         // topup: INR given back from it
  refund: {
    requestedAt: Date,
    decidedAt: Date,
    decidedBy: String,
    reason: String,
    snapshot: { type: mongoose.Schema.Types.Mixed, default: null }, // statement when asked
    parts: { type: [{ _id: false, source: String, label: String, paymentId: String, amount: Number, refundId: String, error: String, at: Date }], default: [] }
  }
}, { timestamps: true });

module.exports = mongoose.models.BalanceEntry || mongoose.model('BalanceEntry', balanceEntrySchema);
