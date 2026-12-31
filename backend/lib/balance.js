// HomeFeet balance: what a builder paid HomeFeet, what they used, and what
// HomeFeet gives back if they ask for a refund (admin approves first).
//
// Paid                         Used (deducted)                  Refundable
// - plan (pay-now, 14 days)    - nothing                        whole payment, within 14 days of
//                                                               the first plan payment (not after
//                                                               a free trial)
// - ad budgets (per campaign)  - ad spend + its 15% fee + GST   unspent part, once the ad is stopped
// - AI calling minutes         - minutes used                   minutes left, at the price paid
// - top-ups (HomeFeet balance) - WhatsApp ₹0.80 a message,      what is left
//                                design / voice-over charges,
//                                AI minutes added by admin without
//                                a payment (charged as used)
// A balance below zero (WhatsApp / design used more than the top-ups) is
// taken off the other refundable money.
const crypto = require('crypto');
const User = require('../models/User');
const AdCampaign = require('../models/AdCampaign');
const AiCallSettings = require('../models/AiCallSettings');
const AiMinutePurchase = require('../models/AiMinutePurchase');
const LeadMessage = require('../models/LeadMessage');
const Property = require('../models/Property');
const BalanceEntry = require('../models/BalanceEntry');
const { keyId, keySecret, razorpayApi, isRazorpayConfigured } = require('../config/razorpay.config');

const REFUND_DAYS = 14;
const WHATSAPP_RATE = Number(process.env.WHATSAPP_MESSAGE_RATE) || 0.8; // INR per message to a lead
// WhatsApp messages are charged from the day this went live (no back-charging).
const WHATSAPP_FROM = new Date(process.env.WHATSAPP_CHARGE_FROM || '2026-12-17T00:00:00+05:30');
const AI_RATE = 3.5;  // INR per AI calling minute before GST (when no price is set for the builder)
const AI_GST = 0.18;
const TOPUP_MIN = 100;
const TOPUP_MAX = 200000;
const DAY = 24 * 3600 * 1000;
const SERVICES = { design: 'Design service', voiceover: 'Voice-over service', creative: 'Banner / brochure / video', other: 'Other service' };

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const sum = (list, f) => r2(list.reduce((t, x) => t + (Number(f(x)) || 0), 0));

// ---------- Pieces ----------

// The plan payment that can still be refunded: the first paid plan payment,
// made without a free trial before it, in the last 14 days, not refunded.
const planPart = (user, now = new Date()) => {
  const p = user?.campaignPlan || {};
  const payments = (p.payments || []).filter((x) => Number(x.amount) > 0);
  const paidTotal = sum(payments, (x) => x.amount);
  const first = payments[0];
  const windowEndsAt = first?.paidAt ? new Date(new Date(first.paidAt).getTime() + REFUND_DAYS * DAY) : null;
  const afterTrial = Boolean(p.trialUsedAt && first?.paidAt && new Date(p.trialUsedAt) < new Date(first.paidAt));
  const eligible = Boolean(first && first.paymentId && !first.refunded && !afterTrial && windowEndsAt && now <= windowEndsAt);
  return {
    paid: paidTotal,
    refundable: eligible ? r2(first.amount) : 0,
    windowEndsAt: eligible ? windowEndsAt : null,
    afterTrial,
    payment: eligible ? { paymentId: first.paymentId, amount: r2(first.amount), index: (p.payments || []).indexOf(first) } : null
  };
};

const spentOf = (c) => {
  const run = (r) => (c.platforms || []).reduce((t, pl) => t + (Number(r?.[pl]?.spend) || 0), 0);
  return run(c) + (c.history || []).reduce((t, h) => t + run(h), 0);
};

