// A builder team's automation switches (Dashboard > Team).
const mongoose = require('mongoose');

const teamSettingsSchema = new mongoose.Schema({
  builderUserId: { type: String, required: true, unique: true },
  // New Marketing Leads are shared out among the project's telecallers.
  roundRobin: { type: Boolean, default: true },
  // Only leads that arrive after this (so old leads are not re-shared).
  roundRobinSince: { type: Date, default: Date.now },
  // A lead moved to Site Visit goes to the project's Site Executive.
  autoHandover: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.models.TeamSettings || mongoose.model('TeamSettings', teamSettingsSchema);
