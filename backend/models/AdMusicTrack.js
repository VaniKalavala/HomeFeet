const mongoose = require('mongoose');

// Background music the admin uploads for the AD Video Maker (on top of the
// built-in tracks, which are generated in the browser).
const adMusicTrackSchema = new mongoose.Schema({
  title: { type: String, required: true, maxlength: 80 },
  mood: { type: String, default: '', maxlength: 40 },
  url: { type: String, required: true },
  fileId: { type: String, required: true },
  size: { type: Number, default: 0 },
  uploadedBy: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('AdMusicTrack', adMusicTrackSchema);
