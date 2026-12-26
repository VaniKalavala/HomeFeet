// Social Media Marketing plans: unlock "Promote" (ad campaigns) for a number
// of projects while a plan is running.
//   Monthly = 1 project, Quarterly = 2, Half-Yearly = 3.
//   30-day free trial (once per user): 1 project, no payment.
// Paid plans are Razorpay Subscriptions (UPI Autopay / card / e-mandate):
//   - "Subscribe now": first charge at checkout, then auto-debit every period.
//   - "Continue" during the trial: the mandate is set up now and the first
//     charge happens when the trial ends.
// Renewals and failures arrive on the Razorpay webhook (handleWebhook).
// The ad budget of each campaign is still paid separately.
const crypto = require('crypto');
const { keyId, keySecret, razorpayApi, isRazorpayConfigured } = require('../config/razorpay.config');
const AppSetting = require('../models/AppSetting');

const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAL_DAYS = 30;
const TRIAL_PROJECTS = 1;
const CYCLE_DAYS = 30; // one monthly auto-debit covers one month of the plan
// Plan prices are before GST; 18% GST is added on top (since 17 Dec 2026).
const PLAN_GST_PERCENT = 18;
// Every paid plan is auto-debited monthly: the term price is split into `months`
// equal monthly charges. chargeOf is that single month's charge (incl. GST).
const perMonthOf = (tier) => Math.round((PLANS[tier]?.price || 0) / (PLANS[tier]?.months || 1));
const chargeOf = (tier) => Math.round(perMonthOf(tier) * (1 + PLAN_GST_PERCENT / 100));
const PLANS = {
  // All plans auto-debit monthly. Monthly renews for up to 12 months unless
  // cancelled; Quarterly and Half-Yearly auto-debit for exactly `months`
  // monthly charges (the term price divided across them) and then end.
  monthly: { label: 'Monthly', price: 15000, days: 30, months: 1, projects: 1, recurring: true },
  quarterly: { label: 'Quarterly', price: 30000, days: 90, months: 3, projects: 2, recurring: false },
  halfYearly: { label: 'Half-Yearly', price: 60000, days: 180, months: 6, projects: 3, recurring: false }
};

const list = (v, fallback) => String(v || fallback).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const isAdminUser = (user) => Boolean(user) && (
  user.accountType === 'admin'
  || list(process.env.ADMIN_PHONES, '9014011885,7416995503').includes(String(user.phone || ''))
  || list(process.env.ADMIN_EMAILS, '').includes(String(user.email || '').toLowerCase())
);

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const projectWord = (n) => `${n} project${n === 1 ? '' : 's'}`;
const plain = (p) => (p && p.toObject ? p.toObject() : { ...(p || {}) });
const save = async (user, plan) => {
  user.campaignPlan = plan;
  user.markModified('campaignPlan');
  await user.save();
};

// The user's plan if it is still running, else null.
const activePlan = (user) => {
  const p = user?.campaignPlan;
  const known = p && (PLANS[p.tier] || p.status === 'trial');
  return known && p.expiresAt && new Date(p.expiresAt) > new Date() ? p : null;
};
const isTrial = (p) => p && p.status === 'trial';
const limitOf = (p) => (isTrial(p) ? TRIAL_PROJECTS : PLANS[p.tier]?.projects || 0);
const labelOf = (p) => (isTrial(p) ? 'Free Trial' : PLANS[p.tier]?.label || '');

// One free trial per user, and only for users who never had a plan
// (paid, set up for auto-debit or switched on by an admin).
const hadPlan = (p) => Boolean(p.trialUsedAt) || (p.payments || []).length > 0;

// What the dashboard needs to show and to lock or unlock Promote.
const planStatus = (user) => {
  if (isAdminUser(user)) return { admin: true, active: true, limit: null, projectIds: [] };
  const p = activePlan(user);
  const all = plain(user?.campaignPlan);
  const base = {
    trialAvailable: !hadPlan(all) && !p,
    trialDays: TRIAL_DAYS,
    autoRenew: Boolean(all.autoRenew),
    nextTier: all.nextTier || '',
    nextStartsAt: all.nextStartsAt || null
  };
  if (!p) return { ...base, active: false, tier: all.tier || 'none', expiresAt: all.expiresAt || null, projectIds: [] };
  return {
    ...base,
    active: true,
    status: isTrial(p) ? 'trial' : 'active',
    tier: p.tier,
    label: labelOf(p),
    expiresAt: p.expiresAt,
    daysLeft: Math.max(0, Math.ceil((new Date(p.expiresAt) - Date.now()) / DAY_MS)),
    limit: limitOf(p),
    projectIds: (p.projectIds || []).map(String)
  };
};

