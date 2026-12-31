// Project ad campaigns: request -> payment -> review -> launch -> results.
//
// Phase 1: admin launches by hand in Meta Ads Manager / Google Ads and types
//          the campaign / lead form ids, so leads arrive instantly.
// Phase 2: "Approve & launch" creates everything through the APIs (if the
//          server has the keys), and results sync automatically.
// Phase 3: campaigns can run in the builder's own connected accounts.
const crypto = require('crypto');
const AdCampaign = require('../models/AdCampaign');
const AdConnection = require('../models/AdConnection');
const Property = require('../models/Property');
const { keySecret, razorpayApi, isRazorpayConfigured, keyId } = require('../config/razorpay.config');
const { quote, pricing, metaManaged, googleManaged, readiness, SITE } = require('./adsConfig');
const { decrypt } = require('./adCrypto');
const metaAds = require('./metaAds');
const googleAds = require('./googleAds');
const adCarry = require('./adCarry');

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });

// Only https links (uploads are served from HomeFeet's /api/files).
const mediaUrl = (v) => (/^https:\/\/\S+$/i.test(String(v || '').trim()) ? String(v).trim() : '');

// Validate admin-chosen detailed (interest) targeting. 'custom' keeps the picked
// interests; 'curated'/'off' carry no interest list (curated is resolved at launch).
const cleanTargeting = (dt) => {
  const mode = dt && ['off', 'curated', 'custom'].includes(dt.mode) ? dt.mode : 'off';
  const interests = mode === 'custom' && Array.isArray(dt.interests)
    ? dt.interests.filter((i) => i && i.id).slice(0, 25).map((i) => ({ id: String(i.id).slice(0, 40), name: String(i.name || '').slice(0, 100) }))
    : [];
  return { mode, interests };
};

// ---------- Prefill the ad from the listing ----------
const { locationOf } = require('./geo');

const adDraft = async (property) => {
  const { headerImageUrl } = require('./marketingLeadWhatsApp');
  const place = [...new Set([property.locality, property.city].filter(Boolean).map((v) => String(v).trim()))].join(', ');
  const bhks = [...new Set((property.floorPlanUnits || []).map((u) => String(u.bedrooms || '').trim()).filter(Boolean))];
  const type = bhks.length ? `${bhks.join(', ')} homes` : 'Homes';
  return {
    headline: `${property.projectName || 'New project'} - ${property.locality || property.city || ''}`.replace(/ - $/, '').slice(0, 40),
    primaryText: `${type} at ${property.projectName || 'our new project'}${place ? ` in ${place}` : ''}. ${String(property.description || property.projectHighlights || '').replace(/\s+/g, ' ').slice(0, 220)}`.trim(),
    description: 'Get the price list, brochure and a site visit slot.',
    imageUrl: await headerImageUrl(property),
    landingUrl: `${SITE()}/share/property/${property._id}`,
    location: locationOf(property)
  };
};

// ---------- Credentials for a campaign ----------
const connectionFor = (userId, platform) => AdConnection.findOne({ userId: String(userId), platform });

const credsFor = async (campaign, platform) => {
  if (campaign.mode === 'own_account') {
    const conn = await connectionFor(campaign.ownerUserId, platform);
    if (!conn || conn.status !== 'connected') return null;
    if (platform === 'meta') return { token: decrypt(conn.tokenEnc), adAccountId: conn.adAccountId.replace(/^act_/, ''), pageId: conn.pageId, instagramId: conn.instagramId };
    const g = googleManaged();
    return { ...g, refreshToken: decrypt(conn.tokenEnc), customerId: conn.adAccountId, loginCustomerId: '' };
  }
  const r = readiness();
  if (platform === 'meta') {
    if (r.metaAutomatic.length) return null;
    // Builder's own Page shared with HomeFeet: their name and logo on the ad.
    // (HomeFeet's Instagram account belongs to HomeFeet's Page, so the ad
    // then uses the builder's Page on Instagram too.)
    return campaign.metaPage?.id ? { ...metaManaged(), pageId: campaign.metaPage.id, instagramId: '' } : metaManaged();
  }
  return r.googleAutomatic.length ? null : googleManaged();
};

// Links to open each created campaign in Ads Manager / Google Ads.
// campaigns: plain objects (lean). Returns them with a links field.
// Per-campaign ad money (HomeFeet-account campaigns): what the builder paid
// for ads, what Facebook/Google spent (all runs), what is left, and whether
// it covers the days still to run. Amounts without GST, like Meta's spend.
const budgetOf = (c, now = new Date()) => {
  if (c.mode === 'own_account') return null;
  // Paid ad budget, plus extra spend collected later / minus unused budget credited.
  const paid = c.payment?.status === 'paid' ? (c.pricing?.adBudget || 0) + (c.carry?.settled || 0) : 0;
  const spentOf = (r) => (c.platforms || []).reduce((t, p) => t + (r?.[p]?.spend || 0), 0);
  const spent = spentOf(c) + (c.history || []).reduce((t, h) => t + spentOf(h), 0);
  const running = c.status === 'live';
  const daysLeft = running && c.endDate ? Math.max(0, Math.ceil((new Date(c.endDate) - now) / DAY_MS)) : 0;
  const needed = (c.dailyBudget || 0) * daysLeft;
  const left = paid - spent;
  return {
    paid: Math.round(paid), spent: Math.round(spent), left: Math.round(left),
    usedPercent: paid ? Math.round((spent / paid) * 100) : null,
    dailyBudget: c.dailyBudget || 0, daysLeft, needed: Math.round(needed),
    // Paid money still unspent covers this many more days of ads.
    daysCovered: c.dailyBudget ? Math.max(0, left) / c.dailyBudget : null,
    shortfall: running ? Math.round(Math.max(0, needed - Math.max(0, left))) : 0
  };
};

