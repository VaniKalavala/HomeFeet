const mongoose = require('mongoose');

// A builder paid (contact-reveal credit or active membership) to see the
// mobile number of a buyer who enquired through another project's marketing
// leads (routes/leadBuyers.js). One row per builder + buyer mobile.
const leadBuyerUnlockSchema = new mongoose.Schema({
  builderUserId: { type: String, required: true, index: true },
  phone: { type: String, required: true },
  via: { type: String, default: '' },          // subscription | buyer_credit
  unlockedAt: { type: Date, default: Date.now }
});
leadBuyerUnlockSchema.index({ builderUserId: 1, phone: 1 }, { unique: true });

module.exports = mongoose.model('LeadBuyerUnlock', leadBuyerUnlockSchema);
