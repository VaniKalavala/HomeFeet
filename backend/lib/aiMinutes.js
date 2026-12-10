// Builders buy AI calling minutes online: 500 to 10,000 units (1 unit = 1
// minute) at Rs 3.50 + 18% GST. Paying adds the minutes and switches AI
// calling on. A payment whose browser closed before we heard back is picked
// up the next time the AI Calling tab loads (reconcile).
const crypto = require('crypto');
const { keyId, keySecret, razorpayApi, isRazorpayConfigured } = require('../config/razorpay.config');
const AiCallSettings = require('../models/AiCallSettings');
const AiMinutePurchase = require('../models/AiMinutePurchase');

const PRICING = { rate: 3.5, gstPercent: 18, minUnits: 500, maxUnits: 10000 };
const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const r2 = (n) => Math.round(n * 100) / 100;

const quote = (units) => {
  const base = r2(units * PRICING.rate);
  const gst = r2(base * PRICING.gstPercent / 100);
  return { units, rate: PRICING.rate, base, gstPercent: PRICING.gstPercent, gst, total: r2(base + gst) };
};

const checkUnits = (value) => {
  const units = Number(value);
  if (!Number.isInteger(units) || units < PRICING.minUnits || units > PRICING.maxUnits) {
    throw httpError(`Choose between ${PRICING.minUnits} and ${PRICING.maxUnits.toLocaleString('en-IN')} units (whole numbers).`);
  }
  return units;
};

const createOrder = async (builderUserId, boughtBy, unitsIn) => {
  const units = checkUnits(unitsIn);
  if (!isRazorpayConfigured()) throw httpError('Online payment is not set up on the server. Contact HomeFeet.', 503);
  const q = quote(units);
  const res = await razorpayApi.post('/orders', {
    amount: Math.round(q.total * 100),
    currency: 'INR',
    receipt: `ai_${String(builderUserId).slice(-8)}_${Date.now().toString(36)}`,
    notes: { aiMinutes: String(units), builderUserId: String(builderUserId) }
  });
  await AiMinutePurchase.create({ builderUserId: String(builderUserId), boughtBy: String(boughtBy || ''), ...q, orderId: res.data.id });
  return { keyId, order: res.data, quote: q };
};

// Mark the purchase paid (once) and add the minutes.
const credit = async (purchase, paymentId) => {
  const won = await AiMinutePurchase.findOneAndUpdate(
    { _id: purchase._id, status: 'created' },
    { $set: { status: 'paid', paymentId, paidAt: new Date() } },
    { new: true }
  );
  if (!won) return false; // already credited
  const settings = await AiCallSettings.findOne({ builderUserId: won.builderUserId });
  const now = new Date();
  const topUp = { at: now, minutes: won.units, amount: won.total, by: 'online payment', paymentId, note: `Paid online · ₹${won.rate}/min + ${won.gstPercent}% GST` };
  if (!settings) {
    await AiCallSettings.create({ builderUserId: won.builderUserId, enabled: true, enabledAt: now, minutesBalance: won.units, pricePerMinute: won.rate, topUps: [topUp] });
  } else {
    const set = { pricePerMinute: won.rate };
    if (!settings.enabled) Object.assign(set, { enabled: true, enabledAt: now }); // only leads from now on are called
    await AiCallSettings.updateOne({ _id: settings._id }, { $inc: { minutesBalance: won.units }, $push: { topUps: topUp }, $set: set });
  }
  return true;
};

const verify = async (builderUserId, { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = {}) => {
  if (!orderId || !paymentId || !signature) throw httpError('Missing payment details.');
  const purchase = await AiMinutePurchase.findOne({ orderId, builderUserId: String(builderUserId) });
  if (!purchase) throw httpError('This payment is for a different order.');
  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  if (expected.length !== String(signature).length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)))) {
    throw httpError('Payment verification failed.');
  }
  await credit(purchase, paymentId);
  return { units: purchase.units };
};

// Paid on Razorpay but the browser closed before verify: ask Razorpay.
const reconcile = async (builderUserId) => {
  if (!isRazorpayConfigured()) return 0;
  const since = new Date(Date.now() - 3 * 24 * 3600 * 1000);
  const open = await AiMinutePurchase.find({ builderUserId: String(builderUserId), status: 'created', createdAt: { $gte: since } }).limit(5);
  let added = 0;
  for (const p of open) {
    try {
      const res = await razorpayApi.get(`/orders/${p.orderId}/payments`);
      const ok = (res.data?.items || []).find((x) => x.status === 'captured');
      if (ok && await credit(p, ok.id)) added += p.units;
    } catch { /* try again next time */ }
  }
  return added;
};

module.exports = { PRICING, quote, checkUnits, createOrder, verify, reconcile, credit };