const withAdLinks = async (campaigns) => {
  const own = campaigns.filter((c) => c.mode === 'own_account');
  const conns = own.length ? await AdConnection.find({ userId: { $in: [...new Set(own.map((c) => c.ownerUserId))] } }).lean() : [];
  const connOf = (c, platform) => conns.find((x) => x.userId === c.ownerUserId && x.platform === platform);
  return campaigns.map((c) => {
    const links = {};
    if (c.meta?.campaignId) {
      const act = (c.mode === 'own_account' ? connOf(c, 'meta')?.adAccountId : metaManaged().adAccountId) || '';
      const q = new URLSearchParams({ ...(act ? { act: act.replace(/^act_/, '') } : {}), selected_campaign_ids: c.meta.campaignId });
      links.meta = `https://adsmanager.facebook.com/adsmanager/manage/campaigns?${q}`;
      // Add money to the ad account (Meta has no API for this: billing page).
      if (act) links.metaBilling = `https://business.facebook.com/billing_hub/payment_settings/?asset_id=${act.replace(/^act_/, '')}`;
      if (c.meta.adId) links.metaAd = `https://adsmanager.facebook.com/adsmanager/manage/ads?${new URLSearchParams({ ...(act ? { act: act.replace(/^act_/, '') } : {}), selected_ad_ids: c.meta.adId })}`;
    }
    if (c.google?.campaignId) {
      const cid = (c.mode === 'own_account' ? connOf(c, 'google')?.adAccountId : googleManaged().customerId) || '';
      links.google = `https://ads.google.com/aw/adgroups?${new URLSearchParams({ campaignId: c.google.campaignId, ...(cid ? { __c: cid } : {}) })}`;
    }
    return { ...c, links };
  });
};

// ---------- Create a request ----------
const createCampaign = async ({ userId, propertyId, input }) => {
  const property = await Property.findById(propertyId);
  if (!property || (String(property.userId) !== String(userId) && !input.isAdmin)) throw httpError('Project not found', 404);
  if (property.status && property.status !== 'approved') throw httpError('Only approved projects can be promoted.');
  const p = pricing();
  const platforms = [...new Set((input.platforms || []).filter((x) => ['meta', 'google'].includes(x)))];
  if (!platforms.length) throw httpError('Choose Facebook/Instagram, Google or both.');
  const mode = input.mode === 'own_account' ? 'own_account' : 'managed';
  if (mode === 'own_account') {
    for (const platform of platforms) {
      const conn = await connectionFor(userId, platform);
      if (!conn || conn.status !== 'connected') throw httpError(`Connect your ${platform === 'meta' ? 'Facebook' : 'Google Ads'} account first (Ad Campaigns tab).`);
    }
  }
  const dailyBudget = Math.round(Number(input.dailyBudget) || 0);
  const days = Math.round(Number(input.days) || 0);
  if (dailyBudget < p.minDailyBudget) throw httpError(`Daily budget must be at least Rs ${p.minDailyBudget}.`);
  if (days < p.minDays || days > p.maxDays) throw httpError(`Run the campaign for ${p.minDays} to ${p.maxDays} days.`);
  const draft = await adDraft(property);
  const startDate = input.startDate ? new Date(input.startDate) : new Date();
  // Keep only one unpaid request per project. A builder who opens "Promote" and
  // doesn't finish paying (cancelled / failed payment) leaves an awaiting_payment
  // campaign behind; starting again would stack up duplicates (and none of them
  // was ever charged or sent to admin). Clear those before making the new one.
  await AdCampaign.deleteMany({ propertyId: String(property._id), ownerUserId: String(property.userId || userId), status: 'awaiting_payment' });
  // Extra ad spend of earlier campaigns is added; unused budget taken off.
  const { price, carryFrom } = adCarry.withCarry(quote({ mode, dailyBudget, days }), await adCarry.carryFor(String(property.userId || userId)));
  const campaign = await AdCampaign.create({
    propertyId: String(property._id),
    ownerUserId: String(property.userId || userId),
    projectName: property.projectName || 'Project',
    platforms,
    mode,
    dailyBudget,
    days,
    startDate,
    endDate: new Date(startDate.getTime() + days * 86400000),
    radiusKm: Math.min(80, Math.max(2, Number(input.radiusKm) || 15)),
    detailedTargeting: cleanTargeting(input.detailedTargeting),
    location: draft.location,
    headline: String(input.headline || draft.headline).slice(0, 80),
    primaryText: String(input.primaryText || draft.primaryText).slice(0, 600),
    description: String(input.description || draft.description).slice(0, 120),
    imageUrl: mediaUrl(input.imageUrl) || draft.imageUrl,
    mediaType: input.mediaType === 'video' && mediaUrl(input.videoUrl) ? 'video' : 'image',
    videoUrl: input.mediaType === 'video' ? mediaUrl(input.videoUrl) : '',
    videoSourceUrl: input.mediaType === 'video' ? (mediaUrl(input.videoSourceUrl) || mediaUrl(input.videoUrl)) : '',
    landingUrl: draft.landingUrl,
    offer: String(input.offer || '').slice(0, 60),
    pricing: price,
    carryFrom,
    payment: { status: price.total > 0 ? 'created' : 'not_required' },
    status: price.total > 0 ? 'awaiting_payment' : 'in_review'
  });
  if (price.total <= 0) await adCarry.settleCarry(carryFrom); // the credit covered it
  return campaign;
};

