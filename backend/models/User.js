// models/User.js
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  phone: {
    type: String,
    unique: true,
    sparse: true, // Field must be omitted (not set to null) for sparse to skip indexing it
    validate: {
      validator: function(v) {
        return !v || /^\d{10}$/.test(v);
      },
      message: 'Phone number must be 10 digits'
    }
  },
  firstName: {
    type: String,
    required: true,
    trim: true
  },
  lastName: {
    type: String,
    default: '',
    trim: true
  },
  city: {
    type: String,
    default: '',
    trim: true
  },
  state: {
    type: String,
    default: '',
    trim: true
  },
  email: {
    type: String,
    unique: true,
    sparse: true, // Field must be omitted (not set to null) for sparse to skip indexing it
    lowercase: true,
    trim: true,
    validate: {
      validator: function(v) {
        return !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
      },
      message: 'Invalid email format'
    }
  },
  password: {
    type: String,
    default: null,
    select: false
  },
  passwordResetTokenHash: {
    type: String,
    default: null,
    select: false
  },
  passwordResetExpiresAt: {
    type: Date,
    default: null,
    select: false
  },
  isVerified: {
    type: Boolean,
    default: false
  },
  accountType: {
    type: String,
    enum: ['owner', 'mediator', 'builder', 'buyer', 'admin'],
    required: true,
    default: 'owner',
    index: true
  },
  builderVerificationStatus: {
    type: String,
    enum: ['not_required', 'pending', 'approved', 'rejected'],
    default: 'not_required',
    index: true
  },
  // GST details for tax invoices (optional; registered businesses).
  gstDetails: {
    gstin: { type: String, default: '' },
    legalName: { type: String, default: '' },
    address: { type: String, default: '' }
  },
  builderCompanyName: {
    type: String,
    default: '',
    trim: true
  },
  builderReraId: {
    type: String,
    default: '',
    trim: true
  },
  builderRejectionReason: {
    type: String,
    default: ''
  },
  agentCompanyName: {
    type: String,
    default: '',
    trim: true
  },
  agentExperienceYears: {
    type: Number,
    default: null
  },
  agentLanguages: {
    type: [String],
    default: []
  },
  agentSpecializations: {
    type: [String],
    default: []
  },
  builderSubscriptionPlan: {
    type: String,
    enum: ['none', '3_months', '6_months', '12_months'],
    default: 'none'
  },
  builderSubscriptionExpiresAt: {
    type: Date,
    default: null
  },
  ownerPlanTier: {
    type: String,
    enum: ['none', 'basic', 'standard', 'premium'],
    default: 'none'
  },
  ownerPlanExpiresAt: {
    type: Date,
    default: null
  },
  // Social Media Marketing plan: unlocks Promote for 1 / 2 / 3 projects.
  campaignPlan: {
    tier: { type: String, enum: ['none', 'monthly', 'quarterly', 'halfYearly'], default: 'none' },
    status: { type: String, enum: ['none', 'trial', 'active'], default: 'none' },
    startedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    projectIds: { type: [String], default: [] },
    trialUsedAt: { type: Date, default: null },
    // Banner & Brochure / Video Maker: one free download per plan period.
    freeCreativeUsedAt: { type: Date, default: null },
    // Razorpay auto-debit subscription
    subscriptionId: { type: String, default: '' },
    subscriptionStatus: { type: String, default: '' },
    autoRenew: { type: Boolean, default: false },
    awaitingFirstCharge: { type: Boolean, default: false },
    nextTier: { type: String, default: '' },
    nextStartsAt: { type: Date, default: null },
    pendingSubscriptionId: { type: String, default: '' },
    pendingStartAt: { type: Date, default: null },
    pendingOrderId: { type: String, default: '' },
    pendingTier: { type: String, default: '' },
    payments: [{ _id: false, tier: String, amount: Number, orderId: String, paymentId: String, paidAt: Date, by: String, refunded: Number, refundedAt: Date }]
  },
  // AD Video Maker: the user's own cloned voice at Sarvam (voice id svc-...).
  adVoice: {
    id: { type: String, default: '' },
    language: { type: String, default: '' },
    createdAt: { type: Date, default: null },
    createsToday: { type: Number, default: 0 },
    createsDay: { type: String, default: '' }
  },
  freeContactCredits: {
    type: Number,
    default: 2
  },
  contactUnlocksUsed: {
    type: Number,
    default: 0
  },
  buyerFreeContactUsed: {  // Buyers get one free owner-contact reveal across the platform; this flips true after it's used.
    type: Boolean,
    default: false
  },
  buyerContactCredits: {  // Paid contact-reveal credits purchased via the buyer contact packs (1/5/10 properties).
    type: Number,
    default: 0
  },
  responseScore: {
    type: Number,
    default: 0
  },
  // Buyer account made from a marketing lead (lib/leadBuyers.js): when, for
  // which projects, and when they were first told about it at sign-in.
  leadImport: {
    _id: false,
    at: Date,
    propertyIds: [String],
    firstEnquiryAt: Date,
    lastEnquiryAt: Date,
    welcomedAt: Date
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Virtual for full name
userSchema.virtual('fullName').get(function() {
  return `${this.firstName} ${this.lastName}`.trim();
});

module.exports = mongoose.model('User', userSchema);
