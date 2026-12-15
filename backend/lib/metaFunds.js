// Admin "Meta funds" tracker: is there enough money in HomeFeet's Meta ad
// account to keep the live HomeFeet-account campaigns running? Meta has no
// API to add funds, so this only reads and warns; the admin tops up on Meta.
const AdCampaign = require('../models/AdCampaign');
const { metaManaged, portalManaged, env } = require('./adsConfig');
const metaAds = require('./metaAds');
const User = require('../models/User');

const DAY = 24 * 3600 * 1000;

// "Available balance (₹1,240.00 INR)" -> 1240
const amountIn = (text) => {
  const m = String(text || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
};

// The ad account as Meta sees it (amounts from Meta are in paise).
const readAccount = async () => {
  const { token, adAccountId } = metaManaged();
  if (!token || !adAccountId) return { error: 'META_ADS_ACCOUNT_ID / META_ADS_ACCESS_TOKEN not set on the server.' };
  try {
    const a = await metaAds.call('GET', `act_${adAccountId}`, {
      fields: 'name,currency,account_status,disable_reason,is_prepay_account,balance,amount_spent,spend_cap,funding_source_details'
    }, token);
    const display = a.funding_source_details?.display_string || '';
    const prepaid = Boolean(a.is_prepay_account);
    return {
      id: adAccountId,
      name: a.name || '',
      currency: a.currency || 'INR',
      active: Number(a.account_status) === 1,
      accountStatus: Number(a.account_status) || 0,
      prepaid,
      paymentMethod: display,
      // Prepaid: what is left. Card/UPI auto-pay: nothing to top up.
      available: prepaid ? amountIn(display) : null,
      unbilled: Number(a.balance || 0) / 100,
      amountSpent: Number(a.amount_spent || 0) / 100,
      spendCap: Number(a.spend_cap || 0) / 100 || null,
      billingUrl: `https://business.facebook.com/billing_hub/payment_settings/?asset_id=${adAccountId}`
    };
  } catch (err) {
    return { error: `Could not read the ad account from Meta: ${err.message}` };
  }
};

const fundsSummary = async (now = new Date()) => {
  const gstPercent = Number(env('META_GST_PERCENT', '18')) || 0;
  const campaigns = await AdCampaign.find({ mode: 'managed', platforms: 'meta' })
    .select('projectName ownerUserId mode status dailyBudget platforms startDate endDate pricing payment meta google history').lean();

  // Live Facebook campaigns in HomeFeet's account: what they still need.
  const live = campaigns
    .filter((c) => c.status === 'live' && c.meta?.campaignId)
    .map((c) => {
      const perDay = c.dailyBudget / (c.platforms.length || 1);
      const daysLeft = c.endDate ? Math.max(0, Math.ceil((new Date(c.endDate) - now) / DAY)) : 0;
      return { id: String(c._id), projectName: c.projectName, perDay, daysLeft, needed: perDay * daysLeft, endDate: c.endDate };
    });
  // HomeFeet's own campaigns for builders, when they run on this same account.
  const sameAccount = portalManaged().adAccountId === metaManaged().adAccountId;
  const portal = !sameAccount ? [] : await require('../models/PortalCampaign').find({ status: 'live', 'meta.campaignId': { $ne: '' } }).select('name dailyBudget endDate').lean().catch(() => []);
  for (const c of portal) {
    const daysLeft = c.endDate ? Math.max(0, Math.ceil((new Date(c.endDate) - now) / DAY)) : 0;
    live.push({ id: `portal:${c._id}`, projectName: `HomeFeet for builders: ${c.name}`, perDay: c.dailyBudget, daysLeft, needed: c.dailyBudget * daysLeft, endDate: c.endDate });
  }
  const withGst = (n) => Math.round(n * (1 + gstPercent / 100));
  const perDay = live.reduce((t, c) => t + c.perDay, 0);
  const neededTillEnd = live.reduce((t, c) => t + c.needed, 0);

  // Builders' ad money vs what Meta has spent (all HomeFeet-account campaigns).
  const metaShare = (c) => (c.pricing?.adBudget || 0) / (c.platforms.length || 1);
  const paid = campaigns.filter((c) => ['paid', 'not_required'].includes(c.payment?.status));
  const receivedForMeta = paid.reduce((t, c) => t + (c.payment?.status === 'paid' ? metaShare(c) : 0), 0);
  const spentOnMeta = campaigns.reduce((t, c) => t + (c.meta?.spend || 0) + (c.history || []).reduce((h, r) => h + (r.meta?.spend || 0), 0), 0);

  // Project-wise: each campaign's paid ad money vs spend (same as the builder sees).
  const { budgetOf } = require('./adCampaigns');
  const owners = await User.find({ _id: { $in: [...new Set(campaigns.map((c) => c.ownerUserId))] } }).select('firstName lastName builderCompanyName').lean().catch(() => []);
  const ownerName = Object.fromEntries(owners.map((u) => [String(u._id), u.builderCompanyName || [u.firstName, u.lastName].filter(Boolean).join(' ')]));
  const projects = campaigns
    .filter((c) => c.status !== 'rejected' && c.status !== 'awaiting_payment')
    .map((c) => ({ id: String(c._id), projectName: c.projectName, owner: ownerName[c.ownerUserId] || '', status: c.status, endDate: c.endDate, ...budgetOf(c, now), nextBill: Math.round(require('./adCarry').outstandingOf(c)) }))
    .sort((a, b) => (a.status === 'live' ? 0 : 1) - (b.status === 'live' ? 0 : 1));

  const account = await readAccount();
  const available = account.available;
  const daysCovered = available != null && perDay > 0 ? available / withGst(perDay) : null;
  const topUp = available != null ? Math.max(0, withGst(neededTillEnd) - available) : null;
  let level = 'ok';
  let message = '';
  if (account.error) { level = 'unknown'; message = account.error; }
  else if (!account.active) { level = 'red'; message = `Meta ad account is not active (status ${account.accountStatus}). Ads cannot run: open Billing on Meta.`; }
  else if (!account.prepaid) { message = 'Meta charges the saved card / UPI automatically. Nothing to top up; keep the card limit above the daily need.'; }
  else if (live.length && daysCovered != null && daysCovered < 2) { level = 'red'; message = `Funds last only about ${daysCovered.toFixed(1)} days. Add funds now or ads will stop.`; }
  else if (live.length && topUp > 0) { level = 'amber'; message = 'Enough for now, but not till all live campaigns end.'; }

  return {
    account, gstPercent, level, message, projects,
    live, perDay, perDayWithGst: withGst(perDay),
    neededTillEnd, neededTillEndWithGst: withGst(neededTillEnd),
    daysCovered, topUp,
    receivedForMeta: Math.round(receivedForMeta), spentOnMeta: Math.round(spentOnMeta),
    unspent: Math.round(receivedForMeta - spentOnMeta)
  };
};

module.exports = { fundsSummary, amountIn };
