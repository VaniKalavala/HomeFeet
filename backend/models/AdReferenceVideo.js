const mongoose = require('mongoose');

// Example ad videos the admin adds for the AD Video Maker. Builders pick one in
// "Create With AI Director" and the AI copies its style (from still frames the
// admin's browser took from the video when it was uploaded).
const adReferenceVideoSchema = new mongoose.Schema({
  title: { type: String, required: true, maxlength: 80 },
  notes: { type: String, default: '', maxlength: 400 },
  url: { type: String, required: true },
  fileId: { type: String, required: true },
  size: { type: Number, default: 0 },
  seconds: { type: Number, default: 0 },
  frames: { type: [String], default: [] }, // JPEG data URLs, in order (first one is the cover)
  // the style recipe Gemini wrote after watching the video (lib/adRefStyle.js)
  style: { type: mongoose.Schema.Types.Mixed, default: null },
  styleStatus: { type: String, default: '' }, // '', pending, ready, failed, none (no Gemini key)
  styleError: { type: String, default: '' },
  styleStartedAt: { type: Date, default: null }, // when the last read began (a read stuck longer than 10 min counts as stopped)
  uploadedBy: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('AdReferenceVideo', adReferenceVideoSchema);
