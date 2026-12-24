const mongoose = require('mongoose');

// Videos a builder made in the AD Video Maker and saved for Ad Campaigns
// ("My AD videos" in the Promote form). The file itself is an ad upload in GridFS.
const adMyVideoSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  title: { type: String, default: '', maxlength: 80 },
  url: { type: String, required: true },
  fileId: { type: String, required: true },
  seconds: { type: Number, default: 0 },
  size: { type: Number, default: 0 },
  thumb: { type: String, default: '' }, // small JPEG data URL (first frame)
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('AdMyVideo', adMyVideoSchema);
