// Settings for project ad campaigns, all from the server environment, plus
// what is still missing for each part (shown in the Admin Panel).
const env = (key, fallback = '') => String(process.env[key] ?? fallback).trim();
const num = (key, fallback) => {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const SITE = () => env('PUBLIC_SITE_URL', 'https://www.homefeet.in').replace(/\/$/, '');
const API_ORIGIN = () => env('API_PUBLIC_ORIGIN', 'https://homefeet.onrender.com').replace(/\/$/, '');

// Pricing (INR). Managed: builder pays ad budget + service fee + GST on both
// (GST on the whole amount since 17 Dec 2026). Own account: the builder pays Meta/Google directly; HomeFeet charges
// a flat fee per campaign.
const pricing = () => ({
  serviceFeePercent: num('AD_SERVICE_FEE_PERCENT', 15),
  gstPercent: num('AD_GST_PERCENT', 18),
  minDailyBudget: num('AD_MIN_DAILY_BUDGET', 300),
  minDays: num('AD_MIN_DAYS', 1),
  maxDays: num('AD_MAX_DAYS', 60),
  ownAccountFee: num('AD_OWN_ACCOUNT_FEE', 999),
  // Adding days to a campaign in the builder's own account (they pay Meta /
  // Google for the ads themselves).
  ownAccountExtendFee: num('AD_OWN_ACCOUNT_EXTEND_FEE', 0)
});

const quote = ({ mode, dailyBudget, days }) => {
  const p = pricing();
  const adBudget = mode === 'own_account' ? 0 : Math.round(dailyBudget * days);
  const serviceFee = mode === 'own_account' ? p.ownAccountFee : Math.round(adBudget * p.serviceFeePercent / 100);
  const gst = Math.round((adBudget + serviceFee) * p.gstPercent / 100);
  return { adBudget, serviceFee, gst, gstBase: 'all', total: adBudget + serviceFee + gst };
};

// Phase 2: HomeFeet's own ad accounts.
const metaManaged = () => ({
  adAccountId: env('META_ADS_ACCOUNT_ID').replace(/^act_/, ''),
  pageId: env('META_ADS_PAGE_ID'),
  instagramId: env('META_ADS_INSTAGRAM_ID'),
  token: env('META_ADS_ACCESS_TOKEN') || env('WHATSAPP_ACCESS_TOKEN')
});
// HomeFeet's own "Promote HomeFeet to builders" ads can run on a separate ad
// account / Page (META_PORTAL_*). Anything not set falls back to META_ADS_*.
const PORTAL_ENV = ['META_PORTAL_ADS_ACCOUNT_ID', 'META_PORTAL_PAGE_ID', 'META_PORTAL_INSTAGRAM_ID', 'META_PORTAL_ACCESS_TOKEN'];
const portalSeparate = () => PORTAL_ENV.some((k) => env(k));
const portalManaged = () => {
  const m = metaManaged();
  const pageId = env('META_PORTAL_PAGE_ID') || m.pageId;
  return {
    adAccountId: env('META_PORTAL_ADS_ACCOUNT_ID').replace(/^act_/, '') || m.adAccountId,
    pageId,
    // The Instagram account belongs to a Page: only reuse it with the same Page.
    instagramId: env('META_PORTAL_INSTAGRAM_ID') || (pageId === m.pageId ? m.instagramId : ''),
    token: env('META_PORTAL_ACCESS_TOKEN') || m.token
  };
};
const googleManaged = () => ({
  developerToken: env('GOOGLE_ADS_DEVELOPER_TOKEN'),
  clientId: env('GOOGLE_ADS_CLIENT_ID'),
  clientSecret: env('GOOGLE_ADS_CLIENT_SECRET'),
  refreshToken: env('GOOGLE_ADS_REFRESH_TOKEN'),
  customerId: env('GOOGLE_ADS_CUSTOMER_ID').replace(/\D/g, ''),
  loginCustomerId: env('GOOGLE_ADS_LOGIN_CUSTOMER_ID').replace(/\D/g, '')
});

const missing = (obj, required) => required.filter(([k]) => !obj[k]).map(([, envName]) => envName);

const readiness = () => {
  const m = metaManaged();
  const g = googleManaged();
  return {
    // Phase 1: instant leads
    metaLeadWebhook: missing({ token: m.token }, [['token', 'META_ADS_ACCESS_TOKEN']]),
    googleLeadWebhook: missing({ key: env('GOOGLE_LEAD_WEBHOOK_KEY') }, [['key', 'GOOGLE_LEAD_WEBHOOK_KEY']]),
    // Phase 2: automatic campaigns in HomeFeet's accounts
    metaAutomatic: missing(m, [['adAccountId', 'META_ADS_ACCOUNT_ID'], ['pageId', 'META_ADS_PAGE_ID'], ['token', 'META_ADS_ACCESS_TOKEN']]),
    googleAutomatic: missing(g, [['developerToken', 'GOOGLE_ADS_DEVELOPER_TOKEN'], ['clientId', 'GOOGLE_ADS_CLIENT_ID'], ['clientSecret', 'GOOGLE_ADS_CLIENT_SECRET'], ['refreshToken', 'GOOGLE_ADS_REFRESH_TOKEN'], ['customerId', 'GOOGLE_ADS_CUSTOMER_ID']]),
    // Phase 3: builders connect their own accounts
    metaConnect: missing({ id: env('META_APP_ID'), secret: env('META_APP_SECRET') }, [['id', 'META_APP_ID'], ['secret', 'META_APP_SECRET']]),
    googleConnect: missing(g, [['developerToken', 'GOOGLE_ADS_DEVELOPER_TOKEN'], ['clientId', 'GOOGLE_ADS_CLIENT_ID'], ['clientSecret', 'GOOGLE_ADS_CLIENT_SECRET']]),
    payments: missing({ id: env('RAZORPAY_KEY_ID'), secret: env('RAZORPAY_KEY_SECRET') }, [['id', 'RAZORPAY_KEY_ID'], ['secret', 'RAZORPAY_KEY_SECRET']])
  };
};

const META_API = () => `https://graph.facebook.com/${env('META_GRAPH_VERSION', 'v27.0')}`;
const GOOGLE_ADS_API = () => `https://googleads.googleapis.com/${env('GOOGLE_ADS_API_VERSION', 'v25')}`;

// Price (INR, GST-inclusive) to download a self-made creative: one price per
// banner, one per brochure PDF, one per AD Video Maker video. Making and
// previewing them is free. A builder with an active Social Media Marketing plan
// gets one free download per plan period; after that it is charged to their
// HomeFeet balance. A builder with no plan pays this upfront (Razorpay).
const creativePrices = () => ({
  banner: num('CREATIVE_BANNER_PRICE', 99),
  brochure: num('CREATIVE_BROCHURE_PRICE', 299),
  video: num('CREATIVE_VIDEO_PRICE', 199),
  interior: num('CREATIVE_INTERIOR_PRICE', 149),
  walkthrough: num('CREATIVE_WALKTHROUGH_PRICE', 499),
  match: num('CREATIVE_MATCH_PRICE', 49),
  aibg: num('CREATIVE_AIBG_PRICE', 99),
  currency: 'INR'
});

// Usage-based (metered) pricing for the Interior & Walkthrough studio: the builder
// is charged the ACTUAL AI cost (Gemini image per render, Veo per video second)
// times a markup, deducted from their HomeFeet balance. All rates are env-tunable
// so HomeFeet can track Google's real prices and the INR rate. See aiStudioMeter.js.
const aiStudioRates = () => ({
  imageUsd: num('GEMINI_IMAGE_COST_USD', 0.04),      // Google's price per generated image
  videoPerSecUsd: num('VEO_COST_PER_SEC_USD', 0.40), // Veo's price per second of video
  usdInr: num('USD_INR_RATE', 88),                   // USD -> INR conversion
  margin: num('AI_STUDIO_MARGIN', 2),                // HomeFeet markup on raw cost
  walkthroughSeconds: num('WALKTHROUGH_SECONDS', 8), // default Veo clip length
  currency: 'INR'
});

module.exports = {
  env, SITE, API_ORIGIN, pricing, quote, metaManaged, portalManaged, portalSeparate, googleManaged, readiness, META_API, GOOGLE_ADS_API,
  creativePrices, aiStudioRates,
  privacyUrl: () => env('PRIVACY_POLICY_URL', `${SITE()}/privacy-policy`)
};
