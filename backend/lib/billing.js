// "Billing & payments" for a builder / owner: every payment they made to
// HomeFeet in one list (Social Media Marketing plans, Meta / Google ad
// campaigns, AI calling minutes, listing plans, membership, contact packs)
// plus what is running now.
const User = require('../models/User');
const AdCampaign = require('../models/AdCampaign');
const AiCallSettings = require('../models/AiCallSettings');
const AiCall = require('../models/AiCall');
const OwnerPlanPayment = require('../models/OwnerPlanPayment');
const MembershipPayment = require('../models/MembershipPayment');
const BuyerContactPayment = require('../models/BuyerContactPayment');
const { PLANS } = require('./campaignPlans');
const { OWNER_PLAN_TIERS } = require('../config/ownerPlans');

const CATEGORIES = {
  socialMedia: 'Social Media Marketing plan',
  ads: 'Ad campaign (Meta / Google)',
  aiCalling: 'AI calling',
  listing: 'Listing plan',
  membership: 'Membership',
  contacts: 'Contact pack'
};
const MEMBERSHIP = { '3_months': '3 months', '6_months': '6 months', '12_months': '12 months' };
const rupees = (n) => Math.round((Number(n) || 0) * 100) / 100;

const billingFor = async (userId) => {
  const id = String(userId);
  const [user, campaigns, ai, ownerPays, memberPays, contactPays] = await Promise.all([
    User.findById(id).select('firstName lastName phone email builderCompanyName accountType campaignPlan ownerPlanTier ownerPlanExpiresAt').lean(),
    AdCampaign.find({ ownerUserId: id }).select('projectName platforms pricing payment extensions days startDate endDate status createdAt').sort({ createdAt: -1 }).lean(),
    AiCallSettings.findOne({ builderUserId: id }).lean(),
    OwnerPlanPayment.find({ user: id, status: 'paid' }).lean(),
    MembershipPayment.find({ user: id, status: 'paid' }).lean(),
    BuyerContactPayment.find({ user: id, status: 'paid' }).lean()
  ]);
  const items = [];
  const add = (x) => items.push({ status: 'paid', reference: '', breakdown: null, ...x });

  // Social Media Marketing plans (incl. auto-debit renewals).
  for (const p of user?.campaignPlan?.payments || []) {
    const plan = PLANS[p.tier] || {};
    const setup = p.by === 'autopay set up' && !p.amount;
    add({
      date: p.paidAt, category: 'socialMedia', title: `${plan.label || p.tier} plan`,
      detail: setup ? 'Auto-debit set up (first charge when the trial / current plan ends)'
        : p.by === 'auto-debit' ? 'Monthly auto-debit' : `${plan.days || ''} days · ${plan.projects || ''} project${plan.projects === 1 ? '' : 's'}`,
      amount: rupees(p.amount), status: setup ? 'mandate' : 'paid', reference: p.paymentId || p.orderId || ''
    });
  }

  // Ad campaigns: the first payment and every paid extension.
  for (const c of campaigns) {
    const where = (c.platforms || []).map((x) => (x === 'meta' ? 'Facebook & Instagram' : x === 'google' ? 'Google' : x)).join(' + ');
    if (c.payment?.status === 'paid') {
      add({
        date: c.payment.paidAt || c.createdAt, category: 'ads', title: c.projectName || 'Ad campaign',
        detail: `${where}${c.days ? ` · ${c.days} days` : ''}`, amount: rupees(c.pricing?.total),
        reference: c.payment.paymentId || c.payment.orderId || '',
        breakdown: { 'Ad budget': rupees(c.pricing?.adBudget), 'Service fee': rupees(c.pricing?.serviceFee), GST: rupees(c.pricing?.gst) }
      });
    } else if (c.payment?.status === 'created' && c.status === 'awaiting_payment') {
      add({ date: c.createdAt, category: 'ads', title: c.projectName || 'Ad campaign', detail: `${where} · waiting for payment`, amount: rupees(c.pricing?.total), status: 'pending', reference: c.payment.orderId || '' });
    }
    for (const e of c.extensions || []) {
      if (!e.paymentId || !e.amount) continue;
      add({ date: e.at, category: 'ads', title: `${c.projectName || 'Ad campaign'} · extended`, detail: `${e.days} more days`, amount: rupees(e.amount), reference: e.paymentId });
    }
  }

  // AI calling minutes added by HomeFeet (after the builder paid).
  for (const t of ai?.topUps || []) {
    if (!t.minutes && !t.amount) continue;
    add({
      date: t.at, category: 'aiCalling', title: `${Number(t.minutes).toLocaleString('en-IN')} AI calling minutes`,
      detail: t.note || (t.amount && t.minutes ? `₹${rupees(t.amount / t.minutes)} per minute` : ''), amount: rupees(t.amount), reference: t.paymentId || '',
      // Bought online: Rs 3.50/min + 18% GST, so the GST is 18/118 of the total.
      breakdown: t.by === 'online payment' && t.amount ? { 'AI calling minutes': rupees(t.amount / 1.18), GST: rupees(t.amount - t.amount / 1.18) } : null
    });
  }

  for (const p of ownerPays) add({ date: p.paidAt || p.updatedAt || p.createdAt, category: 'listing', title: `${String(OWNER_PLAN_TIERS[p.tier]?.label || p.tier).replace(/\s*plan$/i, '')} listing plan`, detail: `${OWNER_PLAN_TIERS[p.tier]?.validityDays || ''} days`, amount: rupees(p.amount / 100), reference: p.razorpayPaymentId || p.razorpayOrderId });
  for (const p of memberPays) add({ date: p.paidAt || p.updatedAt || p.createdAt, category: 'membership', title: `Membership · ${MEMBERSHIP[p.plan] || p.plan}`, detail: '', amount: rupees(p.amount / 100), reference: p.razorpayPaymentId || p.razorpayOrderId });
  for (const p of contactPays) add({ date: p.paidAt || p.updatedAt || p.createdAt, category: 'contacts', title: `${p.packSize} contact${p.packSize === 1 ? '' : 's'} pack`, detail: '', amount: rupees(p.amount / 100), reference: p.razorpayPaymentId || p.razorpayOrderId });

  items.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  const paid = items.filter((x) => x.status === 'paid');
  const yearStart = new Date(new Date().getFullYear(), 0, 1);
  const byCategory = Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, rupees(paid.filter((x) => x.category === k).reduce((t, x) => t + x.amount, 0))]));

  // What is running now.
  const cp = user?.campaignPlan || {};
  const since30 = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const aiUsed30 = ai ? (await AiCall.aggregate([{ $match: { builderUserId: id, startedAt: { $gte: since30 } } }, { $group: { _id: null, m: { $sum: '$minutes' } } }]))[0]?.m || 0 : 0;
  const current = {
    socialMedia: cp.status && cp.status !== 'none' ? {
      label: cp.status === 'trial' ? '15-day free trial' : `${PLANS[cp.tier]?.label || cp.tier} plan`,
      status: cp.status, expiresAt: cp.expiresAt, autoRenew: Boolean(cp.autoRenew),
      nextTier: cp.nextTier ? PLANS[cp.nextTier]?.label || cp.nextTier : '', nextStartsAt: cp.nextStartsAt,
      projects: (cp.projectIds || []).length, limit: PLANS[cp.tier]?.projects || 1
    } : null,
    ads: { live: campaigns.filter((c) => c.status === 'live').length, total: campaigns.length, awaitingPayment: campaigns.filter((c) => c.status === 'awaiting_payment').length },
    aiCalling: ai?.enabled ? { minutesBalance: ai.minutesBalance || 0, minutesUsed: ai.minutesUsed || 0, used30Days: aiUsed30, pricePerMinute: ai.pricePerMinute || 0, paused: Boolean(ai.paused) } : null,
    listing: user?.ownerPlanTier && user.ownerPlanTier !== 'none' && user.ownerPlanExpiresAt ? { label: OWNER_PLAN_TIERS[user.ownerPlanTier]?.label || user.ownerPlanTier, expiresAt: user.ownerPlanExpiresAt } : null
  };

  return {
    account: {
      name: [user?.firstName, user?.lastName].filter(Boolean).join(' '), company: user?.builderCompanyName || '',
      phone: user?.phone || '', email: user?.email || ''
    },
    categories: CATEGORIES,
    summary: {
      totalPaid: rupees(paid.reduce((t, x) => t + x.amount, 0)),
      thisYear: rupees(paid.filter((x) => new Date(x.date) >= yearStart).reduce((t, x) => t + x.amount, 0)),
      payments: paid.length, byCategory
    },
    current,
    items
  };
};

module.exports = { billingFor, CATEGORIES };
