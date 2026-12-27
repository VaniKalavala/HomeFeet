// A builder/owner's ad campaign for one project on Facebook/Instagram and/or
// Google, from request to results. Leads it brings in become MarketingLeads.
//
// Status flow:
//   awaiting_payment -> in_review (paid, or nothing to pay) -> live -> ended
//                                \-> rejected            live <-> paused
const mongoose = require('mongoose');

const platformResult = {
  _id: false,
  // External ids (filled by the API in Phase 2, or typed by admin in Phase 1)
  campaignId: { type: String, default: '' },
  adSetId: { type: String, default: '' },
  adId: { type: String, default: '' },
  formId: { type: String, default: '' },
  extra: { type: mongoose.Schema.Types.Mixed, default: null },
  status: { type: String, default: '' },        // the platform's own status
  error: { type: String, default: '' },
  spend: { type: Number, default: 0 },
  impressions: { type: Number, default: 0 },
  clicks: { type: Number, default: 0 },
  leads: { type: Number, default: 0 },
  syncedAt: { type: Date, default: null }
};

const adCampaignSchema = new mongoose.Schema({
  propertyId: { type: String, required: true, index: true },
  ownerUserId: { type: String, required: true, index: true },
  projectName: { type: String, default: '' },
  platforms: { type: [String], enum: ['meta', 'google'], default: [] },
  // managed = runs in HomeFeet's ad accounts (budget paid to HomeFeet);
  // own_account = runs in the builder's connected accounts (Phase 3).
  mode: { type: String, enum: ['managed', 'own_account'], default: 'managed' },

  dailyBudget: { type: Number, required: true },   // INR per day, all platforms together
  days: { type: Number, required: true },
  startDate: { type: Date, default: null },
  endDate: { type: Date, default: null },
  radiusKm: { type: Number, default: 15 },
  // Admin-chosen detailed (interest) targeting. 'off' = broad (geo + age only),
  // 'curated' = HomeFeet's built-in real-estate interest set, 'custom' = the
  // interests picked below. Not applied under the Meta HOUSING special ad category.
  detailedTargeting: {
    _id: false,
    mode: { type: String, enum: ['off', 'curated', 'custom'], default: 'off' },
    interests: {
      type: [{ _id: false, id: { type: String, default: '' }, name: { type: String, default: '' } }],
      default: []
    }
  },
  location: {
    _id: false,
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    label: { type: String, default: '' }
  },

  // The ad itself (prefilled from the listing, editable by the builder)
  headline: { type: String, default: '' },
  primaryText: { type: String, default: '' },
  description: { type: String, default: '' },
  imageUrl: { type: String, default: '' },        // banner (and the video's thumbnail)
  // Optional video ad (Facebook & Instagram; Google Search ads are text).
  mediaType: { type: String, enum: ['image', 'video'], default: 'image' },
  videoUrl: { type: String, default: '' },        // what the ad uses: the video with the cover image at the end
  videoSourceUrl: { type: String, default: '' },  // the video as uploaded (a new cover is added to this)
  // Last time the builder changed the banner/video after creating the campaign.
  //   saved      - not launched yet; the new media is used at launch
  //   applying   - being swapped into the running Facebook/Instagram ad
  //   updated    - swapped (Facebook reviews the new ad again)
  //   needs_admin- ad was created by hand: HomeFeet swaps it in Ads Manager
  //   failed     - the automatic swap failed (note says why); admin follows up
  mediaChange: {
    _id: false,
    status: { type: String, default: '' },
    kind: { type: String, default: 'media' },   // media | text (headline/text edited)
    note: { type: String, default: '' },
    at: { type: Date, default: null },
    previous: { type: [{ _id: false, mediaType: String, imageUrl: String, videoUrl: String, at: Date }], default: [] }
  },
  landingUrl: { type: String, default: '' },
  offer: { type: String, default: '' },

  // Money (INR)
  pricing: {
    _id: false,
    adBudget: { type: Number, default: 0 },      // dailyBudget x days (managed only)
    serviceFee: { type: Number, default: 0 },
    gst: { type: Number, default: 0 },
    // + extra ad spend of earlier campaigns added / - unused budget taken off
    // (lib/adCarry.js); already inside total.
    carryOver: { type: Number, default: 0 },
    carryGst: { type: Number, default: 0 },        // GST on the carry-over (ad budget carries GST when gstBase is 'all')
    gstBase: { type: String, default: 'fee' },     // 'fee' (before 17 Dec 2026) | 'all' (ad budget + fee)
    total: { type: Number, default: 0 }
  },
  // Where pricing.carryOver came from (settled when this campaign is paid).
  carryFrom: { type: [{ _id: false, campaignId: String, projectName: String, amount: Number }], default: [] },
  // Carry of THIS campaign already settled in later payments
  // (+ extra spend collected, - unused budget credited).
  carry: {
    _id: false,
    settled: { type: Number, default: 0 }
  },
  payment: {
    _id: false,
    status: { type: String, default: '' },        // created | paid | not_required
    orderId: { type: String, default: '' },
    paymentId: { type: String, default: '' },
    paidAt: { type: Date, default: null }
  },

  status: {
    type: String,
    enum: ['awaiting_payment', 'in_review', 'live', 'paused', 'ended', 'rejected'],
    default: 'awaiting_payment',
    index: true
  },
  statusNote: { type: String, default: '' },     // e.g. rejection reason, shown to the builder
  // Builder stopped the campaign completely (to get the unspent budget back).
  // Builder stopped / paused the campaign (with a reason); refundedAt once its unspent budget is refunded.
  stopped: { _id: false, at: Date, by: String, reason: String, mode: String, refundedAt: Date },
  launchedAt: { type: Date, default: null },
  launchMethod: { type: String, default: '' },   // api | manual

  // HomeFeet-account Facebook ads under the builder's own Page (shared with
  // HomeFeet as a partner); empty = HomeFeet's Page. Set at launch.
  metaPage: {
    _id: false,
    id: { type: String, default: '' },
    name: { type: String, default: '' }
  },

  meta: { type: platformResult, default: () => ({}) },
  google: { type: platformResult, default: () => ({}) },

  // Earlier runs, when the campaign was launched again (old ids keep
  // matching late leads).
  history: {
    type: [{ _id: false, at: Date, startDate: Date, endDate: Date, reason: String, meta: { type: platformResult, default: () => ({}) }, google: { type: platformResult, default: () => ({}) } }],
    default: []
  },

  // "Extend / add days": the builder's pending paid extension of this same
  // campaign (status created -> applied once paid).
  extension: {
    _id: false,
    status: { type: String, default: '' },
    days: { type: Number, default: 0 },
    pricing: { _id: false, adBudget: Number, serviceFee: Number, gst: Number, carryOver: Number, carryGst: Number, gstBase: String, total: Number },
    carryFrom: { type: [{ _id: false, campaignId: String, projectName: String, amount: Number }], default: [] },
    orderId: { type: String, default: '' }
  },
  // Every time the same campaign was continued / extended.
  extensions: {
    type: [{ _id: false, at: Date, days: Number, by: String, reason: String, paymentId: String, amount: Number, carryOver: Number, endDateBefore: Date, endDateAfter: Date, errors: [String] }],
    default: []
  },

  leadCount: { type: Number, default: 0 },        // leads received in HomeFeet
  lastLeadAt: { type: Date, default: null }
}, { timestamps: true });

adCampaignSchema.index({ 'meta.formId': 1 });
adCampaignSchema.index({ 'meta.campaignId': 1 });
adCampaignSchema.index({ 'google.campaignId': 1 });
adCampaignSchema.index({ 'history.meta.formId': 1 });

module.exports = mongoose.models.AdCampaign || mongoose.model('AdCampaign', adCampaignSchema);
