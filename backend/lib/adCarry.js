// Ad money carried over to the builder's next ad payment (HomeFeet-account
// campaigns only - in their own ad account Facebook/Google bill them).
//
// For every paid campaign:  spent (Meta/Google, all runs)
//                         - paid ad budget
//                         - carry already settled for it
//   > 0 -> HomeFeet spent more than the builder paid: ADDED to the next bill
//          (counted as soon as it happens, also while the ad is running)
//   < 0 -> money left over: TAKEN OFF the next payment, once the campaign
//          has ended (a running ad still needs it)
// The next ad payment (new campaign or "add days") includes the balance, and
// once it is paid each campaign's carry.settled is updated, so the same
// money is never charged or credited twice.
const AdCampaign = require('../models/AdCampaign');

const spentOf = (c) => {
  const run = (r) => (c.platforms || []).reduce((t, p) => t + (Number(r?.[p]?.spend) || 0), 0);
  return run(c) + (c.history || []).reduce((t, h) => t + run(h), 0);
};

// What one campaign adds to (+) or takes off (-) the next payment.
const outstandingOf = (c) => {
  if (c.mode === 'own_account' || c.payment?.status !== 'paid') return 0;
  const paid = (Number(c.pricing?.adBudget) || 0) + (Number(c.carry?.settled) || 0);
  const diff = spentOf(c) - paid;
  return c.status === 'ended' ? diff : Math.max(0, diff);
};

// The builder's balance now, with the campaigns it comes from.
const carryFor = async (ownerUserId) => {
  const list = await AdCampaign.find({ ownerUserId: String(ownerUserId), mode: 'managed', 'payment.status': 'paid' }).lean();
  const items = list
    .map((c) => ({ campaignId: String(c._id), projectName: c.projectName || 'Ad campaign', amount: Math.round(outstandingOf(c)), ended: c.status === 'ended' }))
    .filter((i) => Math.abs(i.amount) >= 1);
  return { amount: items.reduce((t, i) => t + i.amount, 0), items };
};

// A price with the balance added. Extra spend is added in full; a credit
// never takes the total below zero (the rest stays for the payment after).
// Ad money carries GST like the ad budget itself (price.gstBase 'all'): extra
// spend is added with GST, an unused-budget credit gives its GST back too.
// carryFrom amounts stay in ad-budget rupees (what settleCarry records).
const withCarry = (price, carry) => {
  const base = Math.round(Number(price.total) || 0);
  const g = price.gstBase === 'all' ? 1 + (Number(require('./adsConfig').pricing().gstPercent) || 0) / 100 : 1;
  const extra = carry.items.filter((i) => i.amount > 0);
  const credits = carry.items.filter((i) => i.amount < 0);
  let room = base + extra.reduce((t, i) => t + Math.round(i.amount * g), 0);
  const carryFrom = extra.map((i) => ({ campaignId: i.campaignId, projectName: i.projectName, amount: i.amount }));
  for (const i of credits) {
    if (room <= 0) break;
    const gross = Math.min(room, Math.round(-i.amount * g));
    const net = Math.min(-i.amount, Math.round(gross / g));
    carryFrom.push({ campaignId: i.campaignId, projectName: i.projectName, amount: -net });
    room -= gross;
  }
  const carryOver = carryFrom.reduce((t, i) => t + i.amount, 0);
  const carryGst = Math.round(carryOver * (g - 1)); // kept apart from price.gst so a refreshed order never counts it twice
  return { price: { ...price, carryOver, carryGst, total: Math.max(0, base + carryOver + carryGst) }, carryFrom };
};

// After the payment (or when the credit covered everything): mark the money as settled.
const settleCarry = async (carryFrom = []) => {
  for (const i of carryFrom) {
    if (!i?.campaignId || !i.amount) continue;
    await AdCampaign.updateOne({ _id: i.campaignId }, { $inc: { 'carry.settled': i.amount } });
  }
};

// Shown to the builder / admin.
const describe = (amount) => (amount > 0 ? 'Previous extra ad spend' : 'Unused ad budget credit');

module.exports = { spentOf, outstandingOf, carryFor, withCarry, settleCarry, describe };
