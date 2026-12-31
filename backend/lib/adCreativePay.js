// Pay-to-download for self-made creatives (Banner & Brochure Maker, AD Video
// Maker). Making and previewing is free; downloading is charged (adsConfig
// creativePrices: banner / brochure / video). Nothing is stored — the file is
// composed in the builder's browser.
//
// Who pays how:
//   - Active Social Media Marketing plan (active or trial), free download not
//     used this plan period -> FREE (one per plan period; resets on each new
//     plan payment). We record campaignPlan.freeCreativeUsedAt.
//   - Active plan, free already used this period -> charged to the HomeFeet
//     balance as a "charge" entry (service 'creative'), exactly like WhatsApp /
//     design charges: never blocks, a negative balance becomes a due.
//   - No active plan -> pay upfront with Razorpay (order + signature check),
//     then the file saves.
const crypto = require('crypto');
const { creativePrices } = require('./adsConfig');
const { keySecret, razorpayApi, isRazorpayConfigured, keyId } = require('../config/razorpay.config');
const User = require('../models/User');
const { activePlan } = require('./campaignPlans');
const { addCharge } = require('./balance');

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });

const KINDS = { banner: 'banner', brochure: 'brochure', video: 'video', interior: 'interior', walkthrough: 'walkthrough', match: 'match', aibg: 'aibg' };
const kindOf = (kind) => KINDS[kind] || 'banner';
const labelOf = (k) => (k === 'brochure' ? 'Brochure PDF' : k === 'video' ? 'Promo video' : k === 'interior' ? 'Interior design' : k === 'walkthrough' ? 'Walkthrough video' : k === 'match' ? 'AI reference match' : k === 'aibg' ? 'AI banner background' : 'Banner');

const priceFor = (kind) => {
  const p = creativePrices();
  const amount = Number(p[kindOf(kind)]);
  if (!(amount > 0)) throw httpError('Downloads are not set up on the server.', 503);
  return Math.round(amount);
};

// When the builder's current plan period started: the latest plan payment, else
// the trial / plan start. The free download resets whenever this moves forward.
const planPeriodStart = (plan = {}) => {
  const paid = (plan.payments || []).filter((x) => x.paidAt && Number(x.amount) > 0).map((x) => new Date(x.paidAt));
  const dates = [...paid, plan.trialUsedAt && new Date(plan.trialUsedAt), plan.startedAt && new Date(plan.startedAt)].filter(Boolean);
  return dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null;
};

const freeAvailable = (user) => {
  if (!activePlan(user)) return false;
  const plan = user.campaignPlan || {};
  const used = plan.freeCreativeUsedAt ? new Date(plan.freeCreativeUsedAt) : null;
  if (!used) return true;
  const start = planPeriodStart(plan);
  return Boolean(start && used < start); // used in an earlier period -> free again
};

// What will happen for this builder + kind, without charging anything (button label).
const creativePlan = async (userId, kind) => {
  const k = kindOf(kind);
  const user = await User.findById(String(userId)).select('campaignPlan').lean();
  const price = priceFor(k);
  if (!user) return { mode: 'razorpay', price, kind: k, freeRemaining: false };
  if (freeAvailable(user)) return { mode: 'free', price, kind: k, freeRemaining: true };
  if (activePlan(user)) return { mode: 'balance', price, kind: k, freeRemaining: false };
  return { mode: 'razorpay', price, kind: k, freeRemaining: false };
};

// Razorpay order for a builder with no plan (pay upfront).
const createCreativeOrder = async ({ kind } = {}, userId = '') => {
  const k = kindOf(kind);
  if (!isRazorpayConfigured()) throw httpError('Online payment is not set up on the server. Contact HomeFeet.', 503);
  const price = priceFor(k);
  const res = await razorpayApi.post('/orders', {
    amount: price * 100,
    currency: 'INR',
    receipt: `cr_${k}_${String(userId).slice(-8)}_${Date.now().toString(36)}`,
    notes: { kind: k, userId: String(userId), purpose: 'creative_download' }
  });
  return { keyId, order: res.data, price, kind: k };
};

const verifySignature = ({ razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = {}) => {
  if (!orderId || !paymentId || !signature) throw httpError('Missing payment details.');
  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  const sig = String(signature);
  if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) {
    throw httpError('Payment verification failed.');
  }
  return true;
};

// Authorize one download. Server decides the mode from the builder's plan, so a
// client can't skip a charge. Returns { ok, mode, amount } once settled.
const claimCreative = async (userId, body = {}) => {
  const k = kindOf(body.kind);
  const price = priceFor(k);
  const user = await User.findById(String(userId)).select('campaignPlan');
  if (!user) throw httpError('Account not found.', 404);

  // FREE: one per plan period.
  if (freeAvailable(user)) {
    user.campaignPlan = user.campaignPlan || {};
    user.campaignPlan.freeCreativeUsedAt = new Date();
    user.markModified('campaignPlan');
    await user.save();
    return { ok: true, mode: 'free', amount: 0, kind: k };
  }

  // Active plan, free already used -> charge the HomeFeet balance (like WhatsApp).
  if (activePlan(user)) {
    await addCharge(String(userId), { service: 'creative', amount: price, note: `${labelOf(k)} download` }, 'Creatives');
    return { ok: true, mode: 'balance', amount: price, kind: k };
  }

  // No plan -> must have paid via Razorpay upfront.
  verifySignature(body);
  return { ok: true, mode: 'razorpay', amount: price, kind: k };
};

module.exports = { createCreativeOrder, claimCreative, creativePlan, freeAvailable, priceFor };