// Collapse abandoned / failed-payment requests to one per project: keep the newest
// awaiting_payment campaign for each property and delete the older ones. None was
// ever charged or sent to admin, so this only tidies the list. Self-heals lists
// that already stacked up duplicates (called when the builder opens the tab).
const pruneUnpaidDuplicates = async (ownerUserId) => {
  const unpaid = await AdCampaign.find({ ownerUserId: String(ownerUserId), status: 'awaiting_payment' })
    .sort({ createdAt: -1 }).select('_id propertyId').lean();
  const seen = new Set();
  const stale = [];
  for (const c of unpaid) {
    const key = String(c.propertyId);
    if (seen.has(key)) stale.push(c._id); else seen.add(key);
  }
  if (stale.length) await AdCampaign.deleteMany({ _id: { $in: stale } });
  return stale.length;
};

// ---------- Payment (Razorpay) ----------
const createPaymentOrder = async (campaign) => {
  if (campaign.status !== 'awaiting_payment') throw httpError('This campaign does not need a payment now.');
  if (!isRazorpayConfigured()) throw httpError('Online payment is not set up on the server. Contact HomeFeet.', 503);
  // The carry-over may have changed since the campaign was made: use today's.
  const base = { adBudget: campaign.pricing.adBudget || 0, serviceFee: campaign.pricing.serviceFee || 0, gst: campaign.pricing.gst || 0, gstBase: campaign.pricing.gstBase || 'fee' };
  base.total = base.adBudget + base.serviceFee + base.gst;
  const { price, carryFrom } = adCarry.withCarry(base, await adCarry.carryFor(campaign.ownerUserId));
  campaign.pricing = price;
  campaign.carryFrom = carryFrom;
  campaign.markModified('pricing');
  if (price.total <= 0) {
    campaign.payment = { status: 'not_required', orderId: '', paymentId: '', paidAt: null };
    campaign.status = 'in_review';
    await campaign.save();
    await adCarry.settleCarry(carryFrom);
    return { noPayment: true, campaign };
  }
  const res = await razorpayApi.post('/orders', {
    amount: Math.round(campaign.pricing.total * 100),
    currency: 'INR',
    receipt: `ad_${String(campaign._id).slice(-12)}`,
    notes: { adCampaignId: String(campaign._id), project: campaign.projectName }
  });
  campaign.payment.orderId = res.data.id;
  await campaign.save();
  return { keyId, order: res.data };
};

const verifyPayment = async (campaign, { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature }) => {
  if (!orderId || !paymentId || !signature) throw httpError('Missing payment details.');
  if (orderId !== campaign.payment.orderId) throw httpError('This payment is for a different order.');
  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  if (expected !== signature) throw httpError('Payment verification failed.');
  campaign.payment.status = 'paid';
  campaign.payment.paymentId = paymentId;
  campaign.payment.paidAt = new Date();
  campaign.status = 'in_review';
  await campaign.save();
  await adCarry.settleCarry(campaign.carryFrom);
  return campaign;
};

// Meta's "object does not exist" errors name an id but not what to fix.
const explainLaunchError = (platform, message, creds, mode) => {
  if (platform !== 'meta') return message;
  const m = String(message).match(/'(act_)?(\d+)' does not exist/);
  if (!m) return message;
  const own = mode === 'own_account';
  if (m[1] || m[2] === String(creds?.adAccountId)) {
    return own
      ? `The builder's ad account ${m[2]} cannot be used. Ask them to reconnect Facebook and pick an ad account they manage.`
      : `Ad account ${m[2]} cannot be used: either META_ADS_ACCOUNT_ID is not the ad account id (copy the number after act= in Ads Manager), or the system user behind META_ADS_ACCESS_TOKEN was not given this ad account (Business settings > System users > Assign assets, then generate a new token).`;
  }
  if (m[2] === String(creds?.pageId)) {
    if (!own && String(creds.pageId) !== String(metaManaged().pageId)) {
      return `The builder's Facebook Page ${m[2]} cannot be used by HomeFeet: they must share it again (Ad Campaigns > Your Facebook Page), and it must be assigned to the system user. Or let them switch back to the HomeFeet Page.`;
    }
    return own
      ? `The builder's Facebook Page ${m[2]} cannot be used. Ask them to reconnect Facebook and pick their Page.`
      : `Facebook Page ${m[2]} cannot be used: check META_ADS_PAGE_ID and give the system user full control of this Page, then generate a new token.`;
  }
  return message;
};

// A campaign approved after its start date: start now and keep the number of
// days that was paid for (ad platforms refuse an end date in the past).
const DAY_MS = 86400000;
const freshDates = (campaign) => {
  if (campaign.platforms.some((p) => campaign[p]?.campaignId)) return; // already running somewhere
  const now = new Date();
  const start = campaign.startDate ? new Date(campaign.startDate) : null;
  if (start && start > now) return;
  campaign.startDate = now;
  campaign.endDate = new Date(now.getTime() + campaign.days * DAY_MS);
};

