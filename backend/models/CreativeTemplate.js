const mongoose = require('mongoose');

// Banner / brochure templates the admin builds for the Banner & Brochure Studio.
// `pages` holds the layer layout (fractional positions) as plain JSON, rendered
// in the browser; background images live in GridFS and are referenced by URL.
const creativeTemplateSchema = new mongoose.Schema({
  kind: { type: String, enum: ['banner', 'brochure'], required: true },
  name: { type: String, required: true, maxlength: 80 },
  category: { type: String, default: '', maxlength: 40 },
  theme: { type: String, default: 'teal', maxlength: 30 },
  pages: { type: mongoose.Schema.Types.Mixed, default: [] },
  active: { type: Boolean, default: true },
  order: { type: Number, default: 0 },
  uploadedBy: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.models.CreativeTemplate || mongoose.model('CreativeTemplate', creativeTemplateSchema);
