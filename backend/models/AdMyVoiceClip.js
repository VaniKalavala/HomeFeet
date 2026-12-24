const mongoose = require('mongoose');

// A builder's own voice library in the AD Video Maker ("My voice library"):
// voice pieces they saved (e.g. the sound of their own video) to use again in
// later videos. The audio is a WAV file in GridFS (propertyUploads).
const adMyVoiceClipSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  title: { type: String, default: '', maxlength: 80 },
  url: { type: String, required: true },
  fileId: { type: String, required: true },
  seconds: { type: Number, default: 0 },
  size: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('AdMyVoiceClip', adMyVoiceClipSchema);
