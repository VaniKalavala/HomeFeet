// One AI phone call attempt to a Marketing Lead (Sarvam instant outbound).
const mongoose = require('mongoose');

const aiCallSchema = new mongoose.Schema({
  // 'lead' = builder's Marketing Lead; 'outreach' = HomeFeet's intro call to a
  // builder contact (leadId = BuilderContact id, no builder / project).
  kind: { type: String, default: 'lead', index: true },
  leadId: { type: String, required: true, index: true },
  propertyId: { type: String, default: '', index: true },
  builderUserId: { type: String, default: '', index: true },
  attemptNo: { type: Number, default: 1 },
  requestedBy: { type: String, default: 'Auto' },      // Auto, or who clicked "Call with AI"
  language: { type: String, default: '' },
  phone: { type: String, default: '' },
  // calling -> connected | no_answer | busy | failed
  status: { type: String, default: 'calling', index: true },
  attemptId: { type: String, default: '', index: true }, // Sarvam's id
  interactionId: { type: String, default: '' },          // for recording / transcript
  failureReason: { type: String, default: '' },
  duration: { type: Number, default: 0 },                // seconds
  minutes: { type: Number, default: 0 },                 // billed (60-second pulses)
  outcome: { type: String, default: '' },                // site_visit | interested | callback | not_interested | wants_human | unknown
  summary: { type: String, default: '' },
  variables: { type: mongoose.Schema.Types.Mixed, default: null },
  transcript: { type: [{ _id: false, role: String, text: String }], default: [] },
  startedAt: { type: Date, default: Date.now },
  endedAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.models.AiCall || mongoose.model('AiCall', aiCallSchema);
