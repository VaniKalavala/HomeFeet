// A builder/owner's own Facebook or Google Ads account connected to HomeFeet
// (Phase 3). Tokens are stored encrypted (lib/adCrypto.js) and never sent to
// the browser.
const mongoose = require('mongoose');

const adConnectionSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  platform: { type: String, enum: ['meta', 'google'], required: true },
  // Who connected (for display): Facebook / Google account name
  accountName: { type: String, default: '' },
  tokenEnc: { type: String, default: '' },        // Meta long-lived user token / Google refresh token
  tokenExpiresAt: { type: Date, default: null },
  // Choices made after connecting
  adAccountId: { type: String, default: '' },     // Meta: act_123 / Google: customer id 1234567890
  adAccountName: { type: String, default: '' },
  pageId: { type: String, default: '' },          // Meta: Facebook Page for the ads + lead forms
  pageName: { type: String, default: '' },
  pageTokenEnc: { type: String, default: '' },
  instagramId: { type: String, default: '' },
  // Choices offered (filled on connect, picked in the dashboard)
  options: { type: mongoose.Schema.Types.Mixed, default: null },
  status: { type: String, enum: ['connected', 'needs_setup', 'expired', 'error'], default: 'needs_setup' },
  error: { type: String, default: '' }
}, { timestamps: true });

adConnectionSchema.index({ userId: 1, platform: 1 }, { unique: true });

module.exports = mongoose.models.AdConnection || mongoose.model('AdConnection', adConnectionSchema);
