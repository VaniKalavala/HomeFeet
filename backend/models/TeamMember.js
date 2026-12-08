// A builder's employee (Admin, Sales Manager, Telecaller, Site Executive).
// They log in with their own mobile number (OTP) and work on the builder's
// Marketing Leads and Direct Leads according to their role. One builder per
// mobile number.
const mongoose = require('mongoose');

const teamMemberSchema = new mongoose.Schema({
  builderUserId: { type: String, required: true, index: true },
  phone: { type: String, required: true },          // 10 digits
  name: { type: String, required: true },
  role: { type: String, enum: ['admin', 'sales_manager', 'telecaller', 'site_executive'], required: true },
  // Projects they work on; empty = all of the builder's projects.
  projectIds: { type: [String], default: [] },
  active: { type: Boolean, default: true },
  userId: { type: String, default: '' },             // their HomeFeet account, once they log in
  addedBy: { type: String, default: '' },
  lastSeenAt: { type: Date, default: null },
  // Round-robin / hand-over: who got an automatic lead longest ago gets the next.
  lastAutoAssignedAt: { type: Date, default: null }
}, { timestamps: true });

// One active builder per mobile number.
teamMemberSchema.index({ phone: 1 }, { unique: true, partialFilterExpression: { active: true } });

module.exports = mongoose.models.TeamMember || mongoose.model('TeamMember', teamMemberSchema);
