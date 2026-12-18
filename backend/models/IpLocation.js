const mongoose = require('mongoose');

// City / region / country found for an IP address, so each IP is looked up
// only once. Refreshed after 30 days (IPs move between places over time).
const ipLocationSchema = new mongoose.Schema({
  ip: { type: String, required: true, unique: true },
  city: { type: String, default: '' },
  region: { type: String, default: '' },
  country: { type: String, default: '' },
  found: { type: Boolean, default: false },
  lookedUpAt: { type: Date, default: Date.now }
});
ipLocationSchema.index({ lookedUpAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

module.exports = mongoose.model('IpLocation', ipLocationSchema);
