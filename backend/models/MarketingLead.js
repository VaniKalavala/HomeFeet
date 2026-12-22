const mongoose = require('mongoose');

// One row imported from a project's marketing-leads Google Sheet (e.g. a
// Meta lead-form export). Rows are re-synced from the sheet, so rowKey is a
// stable hash of the row's identity (date + name + phone + email) - the
// feedback column can change between syncs without creating a duplicate.
const marketingLeadSchema = new mongoose.Schema({
  propertyId: { type: String, required: true, index: true },
  ownerUserId: { type: String, default: '', index: true },
  rowKey: { type: String, required: true },
  // Where the lead came from: the Google Sheet import, or straight from an
  // ad platform (lib/adLeads.js). Only sheet leads are removed when they
  // disappear from the sheet.
  source: { type: String, enum: ['sheet', 'meta_ads', 'google_ads', 'manual'], default: 'sheet' },
  // 'manual' leads (added by the builder / team in Direct Leads): where the
  // person came from (site_visit | portal | campaign | referral | other), who
  // added it, and whether the AI may call it automatically.
  leadSource: { type: String, default: '' },
  addedBy: { type: String, default: '' },
  skipAutoAiCall: { type: Boolean, default: false },
  adCampaignId: { type: String, default: '' },
  leadAt: { type: Date, default: null, index: true },
  name: { type: String, default: '' },
  phone: { type: String, default: '' },
  email: { type: String, default: '' },
  feedback: { type: String, default: '' },
  // Same name + phone found more than once in the sheet (merged into this
  // one lead), or the sales team already marked it "Repeated Lead".
  isRepeated: { type: Boolean, default: false },
  // Sheet tab name(s) this person came from, e.g. "Diwali Offer Leads".
  campaigns: { type: [String], default: [] },
  repeatCount: { type: Number, default: 1 },
  enquiryDates: { type: [Date], default: [] },
  // CRM - owned by the project's sales team, never written by the sheet
  // sync (sync only $sets the sheet fields above), so it survives re-syncs.
  crmStage: {
    type: String,
    enum: ['new', 'contacted', 'site_visit', 'negotiation', 'won', 'lost'],
    default: 'new'
  },
  nextFollowUpAt: { type: Date, default: null, index: true },
  // Site Visit: the day the customer comes (nextFollowUpAt is then the
  // telecaller's confirmation call). null = use nextFollowUpAt (older leads).
  visitAt: { type: Date, default: null, index: true },
  // Builder team: who works this lead ('' = not assigned, 'owner' = the
  // builder, else a TeamMember id) and what happened to it.
  assignedTo: { type: String, default: '', index: true },
  assignedToName: { type: String, default: '' },
  assignedAt: { type: Date, default: null },
  assignedBy: { type: String, default: '' },
  // Team members who handed it over (e.g. telecaller -> site executive): read-only.
  pastAssignees: { type: [String], default: [], index: true },
  // AI calling (Sarvam): where this lead is in the AI call flow.
  //   state: '' (not yet) | calling | retry | done
  aiCall: {
    _id: false,
    state: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
    lastAttemptAt: { type: Date, default: null },
    nextAttemptAt: { type: Date, default: null },
    lastStatus: { type: String, default: '' },
    outcome: { type: String, default: '' },
    summary: { type: String, default: '' },
    needsHuman: { type: Boolean, default: false },
    reason: { type: String, default: '' }
  },
  activity: { type: [{ _id: false, at: Date, by: String, text: String }], default: [] },
  notes: [{
    text: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
    createdBy: { type: String, default: '' },
    editedAt: { type: Date, default: null }
  }],
  // Last write of stage/notes back into the Google Sheet (sheetWriteBack.js):
  // ok | failed | not_shared | not_configured | skipped.
  // Follow-up reminder WhatsApp to the customer: the IST day (YYYY-MM-DD) it
  // was last sent for, so each follow-up date gets one reminder.
  followUpReminderSentFor: { type: String, default: '' },
  // The follow-up date (YYYY-MM-DD) the evening-before reminder was sent for.
  followUpEveReminderSentFor: { type: String, default: '' },
  followUpReminderStatus: { type: String, default: '' },
  followUpReminderError: { type: String, default: '' },
  followUpReminderAt: { type: Date, default: null },
  // The customer's WhatsApp replies, and the alert sent to the builder/owner.
  whatsappReplies: {
    type: [{ _id: false, text: String, at: Date, messageId: String }],
    default: []
  },
  lastReplyAt: { type: Date, default: null },
  replyAlertStatus: { type: String, default: '' },
  replyAlertError: { type: String, default: '' },
  // WhatsApp alert to the builder/owner when the lead arrives.
  newLeadAlertStatus: { type: String, default: '' },
  newLeadAlertError: { type: String, default: '' },
  newLeadAlertAt: { type: Date, default: null },
  // Exactly what was last written into the sheet (status, notes, combined),
  // so the next write replaces it and the importer skips it.
  sheetWritten: { type: [String], default: [] },
  sheetSyncStatus: { type: String, default: '' },
  sheetSyncMessage: { type: String, default: '' },
  sheetSyncedAt: { type: Date, default: null },
  // Auto WhatsApp welcome message (never written by the sheet sync).
  whatsappStatus: { type: String, enum: ['', 'sending', 'sent', 'failed', 'skipped'], default: '' },
  whatsappSentAt: { type: Date, default: null },
  whatsappError: { type: String, default: '' },
  whatsappMessageId: { type: String, default: '' },
  // "Chat on WhatsApp" (builder's own WhatsApp): first opened - the project
  // details go in that first message only.
  whatsappChatStartedAt: { type: Date, default: null },
  whatsappChatStartedBy: { type: String, default: '' },
  // Meta's delivery report for that message (webhook "statuses"):
  // sent | delivered | read | failed.
  whatsappDelivery: { type: String, default: '' },
  whatsappDeliveryAt: { type: Date, default: null },
  whatsappDeliveryError: { type: String, default: '' },
  whatsappDeliveryCode: { type: String, default: '' },
  // Meta blocks some marketing messages "to maintain a healthy ecosystem"
  // (error 131049, a per-person limit). Such welcomes are sent again once,
  // 2 days later.
  whatsappRetryCount: { type: Number, default: 0 },
  whatsappRetryAt: { type: Date, default: null },
  // Every other sheet column (form answers, campaign, etc.) as label/value pairs.
  answers: {
    type: [{ _id: false, label: String, value: String }],
    default: []
  }
}, { timestamps: true });

marketingLeadSchema.index({ propertyId: 1, rowKey: 1 }, { unique: true });

module.exports = mongoose.model('MarketingLead', marketingLeadSchema);
