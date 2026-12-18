const mongoose = require('mongoose');

// One row per site visit (a browser session), for the admin's Site Visits list.
// Rows are removed automatically after 180 days.
const siteVisitSchema = new mongoose.Schema({
  ip: { type: String, default: '' },
  city: { type: String, default: '' },
  region: { type: String, default: '' },
  country: { type: String, default: '' },
  located: { type: Boolean, default: false },
  path: { type: String, default: '' },
  source: { type: String, default: '' },
  referrer: { type: String, default: '' },
  device: { type: String, default: '' },
  userAgent: { type: String, default: '' },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  visitedAt: { type: Date, default: Date.now }
});
siteVisitSchema.index({ visitedAt: -1 });
siteVisitSchema.index({ visitedAt: 1 }, { expireAfterSeconds: 180 * 24 * 3600, name: 'expire_180d' });

module.exports = mongoose.model('SiteVisit', siteVisitSchema);
