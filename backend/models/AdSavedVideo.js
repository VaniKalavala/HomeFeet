const mongoose = require('mongoose');

// AD Video Maker: the builder's previous video (one per builder), kept in their
// account so it can be opened again on any device ("Previous videos" in Create With
// AI Director). meta is the editor's saved state (clips, text, script, scenes,
// settings); files are its photos, clips, logos and voice pieces in the private
// GridFS bucket "adSavedVideos" (only the owner can download them).
const adSavedVideoSchema = new mongoose.Schema({
  userId: { type: String, required: true, unique: true },
  key: { type: String, default: '' }, // the editor's id for this video (same on the device copy)
  title: { type: String, default: '', maxlength: 80 },
  thumb: { type: String, default: '' }, // small JPEG data URL
  clips: { type: Number, default: 0 },
  seconds: { type: Number, default: 0 },
  meta: { type: mongoose.Schema.Types.Mixed, default: null },
  files: [{ _id: false, id: String, fileId: String, size: Number, type: { type: String } }], // type spelled out: a bare "type" key means the field type to Mongoose
  size: { type: Number, default: 0 },
  savedAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('AdSavedVideo', adSavedVideoSchema);