// HomeFeet-account campaigns the builder paid for. Amounts with the service
// fee and GST (what the builder paid per rupee of ad budget).
const adsPart = (campaigns) => {
  const rows = campaigns.map((c) => {
    const budget = Number(c.pricing?.adBudget) || 0;
    // Per rupee of ad budget: + 15% service fee + GST (carry-over is not part of it).
    const fee = Number(c.pricing?.serviceFee) || 0;
    const factor = budget <= 0 ? 1 : c.pricing?.gstBase === 'all'
      ? ((budget + fee) / budget) * (1 + (Number(require('./adsConfig').pricing().gstPercent) || 0) / 100)
      : (budget + fee + (Number(c.pricing?.gst) || 0)) / budget;
    const paidBudget = budget + (Number(c.carry?.settled) || 0);
    const spent = spentOf(c);
    const left = Math.max(0, paidBudget - spent);
    const running = c.status === 'live';
    // Unspent budget comes back only when the campaign is stopped for good
    // (ended / rejected) and 14 days after its payment.
    const stopped = ['ended', 'rejected'].includes(c.status);
    const paidAt = c.payment?.paidAt ? new Date(c.payment.paidAt) : null;
    const refundableFrom = paidAt ? new Date(paidAt.getTime() + REFUND_DAYS * DAY) : null;
    const canRefund = stopped && (!refundableFrom || refundableFrom <= new Date());
    const payments = [
      c.payment?.paymentId ? { paymentId: c.payment.paymentId, amount: r2((Number(c.pricing?.total) || 0) - sum(c.extensions || [], (e) => e.amount)) } : null,
      ...(c.extensions || []).filter((e) => e.paymentId && Number(e.amount) > 0).map((e) => ({ paymentId: e.paymentId, amount: r2(e.amount) }))
    ].filter((x) => x && x.amount > 0);
    return {
      campaignId: String(c._id), projectName: c.projectName || 'Ad campaign', status: c.status, running, stopped,
      stopReason: c.stopped?.reason || '', stoppedAt: c.stopped?.at || null, stopMode: c.stopped?.mode || '', refunded: Boolean(c.stopped?.refundedAt), endDate: c.endDate || null, refundableFrom,
      paid: r2(Number(c.pricing?.total) || 0), used: r2(Math.min(spent, paidBudget) * factor),
      left: r2(left * factor), leftBudget: r2(left), factor, refundable: canRefund ? r2(left * factor) : 0, payments
    };
  });
  return {
    paid: sum(rows, (x) => x.paid), used: sum(rows, (x) => x.used),
    refundable: sum(rows, (x) => x.refundable), heldWhileRunning: sum(rows.filter((x) => !x.stopped), (x) => x.left),
    // Stopped, but the 14 days after payment are not over yet.
    waiting: sum(rows.filter((x) => x.stopped && !x.refundable && x.left > 0), (x) => x.left),
    running: rows.filter((x) => x.running).length,
    campaigns: rows
  };
};

const aiPart = (settings, purchases) => {
  const boughtMinutes = purchases.reduce((t, p) => t + (Number(p.units) || 0), 0);
  const refundedMinutes = purchases.reduce((t, p) => t + (p.total ? (Number(p.refunded) || 0) / p.total * p.units : 0), 0);
  const last = purchases[0];
  const perMinute = last ? r2(last.total / last.units) : 0; // price paid per minute, with GST
  const left = Number(settings?.minutesBalance) || 0;
  const refundableMinutes = Math.max(0, Math.floor(Math.min(left, boughtMinutes - refundedMinutes)));
  const minutesUsed = Number(settings?.minutesUsed) || 0;
  // Minutes HomeFeet (admin) added without a payment are charged from the
  // HomeFeet balance as they are used, at the builder's price per minute + GST.
  // They count as used first (unused paid minutes stay refundable).
  const creditMinutes = (settings?.topUps || []).filter((t) => t.by === 'admin' && Number(t.minutes) > 0 && !(Number(t.amount) > 0)).reduce((t, x) => t + Number(x.minutes), 0);
  const creditUsed = Math.min(minutesUsed, creditMinutes);
  const creditRate = r2((Number(settings?.pricePerMinute) || AI_RATE) * (1 + AI_GST));
  const creditCharge = r2(creditUsed * creditRate);
  return {
    paid: sum(purchases, (p) => p.total), minutesBought: boughtMinutes, minutesUsed,
    paidMinutesUsed: minutesUsed - creditUsed, usedValue: r2((minutesUsed - creditUsed) * perMinute),
    creditMinutes, creditUsed, creditRate, creditCharge,
    minutesLeft: left, perMinute, refundableMinutes, refundable: r2(refundableMinutes * perMinute),
    payments: purchases.map((p) => ({ paymentId: p.paymentId, purchaseId: String(p._id), amount: r2(p.total - (p.refunded || 0)) })).filter((p) => p.paymentId && p.amount > 0)
  };
};