// ---------- Launch ----------
// manual: { meta: { campaignId, formId, adId }, google: { campaignId } } typed
// by admin after creating the ads by hand (Phase 1).
const launchCampaign = async (campaign, { manual } = {}) => {
  if (!['in_review', 'paused'].includes(campaign.status) && !(manual && campaign.status === 'live')) {
    throw httpError(`A ${campaign.status.replace('_', ' ')} campaign cannot be launched.`);
  }
  if (manual) {
    for (const platform of campaign.platforms) {
      const ids = manual[platform] || {};
      for (const k of ['campaignId', 'formId', 'adId', 'adSetId']) if (ids[k] !== undefined) campaign[platform][k] = String(ids[k]).trim();
      campaign[platform].status = 'ACTIVE';
      campaign[platform].error = '';
    }
    campaign.launchMethod = 'manual';
    campaign.status = 'live';
    campaign.launchedAt = campaign.launchedAt || new Date();
    campaign.statusNote = '';
    await campaign.save();
    return { campaign, errors: [] };
  }

  const property = await Property.findById(campaign.propertyId);
  if (!property) throw httpError('Project not found', 404);
  freshDates(campaign);
  // Not created on Facebook yet: run it under the builder's own Page if they
  // shared one with HomeFeet (else HomeFeet's Page).
  if (campaign.mode !== 'own_account' && campaign.platforms.includes('meta') && !campaign.meta?.campaignId) {
    const page = await require('./builderPage').adPageFor(campaign.ownerUserId);
    campaign.metaPage = page ? { id: page.id, name: page.name } : { id: '', name: '' };
  }
  const share = campaign.platforms.length > 1 ? campaign.dailyBudget / campaign.platforms.length : campaign.dailyBudget;
  const errors = [];
  let launched = 0;
  for (const platform of campaign.platforms) {
    if (campaign[platform].campaignId) { launched += 1; continue; } // already created
    const creds = await credsFor(campaign, platform);
    if (!creds) {
      errors.push(`${platform === 'meta' ? 'Facebook/Instagram' : 'Google'}: automatic launch is not set up (${(campaign.mode === 'own_account' ? 'builder account not connected' : readiness()[platform === 'meta' ? 'metaAutomatic' : 'googleAutomatic'].join(', '))}). Create it by hand and enter its ids.`);
      continue;
    }
    try {
      const ids = platform === 'meta'
        ? await metaAds.launchOnMeta(creds, campaign, property, share)
        : await googleAds.launchOnGoogle(creds, campaign, property, share);
      Object.assign(campaign[platform], { campaignId: ids.campaignId || '', adSetId: ids.adSetId || '', adId: ids.adId || '', formId: ids.formId || '', extra: ids.extra || null, status: 'ACTIVE', error: '' });
      launched += 1;
    } catch (err) {
      const message = explainLaunchError(platform, err.message, creds, campaign.mode);
      campaign[platform].error = message;
      errors.push(`${platform === 'meta' ? 'Facebook/Instagram' : 'Google'}: ${message}`);
    }
  }
  if (launched) {
    campaign.status = 'live';
    campaign.launchMethod = 'api';
    campaign.launchedAt = campaign.launchedAt || new Date();
    campaign.statusNote = '';
  }
  await campaign.save();
  return { campaign, errors };
};

// ---------- Launch again (admin) ----------
// The ad was deleted in Ads Manager by mistake, or ended without running:
// keep the old ids in history, switch the old campaign off (if it still
// exists), and launch a new one for the same budget and number of days.
const RELAUNCHABLE = ['live', 'paused', 'ended'];
// formId: reuse this lead form ('' = create a new one).
const relaunchCampaign = async (campaign, { reason, formId } = {}) => {
  if (!RELAUNCHABLE.includes(campaign.status)) throw httpError('Only a launched campaign can be launched again.');
  if (!campaign.platforms.some((p) => campaign[p]?.campaignId)) throw httpError('This campaign was never created on Facebook/Google. Use "Approve & launch" instead.');
  for (const platform of campaign.platforms) {
    const id = campaign[platform].campaignId;
    const creds = id && campaign.launchMethod === 'api' ? await credsFor(campaign, platform) : null;
    if (creds) {
      await (platform === 'meta' ? metaAds.setMetaStatus(creds, id, false) : googleAds.setGoogleStatus(creds, id, false)).catch(() => {}); // gone already = fine
    }
  }
  const plain = (r) => (r && typeof r.toObject === 'function' ? r.toObject() : { ...(r || {}) });
  campaign.history = [...(campaign.history || []), {
    at: new Date(), startDate: campaign.startDate, endDate: campaign.endDate, reason: String(reason || '').slice(0, 200),
    meta: plain(campaign.meta), google: plain(campaign.google)
  }];
  const reuseForm = String(formId || '').replace(/\D/g, '');
  campaign.meta = reuseForm ? { formId: reuseForm } : {};
  campaign.google = {};
  campaign.startDate = null; // freshDates: starts now, same number of days
  campaign.status = 'in_review';
  campaign.launchMethod = '';
  campaign.statusNote = '';
  if (campaign.mediaChange?.status && campaign.mediaChange.status !== 'saved') campaign.mediaChange = { ...plain(campaign.mediaChange), status: '', note: '' };
  // Two-step relaunch: reopen for review (unlocked) instead of launching straight
  // away, so the admin can set detailed targeting, dates and the Page for the new
  // campaign first. "Approve & launch" then creates the fresh Facebook/Google ads.
  campaign.statusNote = 'Reopened as a new campaign — set targeting if you want, then Approve & launch.';
  await campaign.save();
  return { campaign, errors: [], reopened: true };
};

// ---------- Continue the same campaign / Extend (add days) ----------
// Keeps the SAME Facebook/Google campaign, ad, lead form and history: moves
// its end date to `days` days after today (or after the current end date if
// that is still ahead) and switches it back on. For a campaign that stopped
// when the Facebook balance ran out, or ended, or the builder paid for more
// days. ("Launch again" instead makes a brand-new campaign.)
const CONTINUABLE = ['live', 'paused', 'ended'];

