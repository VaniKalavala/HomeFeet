// A builder/owner's own Facebook Page, shared with HomeFeet's business
// portfolio (as a partner), so their HomeFeet-run ads and lead forms show
// the builder's name and logo instead of HomeFeet's.
//
// status:
//   pending            - saved, not checked yet
//   not_shared         - HomeFeet cannot see the Page yet (builder must share it)
//   needs_assign       - shared with HomeFeet, but HomeFeet still has to assign
//                        it to its system user (admin step)
//   missing_permission - HomeFeet can see it but may not create ads on it
//   shared             - ready: new campaigns run under this Page
const mongoose = require('mongoose');

const builderFbPageSchema = new mongoose.Schema({
  userId: { type: String, required: true, unique: true },
  input: { type: String, default: '' },          // what the builder pasted (link, id or username)
  pageId: { type: String, default: '' },
  name: { type: String, default: '' },
  link: { type: String, default: '' },
  pictureUrl: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'not_shared', 'needs_assign', 'missing_permission', 'shared'], default: 'pending' },
  message: { type: String, default: '' },        // why, in plain words
  leadsOk: { type: Boolean, default: false },    // HomeFeet receives this Page's form entries
  leadsError: { type: String, default: '' },
  leadTerms: { type: String, enum: ['accepted', 'not_accepted', 'unknown'], default: 'unknown' }, // Facebook's Lead Ads terms
  useForAds: { type: Boolean, default: true },   // builder can switch back to the HomeFeet Page
  checkedAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.models.BuilderFbPage || mongoose.model('BuilderFbPage', builderFbPageSchema);