const whatsappPart = async (userId) => {
  const props = await Property.find({ userId: String(userId) }).select('_id').lean();
  if (!props.length) return { messages: 0, rate: WHATSAPP_RATE, amount: 0, from: WHATSAPP_FROM };
  const messages = await LeadMessage.countDocuments({
    propertyId: { $in: props.map((p) => String(p._id)) }, party: 'customer', direction: 'out',
    status: { $ne: 'failed' }, error: { $in: ['', null] }, at: { $gte: WHATSAPP_FROM }
  });
  return { messages, rate: WHATSAPP_RATE, amount: r2(messages * WHATSAPP_RATE), from: WHATSAPP_FROM };
};

// ---------- Statement ----------
const statement = async (userId) => {
  const id = String(userId);
  const [user, campaigns, settings, purchases, entries, whatsapp] = await Promise.all([
    User.findById(id).select('campaignPlan').lean(),
    AdCampaign.find({ ownerUserId: id, mode: 'managed', 'payment.status': 'paid' }).lean(),
    AiCallSettings.findOne({ builderUserId: id }).lean(),
    AiMinutePurchase.find({ builderUserId: id, status: 'paid' }).sort({ paidAt: -1 }).lean(),
    BalanceEntry.find({ userId: id }).sort({ createdAt: -1 }).lean(),
    whatsappPart(id)
  ]);
  const plan = planPart(user);
  const ads = adsPart(campaigns);
  const ai = aiPart(settings, purchases);
  const topups = entries.filter((e) => e.kind === 'topup' && e.status === 'paid');
  const charges = entries.filter((e) => e.kind === 'charge' && e.status !== 'void');
  const settled = sum(entries.filter((e) => e.kind === 'settlement'), (e) => e.amount);
  const toppedUp = sum(topups, (e) => e.amount);
  const topupRefunded = sum(topups, (e) => e.refunded);
  const charged = sum(charges, (e) => e.amount);
  const balance = r2(toppedUp + settled - topupRefunded - charged - whatsapp.amount - ai.creditCharge);
  const refundableNow = Math.max(0, r2(plan.refundable + ads.refundable + ai.refundable + balance));
  const refunds = entries.filter((e) => e.kind === 'refund');
  return {
    refundDays: REFUND_DAYS,
    plan, ads, ai, whatsapp,
    topups: { paid: toppedUp, refunded: topupRefunded, list: topups.map((e) => ({ id: String(e._id), amount: e.amount, at: e.createdAt, refunded: e.refunded || 0, paymentId: e.paymentId })) },
    charges: { total: charged, list: charges.map((e) => ({ id: String(e._id), service: e.service, label: SERVICES[e.service] || e.service, amount: e.amount, note: e.note, at: e.createdAt })) },
    settled,
    balance,                                   // HomeFeet balance (top-ups - WhatsApp - design/voice-over - admin-added AI minutes used); below 0 = due
    totals: {
      paid: r2(plan.paid + ads.paid + ai.paid + toppedUp),
      used: r2(ads.used + ai.usedValue + ai.creditCharge + whatsapp.amount + charged)
    },
    refundableNow,
    pendingRefund: refunds.find((e) => e.status === 'requested' || e.status === 'partial') || null,
    refunds: refunds.map((e) => ({ id: String(e._id), status: e.status, amount: e.amount, at: e.createdAt, decidedAt: e.refund?.decidedAt || null, reason: e.refund?.reason || '', parts: e.refund?.parts || [] }))
  };
};