const continueCampaign = async (campaign, { days, by = 'admin', reason = '', paymentId = '', amount = 0, carryOver = 0 } = {}) => {
  if (!CONTINUABLE.includes(campaign.status)) throw httpError('Only a launched campaign can be continued.');
  if (!campaign.platforms.some((p) => campaign[p]?.campaignId)) throw httpError('This campaign was never created on Facebook/Google. Use "Approve & launch" instead.');
  const p = pricing();
  const add = Math.round(Number(days) || 0);
  if (add < 1 || add > p.maxDays) throw httpError(`Add 1 to ${p.maxDays} days.`);

  const now = new Date();
  const before = campaign.endDate ? new Date(campaign.endDate) : now;
  const endDate = new Date(Math.max(now.getTime(), before.getTime()) + add * DAY_MS);
  const errors = [];
  let manual = false;
  for (const platform of campaign.platforms) {
    const ids = campaign[platform] || {};
    if (!ids.campaignId) continue;
    const creds = campaign.launchMethod === 'api' ? await credsFor(campaign, platform) : null;
    if (!creds) { manual = true; continue; } // made by hand: admin changes the end date in the ad tool
    try {
      if (platform === 'meta') await metaAds.extendMetaCampaign(creds, ids, endDate);
      else await googleAds.extendGoogleCampaign(creds, ids.campaignId, endDate);
      campaign[platform].status = 'ACTIVE';
      campaign[platform].error = '';
    } catch (err) {
      const message = explainLaunchError(platform, err.message, creds, campaign.mode);
      campaign[platform].error = `Could not continue: ${message}`;
      errors.push(`${platform === 'meta' ? 'Facebook/Instagram' : 'Google'}: ${message}`);
    }
  }
  // Nothing could be switched on and nobody paid: change nothing.
  if (by !== 'builder' && errors.length && errors.length === campaign.platforms.filter((pl) => campaign[pl]?.campaignId).length) {
    await campaign.save();
    throw httpError(errors.join(' · '), 502);
  }
  campaign.extensions = [...(campaign.extensions || []), {
    at: now, days: add, by, reason: String(reason || '').slice(0, 200), paymentId, amount, carryOver, endDateBefore: before, endDateAfter: endDate, errors
  }];
  if (!campaign.startDate) campaign.startDate = now;
  campaign.endDate = endDate;
  campaign.days = (campaign.days || 0) + add;
  campaign.status = 'live';
  campaign.statusNote = manual ? `Continued to ${endDate.toISOString().slice(0, 10)}: change the end date in Ads Manager / Google Ads and switch the ad on.` : '';
  await campaign.save();
  return { campaign, errors, manual };
};

// What adding `days` costs: the same daily budget + service fee + GST in
// HomeFeet's account; in the builder's own account only the extend fee
// (they pay Facebook/Google for the ads themselves).
const extensionQuote = (campaign, days) => {
  if (campaign.mode !== 'own_account') return quote({ mode: 'managed', dailyBudget: campaign.dailyBudget, days });
  const p = pricing();
  const gst = Math.round(p.ownAccountExtendFee * p.gstPercent / 100);
  return { adBudget: 0, serviceFee: p.ownAccountExtendFee, gst, total: p.ownAccountExtendFee + gst };
};

// Builder: "Extend / add days". Free -> applied now; else a Razorpay order.
const createExtensionOrder = async (campaign, { days } = {}) => {
  if (!CONTINUABLE.includes(campaign.status)) throw httpError('Only a launched campaign can be extended.');
  if (!campaign.platforms.some((pl) => campaign[pl]?.campaignId)) throw httpError('This campaign has not started yet. Use "Edit ad" to change its dates.');
  const p = pricing();
  const add = Math.round(Number(days) || 0);
  if (add < 1 || add > p.maxDays) throw httpError(`Add 1 to ${p.maxDays} days.`);
  const { price, carryFrom } = adCarry.withCarry(extensionQuote(campaign, add), await adCarry.carryFor(campaign.ownerUserId));
  if (price.total <= 0) {
    const done = await continueCampaign(campaign, { days: add, by: 'builder', reason: price.carryOver ? 'Extended (paid from unused ad budget)' : 'Extended by the builder', carryOver: (price.carryOver || 0) + (price.carryGst || 0) });
    await adCarry.settleCarry(carryFrom);
    return { applied: true, ...done };
  }
  if (!isRazorpayConfigured()) throw httpError('Online payment is not set up on the server. Contact HomeFeet.', 503);
  const res = await razorpayApi.post('/orders', {
    amount: Math.round(price.total * 100),
    currency: 'INR',
    receipt: `adx_${String(campaign._id).slice(-12)}`,
    notes: { adCampaignId: String(campaign._id), project: campaign.projectName, extendDays: String(add) }
  });
  campaign.extension = { status: 'created', days: add, pricing: price, carryFrom, orderId: res.data.id };
  campaign.markModified('extension');
  await campaign.save();
  return { keyId, order: res.data, pricing: price, days: add };
};

const verifyExtensionPayment = async (campaign, { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature }) => {
  if (!orderId || !paymentId || !signature) throw httpError('Missing payment details.');
  // Plain copy: the subdocument is replaced below.
  const ext = campaign.extension?.toObject ? campaign.extension.toObject() : (campaign.extension || {});
  if (ext.status !== 'created' || orderId !== ext.orderId) throw httpError('This payment is for a different order.');
  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  if (expected !== signature) throw httpError('Payment verification failed.');
  // Paid: count the money, then continue the same campaign.
  const price = ext.pricing || {};
  // Ad budget / fee / GST belong to this campaign; the carry-over is settled
  // on the campaigns it came from (not added to this one's ad budget).
  for (const k of ['adBudget', 'serviceFee', 'gst', 'total']) campaign.pricing[k] = (campaign.pricing[k] || 0) + (Number(price[k]) || 0);
  campaign.markModified('pricing');
  const carryFrom = ext.carryFrom || [];
  campaign.extension = { status: 'applied', days: ext.days, pricing: price, carryFrom, orderId };
  campaign.markModified('extension');
  const done = await continueCampaign(campaign, { days: ext.days, by: 'builder', reason: 'Paid to add days', paymentId, amount: Number(price.total) || 0, carryOver: (Number(price.carryOver) || 0) + (Number(price.carryGst) || 0) });
  await adCarry.settleCarry(carryFrom);
  return done;
};

