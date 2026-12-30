const mongoose = require('mongoose');

// Reference banner/brochure images the admin uploads for inspiration in the
// Banner & Brochure Studio. These are plain images (not editable templates) —
// builders browse them and recreate the look with their own photos/background.
const creativeReferenceSchema = new mongoose.Schema({
  kind: { type: String, enum: ['banner', 'brochure'], default: 'banner' },
  title: { type: String, default: '', maxlength: 80 },
  note: { type: String, default: '', maxlength: 200 },
  url: { type: String, required: true },
  fileId: { type: String, required: true },
  active: { type: Boolean, default: true },
  order: { type: Number, default: 0 },
  uploadedBy: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.models.CreativeReference || mongoose.model('CreativeReference', creativeReferenceSchema);
