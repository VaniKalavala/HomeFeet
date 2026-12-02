// Every WhatsApp message between HomeFeet, a project's marketing leads
// (customers) and the project's builder/owner - shown per project in the
// Admin Panel as "WhatsApp conversations".
const mongoose = require('mongoose');

const leadMessageSchema = new mongoose.Schema({
  propertyId: { type: String, default: '', index: true },
  leadId: { type: String, default: '' },
  // customer = a marketing lead; builder = the project's builder/owner number
  party: { type: String, enum: ['customer', 'builder', 'unknown'], default: 'customer' },
  // out = sent by HomeFeet; in = received
  direction: { type: String, enum: ['in', 'out'], required: true },
  // welcome | reminder | reply_alert | reply | button
  kind: { type: String, default: '' },
  phone: { type: String, default: '' },
  name: { type: String, default: '' },
  text: { type: String, default: '' },
  messageId: { type: String, default: '', index: true },
  // reply-to message id (incoming), when the person replied to one of ours
  contextId: { type: String, default: '' },
  status: { type: String, default: '' },
  error: { type: String, default: '' },
  at: { type: Date, default: Date.now, index: true }
});

module.exports = mongoose.models.LeadMessage || mongoose.model('LeadMessage', leadMessageSchema);