// ---------- Top-up (Razorpay order) ----------
const createTopupOrder = async (userId, amountIn) => {
  const amount = Math.round(Number(amountIn));
  if (!Number.isFinite(amount) || amount < TOPUP_MIN || amount > TOPUP_MAX) throw httpError(`Add between ₹${TOPUP_MIN} and ₹${TOPUP_MAX.toLocaleString('en-IN')}.`);
  if (!isRazorpayConfigured()) throw httpError('Online payment is not set up on the server. Contact HomeFeet.', 503);
  const res = await razorpayApi.post('/orders', {
    amount: amount * 100, currency: 'INR',
    receipt: `bal_${String(userId).slice(-8)}_${Date.now().toString(36)}`,
    notes: { homefeetBalance: String(amount), userId: String(userId) }
  });
  await BalanceEntry.create({ userId: String(userId), kind: 'topup', amount, status: 'created', orderId: res.data.id, note: 'Added online' });
  return { keyId, order: res.data };
};

const verifyTopup = async (userId, { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = {}) => {
  if (!orderId || !paymentId || !signature) throw httpError('Missing payment details.');
  const entry = await BalanceEntry.findOne({ orderId, userId: String(userId), kind: 'topup' });
  if (!entry) throw httpError('This payment is for a different order.');
  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  if (expected.length !== String(signature).length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)))) throw httpError('Payment verification failed.');
  await BalanceEntry.updateOne({ _id: entry._id, status: 'created' }, { $set: { status: 'paid', paymentId } });
  return { amount: entry.amount };
};

// ---------- Admin: design / voice-over charge ----------
const addCharge = async (userId, { service, amount, note }, by = 'Admin') => {
  const user = await User.findById(String(userId)).select('_id').lean();
  if (!user) throw httpError('Account not found.', 404);
  const value = r2(amount);
  if (!(value > 0) || value > 500000) throw httpError('Enter the amount in rupees.');
  return BalanceEntry.create({ userId: String(userId), kind: 'charge', service: SERVICES[service] ? service : 'other', amount: value, note: String(note || '').slice(0, 200), by, status: 'done' });
};

// ---------- Admin: remove a charge from a bill ----------
// Void a single charge (design / voice-over / creative / AI Studio etc.) so it no
// longer counts against the builder's balance. Kept (status 'void') for an audit
// trail, not deleted; the note records who removed it and when.
const voidCharge = async (entryId, by = 'Admin') => {
  const entry = await BalanceEntry.findById(String(entryId));
  if (!entry || entry.kind !== 'charge') throw httpError('Charge not found.', 404);
  if (entry.status === 'void') throw httpError('This charge was already removed.');
  entry.status = 'void';
  entry.note = `${entry.note ? `${entry.note} · ` : ''}removed by ${by} on ${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`.slice(0, 200);
  entry.by = String(by || '');
  await entry.save();
  return entry;
};

// ---------- Refund: builder asks, admin approves ----------
const requestRefund = async (userId, by = '') => {
  const id = String(userId);
  if (await BalanceEntry.exists({ userId: id, kind: 'refund', status: { $in: ['requested', 'partial'] } })) throw httpError('You already asked for a refund. HomeFeet is checking it.');
  // Running ads: no refund. The builder stops the campaign completely first.
  const live = await AdCampaign.find({ ownerUserId: id, mode: 'managed', 'payment.status': 'paid', status: 'live' }).select('projectName').lean();
  if (live.length) throw httpError(`Your ads are running (${live.map((c) => c.projectName || 'Ad campaign').join(', ')}). To get money back, stop the campaign completely first.`);
  const st = await statement(id);
  if (st.refundableNow < 1) throw httpError('There is nothing to refund right now.');
  return BalanceEntry.create({
    userId: id, kind: 'refund', amount: st.refundableNow, status: 'requested', by: String(by || ''),
    refund: { requestedAt: new Date(), snapshot: { refundableNow: st.refundableNow, plan: st.plan.refundable, ads: st.ads.refundable, ai: st.ai.refundable, balance: st.balance, paused: 0 } }
  });
};