// ---------- New banner / video for an existing campaign ----------
// Before launch the new media is simply used at launch. On a running
// Facebook/Instagram ad made through the API it is swapped in automatically
// (in the background: a video can take a minute or two at Meta); an ad made
// by hand is flagged for HomeFeet to swap in Ads Manager. Google Search ads
// are text, so they are not affected.
const MEDIA_EDITABLE = ['awaiting_payment', 'in_review', 'live', 'paused'];

const changeMedia = async (campaign, input = {}) => {
  if (!MEDIA_EDITABLE.includes(campaign.status)) throw httpError(campaign.status === 'ended' ? 'This campaign has ended. Start a new one with the new banner/video.' : 'This campaign was not approved, so its banner cannot be changed.');
  if (campaign.mediaChange?.status === 'applying') throw httpError('The last change is still being applied. Try again in a minute.');
  const mediaType = input.mediaType === 'video' ? 'video' : 'image';
  const imageUrl = mediaUrl(input.imageUrl) || campaign.imageUrl;
  const videoUrl = mediaType === 'video' ? mediaUrl(input.videoUrl) : '';
  if (!imageUrl) throw httpError('Choose or upload a banner image.');
  if (mediaType === 'video' && !videoUrl) throw httpError('Upload the video first.');
  if (mediaType === campaign.mediaType && imageUrl === campaign.imageUrl && videoUrl === (campaign.videoUrl || '')) {
    throw httpError('That is the same banner/video the ad already uses.');
  }

  const previous = [{ mediaType: campaign.mediaType, imageUrl: campaign.imageUrl, videoUrl: campaign.videoUrl, at: new Date() }, ...(campaign.mediaChange?.previous || [])].slice(0, 10);
  campaign.mediaType = mediaType;
  campaign.imageUrl = imageUrl;
  campaign.videoUrl = videoUrl;
  campaign.videoSourceUrl = mediaType === 'video' ? (mediaUrl(input.videoSourceUrl) || videoUrl) : '';

  return applyToRunningAd(campaign, { kind: 'media', previous });
};

// After the builder changes the ad (banner/video or text): before launch it is
// simply used at launch; on a Facebook ad made through the API the ad gets a
// new creative in the background; an ad made by hand is flagged for HomeFeet.
const applyToRunningAd = async (campaign, { kind, previous }) => {
  const what = kind === 'media' ? `new ${campaign.mediaType === 'video' ? 'video' : 'banner'}` : 'new ad text';
  const onMeta = campaign.platforms.includes('meta');
  const launchedOnMeta = onMeta && Boolean(campaign.meta?.campaignId || campaign.meta?.adId);
  const launchedOnGoogle = campaign.platforms.includes('google') && Boolean(campaign.google?.campaignId);
  const googleNote = !campaign.platforms.includes('google') ? ''
    : kind === 'media' ? ' Google Search ads are text only, so they stay as they are.'
      : launchedOnGoogle ? ' HomeFeet will update the Google ad text too.' : '';
  let status; let note;
  let creds = null;
  if (!launchedOnMeta) {
    if (kind === 'text' && launchedOnGoogle) {
      status = 'needs_admin';
      note = `Saved. HomeFeet will update the Google ad text shortly.${onMeta ? ` The ${what} will be used on Facebook & Instagram when that ad goes live.` : ''}`;
    } else {
      status = 'saved';
      note = onMeta ? `Saved. The ${what} will be used when the ad goes live.` : `Saved.${googleNote}`;
    }
  } else if (campaign.launchMethod === 'api' && campaign.meta.adId && (creds = await credsFor(campaign, 'meta'))) {
    status = 'applying';
    note = `Updating your Facebook & Instagram ad…${googleNote}`;
  } else {
    status = 'needs_admin';
    note = `Saved. HomeFeet will put the ${what} on your Facebook & Instagram ad shortly.${googleNote}`;
  }
  campaign.mediaChange = { status, note, kind, at: new Date(), previous: previous || campaign.mediaChange?.previous || [] };
  campaign.markModified('mediaChange');
  await campaign.save();

  if (status === 'applying') {
    const id = campaign._id;
    metaAds.replaceMetaCreative(creds, campaign)
      .then(() => AdCampaign.updateOne({ _id: id }, { $set: {
        // Google text still needs HomeFeet: keep it on the admin list.
        'mediaChange.status': kind === 'text' && launchedOnGoogle ? 'needs_admin' : 'updated',
        'mediaChange.note': `Your Facebook & Instagram ad now uses the ${what}. Facebook checks the changed ad again, usually within a few hours.${googleNote}`,
        'meta.error': ''
      } }))
      .catch((err) => {
        console.error('[ad change]', err.message);
        return AdCampaign.updateOne({ _id: id }, { $set: {
          'mediaChange.status': 'failed',
          'mediaChange.note': `Facebook did not take the ${what} yet (${err.message}). HomeFeet will update the ad for you.`
        } });
      });
  }
  return campaign;
};

