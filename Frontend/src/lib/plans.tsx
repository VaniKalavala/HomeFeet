import React from 'react';
import { Check, X } from 'lucide-react';

// Single source of truth for every subscription/pack plan in the app.
// Dashboard.tsx (the real purchase flow) and AdminPanel.tsx (the admin-only
// overview) both import from here, so the two views can never show
// different prices or features for the same plan.

export type PlanTier = {
  value: string;
  label: string;
  price: number;
  validity: string;
  visibility: string;
  slot: string;
  phonePrivacy: boolean;
  relationshipManager: boolean;
  fieldVisit: boolean;
  propertyShowing: boolean;
  photoshoot: boolean;
  assuredRank: string;
  socialMedia: boolean;
  shorts: boolean;
  propertyReport: boolean;
  matchingBuyers: boolean;
  mostPopular?: boolean;
};

// Shared by Owner, Agent (Mediator), and Builder accounts - all three
// account types purchase from this same tier list.
export const PLAN_TIERS: PlanTier[] = [
  {
    value: 'basic',
    label: 'Basic',
    price: 2500,
    validity: '30 Days',
    visibility: '75%',
    slot: 'Medium Slot',
    phonePrivacy: true,
    relationshipManager: false,
    fieldVisit: false,
    propertyShowing: false,
    photoshoot: false,
    assuredRank: '',
    socialMedia: false,
    shorts: false,
    propertyReport: false,
    matchingBuyers: true
  },
  {
    value: 'standard',
    label: 'Standard',
    price: 5000,
    validity: '60 Days',
    visibility: '85%',
    slot: 'Medium Slot',
    phonePrivacy: true,
    relationshipManager: false,
    fieldVisit: false,
    propertyShowing: false,
    photoshoot: false,
    assuredRank: '',
    socialMedia: false,
    shorts: false,
    propertyReport: true,
    matchingBuyers: true
  },
  {
    value: 'premium',
    label: 'Premium Plan',
    price: 7500,
    validity: '120 Days',
    visibility: '100%',
    slot: 'Medium Slot',
    phonePrivacy: true,
    relationshipManager: false,
    fieldVisit: false,
    propertyShowing: false,
    photoshoot: true,
    assuredRank: '1st Rank',
    socialMedia: true,
    shorts: false,
    propertyReport: true,
    matchingBuyers: true,
    mostPopular: true
  }
];

// Pay-per-reveal packs for unlocking another listing's owner/mediator
// contact details - works the same way for every account type (owner,
// mediator, builder, buyer). This is now the only paid path to unlock
// contacts beyond the free allowance; the old marketplace-wide
// subscription tier (Quarterly/Half-Yearly/Yearly) has been retired.
export const BUYER_CONTACT_PACKS = [
  { packSize: 1, price: 199, label: '1 Property' },
  { packSize: 5, price: 1000, label: '5 Properties' },
  { packSize: 10, price: 2000, label: '10 Properties' }
];

export const FEATURE_ROWS: Array<{
  label: string;
  render: (tier: PlanTier) => React.ReactNode;
}> = [
  { label: 'Plan Validity', render: (tier) => tier.validity },
  { label: 'Position in search result', render: (tier) => tier.slot },
  { label: 'Privacy of Your Phone Number', render: (tier) => (tier.phonePrivacy ? <Check className="mx-auto h-4 w-4 text-teal-600" /> : <X className="mx-auto h-4 w-4 text-slate-300" />) },
  { label: 'Assured 1st Rank in Search Results', render: (tier) => (tier.assuredRank ? <Check className="mx-auto h-4 w-4 text-teal-600" /> : <X className="mx-auto h-4 w-4 text-slate-300" />) },
  { label: 'Social Media Marketing', render: (tier) => (tier.socialMedia ? <Check className="mx-auto h-4 w-4 text-teal-600" /> : <X className="mx-auto h-4 w-4 text-slate-300" />) },
  { label: 'Property Report', render: (tier) => (tier.propertyReport ? <Check className="mx-auto h-4 w-4 text-teal-600" /> : <X className="mx-auto h-4 w-4 text-slate-300" />) },
  { label: 'Matching Buyers', render: (tier) => (tier.matchingBuyers ? <Check className="mx-auto h-4 w-4 text-teal-600" /> : <X className="mx-auto h-4 w-4 text-slate-300" />) }
];