// Builder stops a HomeFeet-account campaign (with a reason):
//  mode 'pause' - ads pause, the money stays with HomeFeet, resume any time;
//  mode 'end'   - stopped completely: the unspent budget is taken off the next
//                 ad payment (future projects) or refunded on request, 14 days
//                 after the campaign payment. Can still be resumed until refunded.
const stopCampaign = async (userId, campaignId, reasonIn, by = '', modeIn = 'end') => {
  const mode = modeIn === 'pause' ? 'pause' : 'end';
  const reason = String(reasonIn || '').trim().slice(0, 500);
  if (reason.length < 3) throw httpError('Please tell us why you are stopping the campaign.');
  const c = await AdCampaign.findOne({ _id: String(campaignId), ownerUserId: String(userId), mode: 'managed', 'payment.status': 'paid' }).catch(() => null);
  if (!c) throw httpError('Campaign not found.', 404);
  if (['ended', 'rejected'].includes(c.status)) throw httpError('This campaign is already stopped.');
  if (mode === 'pause' && c.status !== 'live') throw httpError('Only running ads can be paused.');
  if (c.status === 'live') {
    const { setActive } = require('./adCampaigns');
    try { await setActive(c, false); } catch (err) {
      throw httpError(`Your ads could not be stopped just now (${err.message}). Please try again in a few minutes, or call HomeFeet on 9014011885.`, 502);
    }
  }
  if (mode === 'end') c.status = 'ended';
  c.stopped = { at: new Date(), by: String(by || ''), reason, mode };
  c.statusNote = mode === 'end' ? `Stopped by the builder: ${reason}` : `Paused by the builder: ${reason}`;
  await c.save();
  return c;
};

// Resume a campaign the builder paused or stopped (not once its money is refunded).
const resumeCampaign = async (userId, campaignId) => {
  const c = await AdCampaign.findOne({ _id: String(campaignId), ownerUserId: String(userId), mode: 'managed', 'payment.status': 'paid' }).catch(() => null);
  if (!c) throw httpError('Campaign not found.', 404);
  if (c.stopped?.refundedAt) throw httpError('The unspent budget of this campaign was refunded, so it can\'t be resumed. Start a new campaign instead.');
  if (c.status === 'ended') {
    if (!c.stopped?.at) throw httpError('This campaign has finished. Start a new campaign instead.');
    if (await BalanceEntry.exists({ userId: String(userId), kind: 'refund', status: { $in: ['requested', 'partial'] } })) throw httpError('You have asked for a refund. HomeFeet is checking it, so the campaign can\'t be resumed now.');
    if (c.endDate && new Date(c.endDate) < new Date()) throw httpError('The campaign end date has passed. Use "Add days" on the Ad Campaigns page, or start a new campaign.');
    // Its leftover may already be taken off a newer campaign's payment.
    if (adsPart([c.toObject()]).campaigns[0].leftBudget < 1) throw httpError('The budget left in this campaign was already used for your next campaign, so it can\'t be resumed.');
    c.status = 'paused';
  }
  if (c.status !== 'paused') throw httpError('Only a paused or stopped campaign can be resumed.');
  const { setActive } = require('./adCampaigns');
  try { await setActive(c, true); } catch (err) {
    throw httpError(`The ads could not be restarted just now (${err.message}). Please try again in a few minutes, or call HomeFeet on 9014011885.`, 502);
  }
  c.stopped = undefined;
  c.statusNote = '';
  await c.save();
  return c;
};

const razorpayRefund = async (paymentId, amount, notes) => {
  const res = await razorpayApi.post(`/payments/${paymentId}/refund`, { amount: Math.round(amount * 100), speed: 'normal', notes });
  return res.data?.id || '';
};

// Spread `amount` over payments (each up to its own amount) and refund them.
// Returns the parts with refund ids / errors.
const refundOver = async (payments, amount, source, label, notes) => {
  const parts = [];
  let left = r2(amount);
  for (const p of payments) {
    if (left < 1) break;
    // What Razorpay can still give back on this payment.
    const info = await razorpayApi.get(`/payments/${p.paymentId}`).then((r) => r.data).catch(() => null);
    const available = info ? r2(((Number(info.amount) || 0) - (Number(info.amount_refunded) || 0)) / 100) : p.amount;
    const take = r2(Math.min(left, p.amount, available));
    if (take < 1) continue;
    const part = { source, label, paymentId: p.paymentId, amount: take, refundId: '', error: '', at: new Date(), ref: p };
    try { part.refundId = await razorpayRefund(p.paymentId, take, notes); } catch (err) {
      part.error = err.response?.data?.error?.description || err.message;
    }
    parts.push(part);
    if (!part.error) left = r2(left - take);
  }
  return parts;
};