// ---------- Rename the project ----------
// Fix a typo in the project name. Updates the campaign, its listing (Property),
// and swaps the old name for the new one in the ad headline / text / description
// (so the auto-created lead form and the ad all read the new name). Allowed at any
// status; a live Facebook/Google ad keeps its old name until relaunched.
const renameCampaign = async (campaign, nameIn) => {
  const name = String(nameIn || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (name.length < 2) throw httpError('Enter the new project name.');
  const old = String(campaign.projectName || '').trim();
  if (name === old) return { campaign };
  campaign.projectName = name;
  if (old.length >= 2) {
    for (const k of ['headline', 'primaryText', 'description']) {
      if (campaign[k]) campaign[k] = String(campaign[k]).split(old).join(name);
    }
  }
  await campaign.save();
  if (campaign.propertyId) await Property.updateOne({ _id: campaign.propertyId }, { $set: { projectName: name } }).catch(() => {});
  return { campaign };
};

// ---------- Edit the campaign (dates, area, ad text, budget before payment) ----------
const editCampaign = async (campaign, input = {}) => {
  if (!MEDIA_EDITABLE.includes(campaign.status)) throw httpError(campaign.status === 'ended' ? 'This campaign has ended. Start a new one instead.' : 'This campaign was not approved, so it cannot be edited.');
  if (campaign.mediaChange?.status === 'applying') throw httpError('The last change is still being applied. Try again in a minute.');
  const launched = campaign.platforms.some((p) => campaign[p]?.campaignId);
  const has = (k) => input[k] !== undefined && input[k] !== null;
  const changed = [];

  // Ad text
  const text = {
    headline: [80, 'Headline'], primaryText: [600, 'Main text'], description: [120, 'Short description'], offer: [60, 'Offer']
  };
  let textChanged = false;
  for (const [k, [max, label]] of Object.entries(text)) {
    if (!has(k)) continue;
    const v = String(input[k]).replace(/\s+$/g, '').slice(0, max);
    if (!v.trim() && k !== 'offer' && k !== 'description') throw httpError(`${label} cannot be empty.`);
    if (v !== (campaign[k] || '')) { campaign[k] = v; textChanged = true; changed.push(label.toLowerCase()); }
  }

  // Start date and area: only before the ad is created on Facebook/Google.
  if (has('startDate') && input.startDate) {
    const start = new Date(input.startDate);
    if (Number.isNaN(start.getTime())) throw httpError('Choose a valid start date.');
    const sameDay = campaign.startDate && new Date(campaign.startDate).toISOString().slice(0, 10) === start.toISOString().slice(0, 10);
    if (!sameDay) {
      if (launched) throw httpError('The start date cannot change after the ad has started. Pause it, or start a new campaign.');
      const today = new Date(); today.setHours(0, 0, 0, 0);
      if (start < today) throw httpError('The start date cannot be in the past.');
      campaign.startDate = start;
      changed.push('dates');
    }
  }
  if (has('radiusKm')) {
    const r = Math.min(80, Math.max(2, Math.round(Number(input.radiusKm) || 15)));
    if (r !== campaign.radiusKm) {
      if (launched) throw httpError('The area cannot change after the ad has started.');
      campaign.radiusKm = r;
      changed.push('area');
    }
  }
  if (has('detailedTargeting')) {
    const t = cleanTargeting(input.detailedTargeting);
    const cur = campaign.detailedTargeting || { mode: 'off', interests: [] };
    if (JSON.stringify(t) !== JSON.stringify({ mode: cur.mode, interests: (cur.interests || []).map((i) => ({ id: i.id, name: i.name })) })) {
      if (launched) throw httpError('Targeting cannot change after the ad has started. Pause it, or start a new campaign.');
      campaign.detailedTargeting = t;
      changed.push('targeting');
    }
  }

  // Budget and days (or end date). Before paying: the price changes. After
  // paying: the paid ad budget is spread over the new number of days.
  const p = pricing();
  if (has('dailyBudget') || has('days') || (has('endDate') && input.endDate)) {
    let days = has('days') ? Math.round(Number(input.days) || 0) : campaign.days;
    if (has('endDate') && input.endDate) {
      const end = new Date(input.endDate);
      if (Number.isNaN(end.getTime())) throw httpError('Choose a valid end date.');
      const start = new Date(new Date(campaign.startDate || Date.now()).toISOString().slice(0, 10));
      days = Math.round((new Date(end.toISOString().slice(0, 10)) - start) / DAY_MS);
      if (days < 1) throw httpError('The end date must be after the start date.');
    }
    let dailyBudget = has('dailyBudget') ? Math.round(Number(input.dailyBudget) || 0) : campaign.dailyBudget;
    if (dailyBudget !== campaign.dailyBudget || days !== campaign.days) {
      if (launched) throw httpError('The dates cannot change after the ad has started. Pause it, or start a new campaign.');
      if (days < p.minDays || days > p.maxDays) throw httpError(`Run the campaign for ${p.minDays} to ${p.maxDays} days.`);
      if (campaign.status === 'awaiting_payment') {
        if (dailyBudget < p.minDailyBudget) throw httpError(`Daily budget must be at least Rs ${p.minDailyBudget}.`);
        Object.assign(campaign, { dailyBudget, days, pricing: quote({ mode: campaign.mode, dailyBudget, days }) });
        campaign.payment = { status: campaign.pricing.total > 0 ? 'created' : 'not_required', orderId: '', paymentId: '', paidAt: null };
        if (campaign.pricing.total === 0) campaign.status = 'in_review';
        changed.push('budget');
      } else {
        if (dailyBudget !== campaign.dailyBudget) throw httpError('The daily budget cannot change after payment. Change the end date to spread the same budget over more or fewer days.');
        if (campaign.mode === 'managed' && campaign.pricing?.adBudget) {
          dailyBudget = Math.floor(campaign.pricing.adBudget / days);
          if (dailyBudget < p.minDailyBudget) {
            throw httpError(`The paid ad budget (Rs ${campaign.pricing.adBudget}) over ${days} days is only Rs ${dailyBudget}/day; the minimum is Rs ${p.minDailyBudget}/day. Choose an earlier end date.`);
          }
        }
        Object.assign(campaign, { dailyBudget, days });
        changed.push('dates');
      }
    }
  }
  if (!changed.length) throw httpError('Nothing was changed.');
  // Only when the dates were edited (a continued campaign's end date is not
  // simply start + days).
  if (changed.includes('dates') && campaign.startDate) campaign.endDate = new Date(new Date(campaign.startDate).getTime() + campaign.days * DAY_MS);
  // An earlier launch error (e.g. old dates) is likely fixed by the edit.
  for (const pl of campaign.platforms) if (!campaign[pl].campaignId) campaign[pl].error = '';

  if (textChanged && launched) return applyToRunningAd(campaign, { kind: 'text' });
  await campaign.save();
  return campaign;
};

// Admin: the new media was swapped by hand in Ads Manager, or retry the API.
const finishMediaChange = async (campaign, { retry } = {}) => {
  if (!['needs_admin', 'failed'].includes(campaign.mediaChange?.status)) throw httpError('There is no banner change waiting for this campaign.');
  if (retry) {
    const creds = campaign.launchMethod === 'api' ? await credsFor(campaign, 'meta') : null;
    if (!creds) throw httpError('This ad was not created through the API, so update it in Ads Manager and click "Done".');
    if (!campaign.meta?.adId) throw httpError('Only the Facebook ad can be updated automatically. Update the Google ad and click "Done".');
    await metaAds.replaceMetaCreative(creds, campaign);
  }
  campaign.mediaChange.status = 'updated';
  campaign.mediaChange.note = campaign.mediaChange.kind === 'text' ? 'Your ad now uses the new text.' : `Your Facebook & Instagram ad now uses the new ${campaign.mediaType === 'video' ? 'video' : 'banner'}.`;
  campaign.markModified('mediaChange');
  await campaign.save();
  return campaign;
};

// ---------- Pause / resume (builder or admin) ----------
const setActive = async (campaign, active) => {
  if (active && campaign.status !== 'paused') throw httpError('Only a paused campaign can be resumed.');
  if (!active && campaign.status !== 'live') throw httpError('Only a live campaign can be paused.');
  const errors = [];
  for (const platform of campaign.platforms) {
    const id = campaign[platform].campaignId;
    const creds = id && campaign.launchMethod === 'api' ? await credsFor(campaign, platform) : null;
    if (!creds) continue; // launched by hand: admin pauses it in the ad tool
    try {
      if (platform === 'meta') await metaAds.setMetaStatus(creds, id, active);
      else await googleAds.setGoogleStatus(creds, id, active);
      campaign[platform].status = active ? 'ACTIVE' : 'PAUSED';
    } catch (err) {
      errors.push(`${platform}: ${err.message}`);
    }
  }
  if (errors.length && errors.length === campaign.platforms.length) throw httpError(errors.join(' · '), 502);
  campaign.status = active ? 'live' : 'paused';
  await campaign.save();
  return { campaign, errors, manual: campaign.launchMethod !== 'api' };
};

// ---------- Results ----------
const syncResults = async (campaign) => {
  for (const platform of campaign.platforms) {
    const id = campaign[platform].campaignId;
    if (!id) continue;
    const creds = await credsFor(campaign, platform);
    if (!creds) continue;
    try {
      const r = platform === 'meta' ? await metaAds.metaResults(creds, id) : await googleAds.googleResults(creds, id);
      Object.assign(campaign[platform], r, { syncedAt: new Date(), error: '' });
    } catch (err) {
      campaign[platform].error = err.message;
    }
  }
  if (['live', 'paused'].includes(campaign.status) && campaign.endDate && campaign.endDate < new Date()) campaign.status = 'ended';
  await campaign.save();
  return campaign;
};

// Called by the 10-minute cycle: refresh live campaigns' results hourly and
// close campaigns whose end date has passed.
const syncAllCampaigns = async () => {
  const hourAgo = new Date(Date.now() - 3600000);
  const list = await AdCampaign.find({
    status: { $in: ['live', 'paused'] },
    $or: [{ 'meta.syncedAt': null }, { 'meta.syncedAt': { $lt: hourAgo } }, { endDate: { $lt: new Date() } }]
  }).limit(50);
  for (const c of list) await syncResults(c).catch((err) => console.error('[ad sync]', err.message));
  return list.length;
};

// Admin types results for a campaign launched by hand.
const setManualResults = async (campaign, platform, values) => {
  if (!campaign.platforms.includes(platform)) throw httpError('That platform is not in this campaign.');
  for (const k of ['spend', 'impressions', 'clicks', 'leads']) if (values[k] !== undefined) campaign[platform][k] = Math.max(0, Number(values[k]) || 0);
  campaign[platform].syncedAt = new Date();
  await campaign.save();
  return campaign;
};

const rejectCampaign = async (campaign, reason) => {
  if (['live', 'ended'].includes(campaign.status)) throw httpError('Pause or end a live campaign instead of rejecting it.');
  campaign.status = 'rejected';
  campaign.statusNote = String(reason || 'Not approved').slice(0, 300);
  await campaign.save();
  return campaign;
};

const endCampaign = async (campaign) => {
  if (campaign.status === 'live') await setActive(campaign, false).catch(() => {});
  campaign.status = 'ended';
  await campaign.save();
  return campaign;
};

module.exports = {
  budgetOf,
  adDraft, createCampaign, createPaymentOrder, verifyPayment, launchCampaign, setActive, syncResults,
  syncAllCampaigns, setManualResults, rejectCampaign, endCampaign, connectionFor, changeMedia, finishMediaChange, editCampaign, renameCampaign, withAdLinks, relaunchCampaign,
  continueCampaign, extensionQuote, createExtensionOrder, verifyExtensionPayment, pruneUnpaidDuplicates
};
