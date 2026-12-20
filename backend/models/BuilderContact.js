const mongoose = require('mongoose');

const builderContactSchema = new mongoose.Schema({
  city: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  companyName: {
    type: String,
    required: true,
    trim: true
  },
  contactPersonName: {
    type: String,
    default: '',
    trim: true
  },
  mobile: {
    type: String,
    default: '',
    trim: true,
    index: true
  },
  email: {
    type: String,
    default: '',
    trim: true
  },
  website: {
    type: String,
    default: '',
    trim: true
  },
  logoDataUrl: {
    type: String,
    default: ''
  },
  logoFileName: {
    type: String,
    default: '',
    trim: true
  },
  sourceNote: {
    type: String,
    default: 'Official or consented business contact',
    trim: true
  },
  isGenuineContact: {
    type: Boolean,
    default: true
  },
  dailyDigestEnabled: {
    type: Boolean,
    default: false
  },
  lastDigestSentAt: {
    type: Date,
    default: null
  },
  loginUserId: {
    type: String,
    default: '',
    index: true
  },
  loginCreatedAt: {
    type: Date,
    default: null
  },
  // How admin met this builder: 'social_media' or 'walk_in' (added by hand
  // in Builder Contacts -> Social Media / Walk-In). Facebook-ad leads below
  // count as social media too.
  contactSource: { type: String, default: '', index: true },
  // Area / office address, e.g. "Kokapet" (city is separate).
  location: { type: String, default: '', trim: true },
  addedBy: { type: String, default: '' },
  // Came from HomeFeet's own Facebook ad (lib/portalCampaigns.js).
  portalCampaignId: { type: String, default: '', index: true },
  portalCampaignName: { type: String, default: '' },
  adLeadAt: { type: Date, default: null },
  adAnswers: { type: [{ _id: false, label: String, value: String }], default: [] },
  adLeadIds: { type: [String], default: [], index: true },
  // HomeFeet portal WhatsApp campaign (lib/builderCampaign.js).
  campaignStatus: { type: String, default: '' },        // sent | failed
  campaignSentAt: { type: Date, default: null },
  campaignMessageId: { type: String, default: '', index: true },
  campaignError: { type: String, default: '' },
  campaignDelivery: { type: String, default: '' },      // sent | delivered | read | failed (Meta's report)
  campaignInterested: { type: Boolean, default: false },
  campaignInterestedAt: { type: Date, default: null },
  campaignLastReply: { type: String, default: '' },
  campaignLastReplyAt: { type: Date, default: null },
  // Tapped "Stop updates" / replied STOP: never send campaigns or digests again.
  campaignOptOut: { type: Boolean, default: false },
  campaignOptOutAt: { type: Date, default: null },
  // HomeFeet intro call by the AI agent (lib/aiOutreach.js).
  aiIntro: {
    state: { type: String, default: '' },          // queued | calling | retry | done
    attempts: { type: Number, default: 0 },
    requestedBy: { type: String, default: '' },
    lastAttemptAt: { type: Date, default: null },
    nextAttemptAt: { type: Date, default: null },
    lastStatus: { type: String, default: '' },     // connected | no_answer | busy | failed | not_reached
    outcome: { type: String, default: '' },        // interested | callback | not_interested | wants_human | unknown
    summary: { type: String, default: '' },
    followUpAt: { type: Date, default: null },
    demoAt: { type: Date, default: null },
    notes: { type: [{ _id: false, text: String, at: Date, by: String }], default: [] },
    lastCallId: { type: String, default: '' },
    calledAt: { type: Date, default: null }
  }
}, {
  timestamps: true
});

builderContactSchema.index({ city: 1, companyName: 1 }, { unique: true });

module.exports = mongoose.model('BuilderContact', builderContactSchema);