const approveRefund = async (entryId, by = 'Admin') => {
  const entry = await BalanceEntry.findById(entryId);
  if (!entry || entry.kind !== 'refund') throw httpError('Refund request not found.', 404);
  if (!['requested', 'partial'].includes(entry.status)) throw httpError(`This refund is already ${entry.status}.`);
  if (!isRazorpayConfigured()) throw httpError('Razorpay is not set up on the server.', 503);
  const userId = entry.userId;
  // Fresh ad spend first (Facebook reports it a few hours late).
  const { syncResults } = require('./adCampaigns');
  for (const c of await AdCampaign.find({ ownerUserId: userId, mode: 'managed', 'payment.status': 'paid', status: { $in: ['paused', 'ended'] } })) {
    await syncResults(c).catch(() => {});
  }
  const st = await statement(userId);
  const notes = { homefeetRefund: String(entry._id), userId };

  // Pieces with what they free up (gross) and what goes back (net, after dues).
  let due = Math.max(0, -st.balance);
  const pieces = [];
  if (st.balance > 0) pieces.push({ source: 'balance', label: 'HomeFeet balance', gross: st.balance, payments: st.topups.list.map((t) => ({ paymentId: t.paymentId, amount: r2(t.amount - t.refunded), topupId: t.id })).filter((t) => t.paymentId && t.amount > 0) });
  if (st.ai.refundable > 0) pieces.push({ source: 'ai', label: `AI calling (${st.ai.refundableMinutes} min left)`, gross: st.ai.refundable, payments: st.ai.payments });
  for (const c of st.ads.campaigns.filter((x) => x.refundable > 0)) pieces.push({ source: 'ads', label: `Ads: ${c.projectName}`, gross: c.refundable, payments: c.payments, campaign: c });
  if (st.plan.refundable > 0) pieces.push({ source: 'plan', label: 'Social Media Marketing plan', gross: st.plan.refundable, payments: [st.plan.payment] });
  for (const p of pieces) {
    const cut = p.source === 'balance' ? 0 : Math.min(due, p.gross);
    due = r2(due - cut);
    p.net = r2(p.gross - cut);
  }

  const allParts = [];
  let settlement = 0;
  let failed = false;
  const user = await User.findById(userId);
  for (const p of pieces) {
    const parts = p.net >= 1 ? await refundOver(p.payments, p.net, p.source, p.label, notes) : [];
    const paidBack = sum(parts.filter((x) => !x.error), (x) => x.amount);
    if (parts.some((x) => x.error)) failed = true;
    // Share of this piece settled (refunded money + dues covered by it).
    const share = p.net >= 1 ? paidBack / p.net : 1;
    const applied = r2(p.gross * share);
    if (applied <= 0) { allParts.push(...parts); continue; }
    if (p.source !== 'balance') settlement = r2(settlement + (applied - paidBack));
    if (p.source === 'balance') {
      for (const x of parts.filter((y) => !y.error)) await BalanceEntry.updateOne({ _id: x.ref.topupId }, { $inc: { refunded: x.amount } });
    } else if (p.source === 'ai') {
      const minutes = Math.min(st.ai.refundableMinutes, Math.round(applied / (st.ai.perMinute || 1)));
      await AiCallSettings.updateOne({ builderUserId: userId }, {
        $inc: { minutesBalance: -minutes },
        $push: { topUps: { at: new Date(), minutes: -minutes, amount: -paidBack, by: 'refund', note: `Refunded ${minutes} unused minutes`, paymentId: parts.map((x) => x.paymentId).join(',') } }
      });
      for (const x of parts.filter((y) => !y.error)) await AiMinutePurchase.updateOne({ paymentId: x.paymentId }, { $inc: { refunded: x.amount } });
    } else if (p.source === 'ads') {
      const c = await AdCampaign.findById(p.campaign.campaignId);
      if (c) {
        c.carry = c.carry || {};
        c.carry.settled = r2((Number(c.carry.settled) || 0) - p.campaign.leftBudget * share);
        if (c.status === 'paused') c.status = 'ended';
        c.statusNote = `Unspent ad budget refunded (₹${paidBack.toLocaleString('en-IN')}).`;
        c.stopped = { ...(c.stopped?.toObject?.() || c.stopped || {}), refundedAt: new Date() };
        c.markModified('carry');
        await c.save();
      }
    } else if (p.source === 'plan' && user) {
      const pay = user.campaignPlan.payments[st.plan.payment.index];
      if (pay) { pay.refunded = paidBack; pay.refundedAt = new Date(); }
      const { cancel } = require('./campaignPlans');
      await cancel(user);
      user.markModified('campaignPlan');
      await user.save();
    }
    allParts.push(...parts);
  }
  if (settlement > 0) await BalanceEntry.create({ userId, kind: 'settlement', amount: settlement, note: 'WhatsApp / design dues taken from the refund', by, status: 'done' });

  const paidTotal = sum(allParts.filter((x) => !x.error), (x) => x.amount) + sum((entry.refund?.parts || []).filter((x) => !x.error), (x) => x.amount);
  entry.refund.parts = [...(entry.refund?.parts || []), ...allParts.map(({ ref, ...x }) => x)];
  entry.refund.decidedAt = new Date();
  entry.refund.decidedBy = by;
  entry.amount = r2(paidTotal);
  entry.status = failed ? 'partial' : 'paid';
  entry.markModified('refund');
  await entry.save();
  // GST credit note for each refunded payment (against its tax invoice).
  const gst = require('./gstInvoices');
  await gst.ensureInvoices(userId).catch(() => {});
  for (const x of allParts.filter((y) => !y.error && y.refundId)) {
    await gst.creditNoteFor({ refundEntryId: String(entry._id), paymentId: x.paymentId, amount: x.amount, refundId: x.refundId })
      .catch((err) => console.error('[refund] credit note', err.message));
  }
  return { entry, statement: await statement(userId) };
};