// Throws when this project can't be promoted on the user's plan.
// Returns true when the project takes a new slot (call useProjectSlot after).
const checkProject = (user, propertyId) => {
  if (isAdminUser(user)) return false;
  const p = activePlan(user);
  if (!p) throw httpError('Promote needs a Social Media Marketing plan. Start the 30-day free trial or choose a plan under Social Media Marketing Plans.', 402);
  const ids = (p.projectIds || []).map(String);
  if (ids.includes(String(propertyId))) return false;
  const limit = limitOf(p);
  if (ids.length >= limit) {
    throw httpError(`Your ${labelOf(p)} covers ${projectWord(limit)}, already in use. Choose a bigger plan to promote another project.`, 403);
  }
  return true;
};

const useProjectSlot = async (user, propertyId) => {
  const p = plain(user.campaignPlan);
  const ids = (p.projectIds || []).map(String);
  if (!ids.includes(String(propertyId))) p.projectIds = [...ids, String(propertyId)];
  await save(user, p);
};

// ---------- Free trial ----------
// The trial went from 15 to 30 days: trials started earlier get 30 days from
// their start too (also ones that ended less than 30 days after starting),
// unless the user already set up auto-debit (Razorpay's first charge date is
// fixed) or paid. Runs once (AppSetting flag).
const extendTrialsTo30Once = async () => {
  const AppSetting = require('../models/AppSetting');
  const User = require('../models/User');
  if ((await AppSetting.findOne({ key: 'trial30' }).lean())?.value) return 0;
  const now = Date.now();
  const users = await User.find({ 'campaignPlan.status': 'trial', 'campaignPlan.startedAt': { $gt: new Date(now - TRIAL_DAYS * DAY_MS) } });
  let n = 0;
  for (const user of users) {
    const p = plain(user.campaignPlan);
    if (p.autoRenew || p.subscriptionId || p.pendingSubscriptionId || (p.payments || []).length) continue;
    const end = new Date(new Date(p.startedAt).getTime() + TRIAL_DAYS * DAY_MS);
    if (p.expiresAt && new Date(p.expiresAt) >= end) continue;
    await save(user, { ...p, expiresAt: end });
    n += 1;
  }
  await AppSetting.updateOne({ key: 'trial30' }, { $set: { value: true } }, { upsert: true });
  if (n) console.log(`[campaign plans] ${n} free trial(s) extended to 30 days`);
  return n;
};

const startTrial = async (user, tier) => {
  if (!['owner', 'mediator', 'builder'].includes(user.accountType)) throw httpError('The trial is for Owner, Agent (Mediator) and Builder accounts.', 403);
  const p = plain(user.campaignPlan);
  if (hadPlan(p)) throw httpError('The free trial is only for new users and can be used once. Please choose a plan.');
  if (activePlan(user)) throw httpError('You already have a plan running.');
  const now = new Date();
  await save(user, {
    ...p,
    tier: PLANS[tier] ? tier : 'monthly',
    status: 'trial',
    startedAt: now,
    expiresAt: new Date(now.getTime() + TRIAL_DAYS * DAY_MS),
    trialUsedAt: now,
    projectIds: [],
    autoRenew: false
  });
  return planStatus(user);
};

// ---------- Admin: switch a plan on (or add time) / off ----------
const activate = (user, tier, { paymentId = '', orderId = '', amount = 0, by = 'payment' } = {}) => {
  const plan = PLANS[tier];
  if (!plan) throw httpError('Please choose a valid plan.');
  const now = new Date();
  const current = activePlan(user);
  const from = current && !isTrial(current) ? new Date(current.expiresAt) : now;
  const prev = plain(user.campaignPlan);
  user.campaignPlan = {
    ...prev,
    tier,
    status: 'active',
    startedAt: current ? current.startedAt : now,
    expiresAt: new Date(from.getTime() + plan.days * DAY_MS),
    projectIds: (current ? current.projectIds || [] : []).slice(0, plan.projects),
    payments: [...(prev.payments || []), { tier, amount, orderId, paymentId, paidAt: now, by }]
  };
  user.markModified('campaignPlan');
};

const cancel = async (user) => {
  const prev = plain(user.campaignPlan);
  if (prev.subscriptionId && prev.autoRenew) {
    await razorpayApi.post(`/subscriptions/${prev.subscriptionId}/cancel`, { cancel_at_cycle_end: 0 }).catch(() => {});
  }
  user.campaignPlan = { ...prev, tier: 'none', status: 'none', startedAt: null, expiresAt: null, projectIds: [], autoRenew: false, nextTier: '', nextStartsAt: null, awaitingFirstCharge: false };
  user.markModified('campaignPlan');
};