// Ad campaign service plans (Meta / Google ads run by HomeFeet for a project).
// Price is the plan total; perMonth shows the saving on longer plans.
// The feature values are suggested starting points - edit them here.
export interface CampaignPlan {
  value: 'monthly' | 'quarterly' | 'halfYearly';
  label: string;
  price: number;
  months: number;
  mostPopular?: boolean;
  projects: string;
  platforms: string;
  creatives: string;
  radius: string;
  leadDelivery: string;
  report: string;
  manager: boolean;
}

// All plan and pack prices here are before GST; 18% GST is added at checkout (since 17 Dec 2026).
export const PLAN_GST_PERCENT = 18;
export const withPlanGst = (price: number) => Math.round(price * (1 + PLAN_GST_PERCENT / 100));
export const CAMPAIGN_PLANS: CampaignPlan[] = [
  { value: 'monthly', label: 'Monthly', price: 15000, months: 1, projects: '1 project', platforms: 'Facebook + Instagram', creatives: '1 design + 1 video for the month', radius: 'Up to 10 km', leadDelivery: 'Marketing Dashboard + instant WhatsApp alert', report: 'End of month', manager: false },
  { value: 'quarterly', label: 'Quarterly', price: 30000, months: 3, mostPopular: true, projects: 'Up to 2 projects', platforms: 'Facebook + Instagram + Google', creatives: '3 designs + 1 video for the 3 months', radius: 'Up to 25 km', leadDelivery: 'Marketing Dashboard + instant WhatsApp alert', report: 'Every month', manager: false },
  { value: 'halfYearly', label: 'Half-Yearly', price: 60000, months: 6, projects: 'Up to 3 projects', platforms: 'Facebook + Instagram + Google', creatives: '6 designs + 3 videos for the 6 months', radius: 'City-wide', leadDelivery: 'Marketing Dashboard + instant WhatsApp alert', report: 'Monthly + quarterly review call', manager: true }
];

const yesNo = (v: boolean) => (v ? <Check className="mx-auto h-4 w-4 text-teal-600" /> : <X className="mx-auto h-4 w-4 text-slate-300" />);

export const CAMPAIGN_FEATURE_ROWS: Array<{ label: string; render: (plan: CampaignPlan) => React.ReactNode }> = [
  { label: 'Plan validity', render: (p) => `${p.months * 30} Days` },
  { label: 'Price with GST', render: (p) => `₹${withPlanGst(p.price).toLocaleString('en-IN')} (₹${p.price.toLocaleString('en-IN')} + ${PLAN_GST_PERCENT}% GST)` },
  { label: 'Works out to', render: (p) => `₹${Math.round(p.price / p.months).toLocaleString('en-IN')} / month + GST` },
  { label: 'Projects you can advertise', render: (p) => p.projects },
  { label: 'Ads shown on', render: (p) => p.platforms },
  { label: 'Ad creatives (images / videos)', render: (p) => p.creatives },
  { label: 'Lead delivery', render: (p) => p.leadDelivery },
  { label: 'Performance report', render: (p) => p.report },
  { label: 'Dedicated campaign manager', render: (p) => yesNo(p.manager) },
  { label: 'Payment', render: (p) => (p.months === 1 ? 'Auto-debit every month for 12 months, cancel anytime' : `Auto-debit every month for ${p.months} months (the plan price split across the months), cancel anytime`) },
  { label: '14-day refund', render: () => 'Pay now and cancel within 14 days: everything back except what you used (ads, AI calling, WhatsApp, design / voice-over)' },
  { label: '30-day free trial', render: () => '1 project, no plan fee (new users, once). Ads, AI calling and WhatsApp are paid as you use them' },
  { label: 'Usage prices', render: () => 'AI calling ₹3.50/min + GST · WhatsApp ₹0.80/message · Design / voice-over when provided' },
  { label: 'Ad budget (Meta / Google)', render: () => 'Additional, as per budget (minimum ₹3,500 to ₹5,000 per week)' }
];