const rejectRefund = async (entryId, reason, by = 'Admin') => {
  const entry = await BalanceEntry.findById(entryId);
  if (!entry || entry.kind !== 'refund') throw httpError('Refund request not found.', 404);
  if (entry.status !== 'requested') throw httpError(`This refund is already ${entry.status}.`);
  entry.status = 'rejected';
  entry.refund.decidedAt = new Date();
  entry.refund.decidedBy = by;
  entry.refund.reason = String(reason || '').slice(0, 300);
  entry.markModified('refund');
  await entry.save();
  return entry;
};

// Admin list: refund requests (open first) with each account's statement.
const listRefunds = async () => {
  const list = await BalanceEntry.find({ kind: 'refund' }).sort({ createdAt: -1 }).limit(100).lean();
  const users = await User.find({ _id: { $in: [...new Set(list.map((e) => e.userId))] } }).select('firstName lastName phone builderCompanyName').lean();
  const userOf = Object.fromEntries(users.map((u) => [String(u._id), u]));
  const open = list.filter((e) => ['requested', 'partial'].includes(e.status));
  const statements = Object.fromEntries(await Promise.all([...new Set(open.map((e) => e.userId))].map(async (u) => [u, await statement(u)])));
  return list
    .sort((a, b) => (['requested', 'partial'].includes(b.status) ? 1 : 0) - (['requested', 'partial'].includes(a.status) ? 1 : 0))
    .map((e) => ({ ...e, id: String(e._id), user: userOf[e.userId] || null, statement: statements[e.userId] || null }));
};

const findAccount = async (phone) => {
  const digits = String(phone || '').replace(/\D/g, '').slice(-10);
  if (digits.length !== 10) throw httpError('Enter a 10-digit phone number.');
  const user = await User.findOne({ phone: { $in: [digits, `91${digits}`, `+91${digits}`] } }).select('firstName lastName phone builderCompanyName accountType').lean();
  if (!user) throw httpError('No account with that phone number.', 404);
  return user;
};

module.exports = {
  REFUND_DAYS, WHATSAPP_RATE, SERVICES, statement, createTopupOrder, verifyTopup, addCharge, voidCharge,
  requestRefund, stopCampaign, resumeCampaign, approveRefund, rejectRefund, listRefunds, findAccount
};