// ---------- Paid plans: Razorpay Subscriptions (auto-debit) ----------
// One Razorpay plan per tier, created on first use and remembered.
const razorpayPlanId = async (tier) => {
  // Monthly auto-debit plans (the term price split into equal monthly charges).
  const key = `smm_razorpay_plan_monthly_gst${PLAN_GST_PERCENT}_${tier}_${keyId || 'nokey'}`;
  const saved = await AppSetting.findOne({ key }).lean().catch(() => null);
  if (saved?.value) return saved.value;
  const plan = PLANS[tier];
  const res = await razorpayApi.post('/plans', {
    period: 'monthly',
    interval: 1,
    item: { name: `HomeFeet Social Media Marketing - ${plan.label}`, amount: chargeOf(tier) * 100, currency: 'INR', description: `${projectWord(plan.projects)} · ₹${perMonthOf(tier).toLocaleString('en-IN')} + ${PLAN_GST_PERCENT}% GST / month${plan.months > 1 ? ` × ${plan.months} months (₹${plan.price.toLocaleString('en-IN')} total)` : ''}` }
  });
  await AppSetting.findOneAndUpdate({ key }, { value: res.data.id }, { upsert: true });
  return res.data.id;
};

const razorpayError = (err) => {
  const d = err.response?.data?.error?.description;
  return d ? httpError(`Razorpay: ${d}`, 502) : err;
};

// Set up auto-debit for a plan. During the trial (or a running plan) the
// first charge waits until it ends; otherwise it is charged at checkout.
const startSubscription = async (user, tier) => {
  const plan = PLANS[tier];
  if (!plan) throw httpError('Please choose a valid plan.');
  if (!['owner', 'mediator', 'builder'].includes(user.accountType)) throw httpError('These plans are for Owner, Agent (Mediator) and Builder accounts.', 403);
  if (!isRazorpayConfigured()) throw httpError('Online payment is not set up on the server. Contact HomeFeet.', 503);
  const p = plain(user.campaignPlan);
  if (p.autoRenew && p.subscriptionId) throw httpError('Auto-debit is already on. Cancel it first to switch to another plan.');
  const current = activePlan(user);
  const startAt = current && new Date(current.expiresAt).getTime() > Date.now() + 10 * 60 * 1000 ? new Date(current.expiresAt) : null;
  try {
    const body = {
      plan_id: await razorpayPlanId(tier),
      total_count: plan.recurring ? 12 : plan.months, // Monthly: up to 12 months; others: one charge per month of the term
      quantity: 1,
      customer_notify: 1,
      notes: { userId: String(user._id), phone: user.phone || '', campaignPlan: tier }
    };
    if (startAt) body.start_at = Math.floor(startAt.getTime() / 1000);
    const res = await razorpayApi.post('/subscriptions', body);
    await save(user, { ...p, pendingSubscriptionId: res.data.id, pendingTier: tier, pendingStartAt: startAt });
    return { keyId, subscriptionId: res.data.id, tier, label: plan.label, startsAt: startAt, amount: chargeOf(tier), price: plan.price, gstPercent: PLAN_GST_PERCENT };
  } catch (err) {
    throw razorpayError(err);
  }
};

const verifySubscription = async (user, { razorpay_payment_id: paymentId, razorpay_subscription_id: subId, razorpay_signature: signature } = {}) => {
  if (!paymentId || !subId || !signature) throw httpError('Missing payment details.');
  const p = plain(user.campaignPlan);
  if (!p.pendingSubscriptionId || subId !== p.pendingSubscriptionId) throw httpError('This payment is for a different subscription.');
  const expected = crypto.createHmac('sha256', keySecret || '').update(`${paymentId}|${subId}`).digest('hex');
  if (expected.length !== String(signature).length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)))) {
    throw httpError('Payment verification failed.');
  }
  const tier = p.pendingTier;
  const plan = PLANS[tier];
  const now = new Date();
  const startAt = p.pendingStartAt ? new Date(p.pendingStartAt) : null;
  const deferred = startAt && startAt > now;
  const next = {
    ...p,
    subscriptionId: subId,
    subscriptionStatus: deferred ? 'authenticated' : 'active',
    // Every plan auto-debits monthly, so the mandate stays active (more charges
    // are scheduled) until it is cancelled or the term completes.
    autoRenew: deferred || plan.recurring || plan.months > 1,
    pendingSubscriptionId: '',
    pendingTier: '',
    pendingStartAt: null,
    payments: [...(p.payments || []), { tier, amount: deferred ? 0 : chargeOf(tier), paymentId, orderId: subId, paidAt: now, by: deferred ? 'autopay set up' : 'subscription' }]
  };
  if (deferred) {
    // Keep the trial (or current plan) running; the new plan starts at startAt.
    next.nextTier = tier;
    next.nextStartsAt = startAt;
    next.awaitingFirstCharge = true;
  } else {
    const current = activePlan(user);
    Object.assign(next, {
      tier,
      status: 'active',
      startedAt: now,
      // One month of access per charge; the webhook extends it to the
      // subscription's period end and each later auto-debit extends it again.
      expiresAt: new Date(now.getTime() + CYCLE_DAYS * DAY_MS),
      projectIds: (current ? current.projectIds || [] : []).slice(0, plan.projects),
      awaitingFirstCharge: false,
      nextTier: '',
      nextStartsAt: null
    });
  }
  await save(user, next);
  return planStatus(user);
};

