const mongoose = require('mongoose');

// One row per visitor (hashed IP, never the IP itself) ever seen on the site,
// for the footer's "Total Unique Visitors".
const visitorIpSchema = new mongoose.Schema({
  hash: { type: String, required: true, unique: true },
  firstSeen: { type: Date, default: Date.now }
});

module.exports = mongoose.model('VisitorIp', visitorIpSchema);
