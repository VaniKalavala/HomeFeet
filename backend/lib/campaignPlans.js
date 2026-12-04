// Social Media Marketing plans: a paid plan unlocks "Promote" (ad
// campaigns) for a number of projects while it is active.
// Monthly = 1 project, Quarterly = 2, Half-Yearly = 3. The ad budget of
// each campaign is paid separately, as before.
const crypto = require('crypto');
const { keyId, keySecret, razorpayApi, isRazorpayConfigured } = require('../config/razorpay.config');

const DAY_MS = 24 * 60 * 60 * 1000;
const PLANS = {
  monthly: { label: 'Monthly', price: 15000, days: 30, projects: 1 },
  quarterly: { label: 'Quarterly', price: 30000, days: 90, projects: 2 },
  halfYearly: { label: 'Half-Yearly', price: 60000, days: 180, projects: 3 }
};

const list = (v, fallback) => String(v || fallback).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const isAdminUser = (user) => Boolean(user) && (
  user.accountType === 'admin'
  || list(process.env.ADMIN_PHONES, '9014011885,7416995503').includes(String(user.phone || ''))
  || list(process.env.ADMIN_EMAILS, '').includes(String(user.email || '').toLowerCase())
);

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const projectWord = (n) => `${n} project${n === 1 ? '' : 's'}`;

// The user's plan if it is still running, else null.
const activePlan = (user) => {
  const p = user?.campaignPlan;
  return p && PLANS[p.tier] && p.expiresAt && new Date(p.expiresAt) > new Date() ? p : null;
};

// What the dashboard needs to show and to lock or unlock Promote.
const planStatus = (user) => {
  if (isAdminUser(user)) return { admin: true, active: true, limit: null, projectIds: [] };
  const p = activePlan(user);
  if (!p) return { active: false, tier: user?.campaignPlan?.tier || 'none', expiresAt: user?.campaignPlan?.expiresAt || null, projectIds: [] };
  return {
    active: true,
    tier: p.tier,
    label: PLANS[p.tier].label,
    expiresAt: p.expiresAt,
    limit: PLANS[p.tier].projects,
    projectIds: (p.projectIds || []).map(String)
  };
};

// Throws when this project can't be promoted on the user's plan.
// Returns true when the project takes a new slot (call useProjectSlot after).
const checkProject = (user, propertyId) => {
  if (isAdminUser(user)) return false;
  const p = activePlan(user);
  if (!p) throw httpError('Promote needs a Social Media Marketing plan. Subscribe to a plan under Subscription Plans.', 402);
  const ids = (p.projectIds || []).map(String);
  if (ids.includes(String(propertyId))) return false;
  const limit = PLANS[p.tier].projects;
  if (ids.length >= limit) {
    throw httpError(`Your ${PLANS[p.tier].label} plan covers ${projectWord(limit)}, already in use. Upgrade your plan to promote another project.`, 403);
  }
  return true;
};

const useProjectSlot = async (user, propertyId) => {
  const ids = (user.campaignPlan.projectIds || []).map(String);
  if (!ids.includes(String(propertyId))) user.campaignPlan.projectIds = [...ids, String(propertyId)];
  user.markModified('campaignPlan');
  await user.save();
};

// Start a plan, or add the time to a plan that is still running.
const activate = (user, tier, { paymentId = '', orderId = '', amount = 0, by = 'payment' } = {}) => {
  const plan = PLANS[tier];
  if (!plan) throw httpError('Please choose a valid plan.');
  const now = new Date();
  const current = activePlan(user);
  const from = current ? new Date(current.expiresAt) : now;
  const prev = user.campaignPlan || {};
  user.campaignPlan = {
    tier,
    startedAt: current ? current.startedAt : now,
    expiresAt: new Date(from.getTime() + plan.days * DAY_MS),
    projectIds: (current ? current.projectIds || [] : []).slice(0, plan.projects),
    pendingOrderId: '',
    pendingTier: '',
    payments: [...(prev.payments || []), { tier, amount, orderId, paymentId, paidAt: now, by }]
  };
  user.markModified('campaignPlan');
};

const cancel = (user) => {
  const prev = user.campaignPlan || {};
  user.campaignPlan = { tier: 'none', startedAt: null, expiresAt: null, projectIds: [], pendingOrderId: '', pendingTier: '', payments: prev.payments || [] };
  user.markModified('campaignPlan');
};

const createOrder = async (user, tier) => {
  const plan = PLANS[tier];
  if (!plan) throw httpError('Please choose a valid plan.');
  if (!['owner', 'mediator', 'builder'].includes(user.accountType)) throw httpError('These plans are for Owner, Agent (Mediator) and Builder accounts.', 403);
  if (!isRazorpayConfigured()) throw httpError('Online payment is not set up on the server. Contact HomeFeet.', 503);
  const res = await razorpayApi.post('/orders', {
    amount: plan.price * 100,
    currency: 'INR',
    receipt: `smm_${tier}_${String(user._id).slice(-10)}_${Date.now()}`.slice(0, 40),
    notes: { campaignPlan: tier, userId: String(user._id), phone: user.phone || '' }
  });
  user.campaignPlan = { ...(user.campaignPlan?.toObject ? user.campaignPlan.toObject() : user.campaignPlan || {}), pendingOrderId: res.data.id, pendingTier: tier };
  user.markModified('campaignPlan');
  await user.save();
  return { keyId, order: res.data, tier, label: plan.label };
};

const verifyPayment = async (user, { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = {}) => {
  if (!orderId || !paymentId || !signature) throw httpError('Missing payment details.');
  const p = user.campaignPlan || {};
  if (!p.pendingOrderId || orderId !== p.pendingOrderId) throw httpError('This payment is for a different order.');
  const expected = crypto.createHmac('sha256', keySecret || '').update(`${orderId}|${paymentId}`).digest('hex');
  if (expected.length !== String(signature).length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)))) {
    throw httpError('Payment verification failed.');
  }
  activate(user, p.pendingTier, { paymentId, orderId, amount: PLANS[p.pendingTier].price });
  await user.save();
  return planStatus(user);
};

module.exports = { PLANS, isAdminUser, activePlan, planStatus, checkProject, useProjectSlot, activate, cancel, createOrder, verifyPayment };
