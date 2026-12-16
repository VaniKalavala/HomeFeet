const mongoose = require('mongoose');

// HomeFeet's own Facebook / Instagram lead campaign that promotes the portal
// to builders (Admin → Ad Campaigns → "Promote HomeFeet to builders").
// Runs on HomeFeet's Page and ad account: no payment, no admin review.
// Leads become Builder contacts (lib/portalCampaigns.js).
const portalCampaignSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  cities: { type: [String], default: [] },
  dailyBudget: { type: Number, required: true },   // INR per day
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  headline: { type: String, default: '', trim: true },
  primaryText: { type: String, default: '', trim: true },
  description: { type: String, default: '', trim: true },
  mediaType: { type: String, enum: ['image', 'video'], default: 'image' },
  imageUrl: { type: String, default: '' },
  videoUrl: { type: String, default: '' },        // the video with the cover image at the end
  videoSourceUrl: { type: String, default: '' },  // the video as uploaded
  autoAiCall: { type: Boolean, default: false },   // queue each new lead for the AI intro call
  status: { type: String, enum: ['draft', 'live', 'paused', 'ended', 'failed'], default: 'draft', index: true },
  statusNote: { type: String, default: '' },
  launchedAt: { type: Date, default: null },
  createdBy: { type: String, default: '' },
  // Facebook Page the ad runs under (empty = HomeFeet's default Page from Render).
  metaPage: {
    id: { type: String, default: '' },
    name: { type: String, default: '' },
    instagramId: { type: String, default: '' }
  },
  meta: {
    pageId: { type: String, default: '' }, // Page this Facebook campaign was made on
    campaignId: { type: String, default: '', index: true },
    adSetId: { type: String, default: '' },
    adId: { type: String, default: '', index: true },
    formId: { type: String, default: '', index: true },
    imageHash: { type: String, default: '' },
    videoId: { type: String, default: '' },
    spend: { type: Number, default: 0 },
    impressions: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 },
    leads: { type: Number, default: 0 },
    syncedAt: { type: Date, default: null }
  },
  // Earlier Facebook campaigns of this one ("Launch again (new campaign)"): leads of
  // their forms still arrive here, and their spend stays in the totals.
  history: { type: [{ _id: false, at: Date, reason: String, meta: { pageId: String, campaignId: String, adSetId: String, adId: String, formId: String, spend: Number, impressions: Number, clicks: Number, leads: Number } }], default: [] },
  leadCount: { type: Number, default: 0 },
  lastLeadAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.model('PortalCampaign', portalCampaignSchema);