// Turn off auto-debit. A plan already paid for runs to its end date;
// a plan that hasn't been charged yet (set up during the trial) is dropped.
const cancelAutoDebit = async (user) => {
  const p = plain(user.campaignPlan);
  if (!p.subscriptionId || !p.autoRenew) throw httpError('Auto-debit is not on.');
  try {
    await razorpayApi.post(`/subscriptions/${p.subscriptionId}/cancel`, { cancel_at_cycle_end: p.awaitingFirstCharge ? 0 : 1 });
  } catch (err) {
    throw razorpayError(err);
  }
  await save(user, { ...p, autoRenew: false, subscriptionStatus: 'cancelled', nextTier: '', nextStartsAt: null, awaitingFirstCharge: false });
  return planStatus(user);
};

// A successful auto-debit: start (or extend) the paid plan up to the
// subscription's current period end.
const applyCharge = (p, sub, payment) => {
  const tier = p.nextTier || p.tier;
  const plan = PLANS[tier] || PLANS.monthly;
  const end = sub?.current_end ? new Date(sub.current_end * 1000) : new Date(Date.now() + CYCLE_DAYS * DAY_MS);
  const wasTrial = p.status === 'trial' || p.awaitingFirstCharge;
  return {
    ...p,
    tier,
    status: 'active',
    startedAt: wasTrial ? new Date() : p.startedAt || new Date(),
    expiresAt: end,
    projectIds: (p.projectIds || []).slice(0, plan.projects),
    awaitingFirstCharge: false,
    nextTier: '',
    nextStartsAt: null,
    subscriptionStatus: 'active',
    // Stay on between monthly charges; the webhook's completed/halted/cancelled
    // events turn it off when the term ends or a charge fails.
    autoRenew: p.autoRenew !== false,
    payments: [...(p.payments || []), { tier, amount: (payment?.amount || chargeOf(tier) * 100) / 100, paymentId: payment?.id || '', orderId: sub?.id || '', paidAt: new Date(), by: 'auto-debit' }]
  };
};

// Razorpay webhook: renewals, failures and cancellations.
// Set it up in Razorpay → Settings → Webhooks with RAZORPAY_WEBHOOK_SECRET.
const handleWebhook = async (User, rawBody, signatureHeader) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw httpError('Webhook secret is not set.', 503);
  const expected = crypto.createHmac('sha256', secret).update(rawBody || '').digest('hex');
  const sig = String(signatureHeader || '');
  if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) throw httpError('Bad signature.', 401);
  const event = JSON.parse(String(rawBody));
  const sub = event.payload?.subscription?.entity;
  if (!sub?.id) return { ignored: true };
  const user = await User.findOne({ 'campaignPlan.subscriptionId': sub.id });
  if (!user) return { ignored: true };
  const p = plain(user.campaignPlan);
  if (event.event === 'subscription.charged') {
    const payment = event.payload?.payment?.entity;
    // The checkout payment of "Subscribe now" is already counted: just sync the end date.
    if (payment?.id && (p.payments || []).some((x) => x.paymentId === payment.id)) {
      if (sub.current_end) await save(user, { ...p, expiresAt: new Date(sub.current_end * 1000) });
      return { ok: true };
    }
    await save(user, applyCharge(p, sub, payment));
  } else if (['subscription.halted', 'subscription.cancelled', 'subscription.completed'].includes(event.event)) {
    const next = { ...p, autoRenew: false, subscriptionStatus: sub.status || event.event.split('.')[1] };
    if (p.awaitingFirstCharge) Object.assign(next, { awaitingFirstCharge: false, nextTier: '', nextStartsAt: null });
    await save(user, next);
  } else if (event.event === 'subscription.activated' || event.event === 'subscription.authenticated') {
    await save(user, { ...p, subscriptionStatus: sub.status });
  }
  return { ok: true };
};

module.exports = {
  PLANS, PLAN_GST_PERCENT, chargeOf, TRIAL_DAYS, TRIAL_PROJECTS, isAdminUser, activePlan, planStatus, checkProject, useProjectSlot,
  startTrial, extendTrialsTo30Once, activate, cancel, startSubscription, verifySubscription, cancelAutoDebit, handleWebhook
};
