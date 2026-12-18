// Buyers from marketing leads, for registered builders (Properties > Buyer).
//
// GET  /api/lead-buyers              - people who enquired about OTHER builders'
//                                      projects: what they looked for (BHK,
//                                      area, size, budget), no name/number
//                                      until unlocked. The builder's own
//                                      marketing leads are never listed.
// POST /api/lead-buyers/:key/unlock  - show the mobile number: needs an active
//                                      builder membership or a contact-reveal
//                                      credit (one credit per buyer, once).
//
// Only approved builders (and admin) can use these.
const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Property = require('../models/Property');
const MarketingLead = require('../models/MarketingLead');
const TeamMember = require('../models/TeamMember');
const LeadBuyerUnlock = require('../models/LeadBuyerUnlock');
const { mobileOf, isTestLead } = require('../lib/leadBuyers');

const router = express.Router();
const ADMIN_PHONES = String(process.env.ADMIN_PHONES || '9014011885,7416995503').split(',').map((x) => x.trim());
const isAdmin = (u) => u.accountType === 'admin' || ADMIN_PHONES.includes(u.phone);
const hasMembership = (u) => u.builderSubscriptionPlan && u.builderSubscriptionPlan !== 'none'
  && u.builderSubscriptionExpiresAt && new Date(u.builderSubscriptionExpiresAt) > new Date();
// Opaque id for a buyer, so the mobile number is not in the list.
const keyOf = (mobile) => crypto.createHmac('sha256', process.env.JWT_SECRET || 'secret').update(`lead-buyer:${mobile}`).digest('hex').slice(0, 20);

const builderOnly = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Please log in.' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    if (!user) return res.status(401).json({ error: 'Please log in.' });
    if (!isAdmin(user) && !(user.accountType === 'builder' && user.builderVerificationStatus === 'approved')) {
      return res.status(403).json({ error: 'Only registered (approved) builders can see buyers from HomeFeet enquiries.' });
    }
    req.me = user;
    next();
  } catch {
    res.status(401).json({ error: 'Please log in again.' });
  }
};

const bhkOf = (p) => {
  const all = [p.bedrooms, ...(p.floorPlanUnits || []).map((u) => u.bedrooms)].join(' ');
  return [...new Set((all.match(/\d+(\.5)?\s*bhk/gi) || []).map((x) => x.replace(/\s+/g, ' ').toUpperCase().replace(/(\d)\s?BHK/, '$1 BHK')))].sort();
};

// Everyone who enquired, grouped by mobile number, minus the builder's own leads.
const buyersFor = async (me) => {
  const myId = String(me._id);
  const [myProps, myTeam] = await Promise.all([
    Property.find({ userId: myId }).select('_id').lean(),
    TeamMember.find({ builderUserId: myId }).select('phone').lean()
  ]);
  const mine = new Set(myProps.map((p) => String(p._id)));
  const leads = await MarketingLead.find({ ownerUserId: { $ne: myId }, propertyId: { $nin: [...mine] } })
    .select('name phone email feedback leadAt propertyId').sort({ leadAt: -1 }).limit(20000).lean();
  const props = await Property.find({ _id: { $in: [...new Set(leads.map((l) => l.propertyId))].filter((id) => /^[a-f\d]{24}$/i.test(id)) } })
    .select('bedrooms floorPlanUnits locality city developmentType propertyType flatSize flatSizeMin flatSizeMax totalBudget totalBudgetOnwards squareFeetPrice possessionStatus userId').lean();
  const propById = new Map(props.map((p) => [String(p._id), p]));
  const skipPhones = new Set([me.phone, ...myTeam.map((t) => t.phone), ...ADMIN_PHONES].filter(Boolean));
  // A buyer who also enquired about one of MY projects is my lead: never sell it back to me.
  const myLeadPhones = new Set((await MarketingLead.find({ $or: [{ ownerUserId: myId }, { propertyId: { $in: [...mine] } }] }).select('phone').lean()).map((l) => mobileOf(l.phone)).filter(Boolean));

  const people = new Map();
  for (const l of leads) {
    const mobile = mobileOf(l.phone);
    if (!mobile || skipPhones.has(mobile) || myLeadPhones.has(mobile) || isTestLead(l, mobile)) continue;
    const p = propById.get(String(l.propertyId));
    if (!p || String(p.userId || '') === myId) continue;
    const person = people.get(mobile) || { mobile, name: '', email: '', lastAt: null, enquiries: [] };
    if (!person.name && l.name) person.name = String(l.name).trim();
    if (!person.email && l.email) person.email = String(l.email).trim();
    if (!person.lastAt || (l.leadAt && l.leadAt > person.lastAt)) person.lastAt = l.leadAt;
    const sig = String(l.propertyId);
    if (!person.enquiries.some((e) => e.sig === sig)) {
      person.enquiries.push({
        sig, bhk: bhkOf(p), locality: p.locality || '', city: p.city || '',
        type: p.developmentType || p.propertyType || '',
        size: p.flatSizeMin && p.flatSizeMax ? `${p.flatSizeMin} - ${p.flatSizeMax}` : (p.flatSize || ''),
        budget: p.totalBudget ? `${p.totalBudget}${p.totalBudgetOnwards ? ' onwards' : ''}` : '',
        possession: p.possessionStatus || '', at: l.leadAt || null
      });
    }
    people.set(mobile, person);
  }
  return [...people.values()];
};

router.get('/lead-buyers', builderOnly, async (req, res) => {
  try {
    const me = req.me;
    const people = await buyersFor(me);
    const unlocked = new Set((await LeadBuyerUnlock.find({ builderUserId: String(me._id) }).select('phone').lean()).map((u) => u.phone));
    const buyers = people
      .sort((a, b) => new Date(b.lastAt || 0) - new Date(a.lastAt || 0))
      .slice(0, 500)
      .map((p) => {
        const open = unlocked.has(p.mobile) || isAdmin(me);
        const first = (p.name.split(/\s+/)[0] || 'Buyer');
        return {
          key: keyOf(p.mobile),
          name: open ? (p.name || 'Buyer') : `${first.charAt(0).toUpperCase()}${'*'.repeat(Math.max(2, Math.min(first.length - 1, 5)))}`,
          lastEnquiryAt: p.lastAt,
          enquiries: p.enquiries.map(({ sig, ...e }) => e),
          unlocked: open,
          contact: open ? { phone: p.mobile, email: p.email } : null
        };
      });
    res.json({
      buyers,
      access: { membership: hasMembership(me), credits: me.buyerContactCredits || 0 }
    });
  } catch (err) {
    console.error('[lead buyers] list', err);
    res.status(500).json({ error: 'Could not load buyers.' });
  }
});

router.post('/lead-buyers/:key/unlock', builderOnly, async (req, res) => {
  try {
    const me = req.me;
    const person = (await buyersFor(me)).find((p) => keyOf(p.mobile) === String(req.params.key));
    if (!person) return res.status(404).json({ error: 'This buyer is not available.' });
    const contact = { name: person.name || 'Buyer', phone: person.mobile, email: person.email };
    const done = await LeadBuyerUnlock.findOne({ builderUserId: String(me._id), phone: person.mobile }).lean();
    if (done || isAdmin(me)) return res.json({ contactUnlocked: true, contact, credits: me.buyerContactCredits || 0 });

    let via = '';
    if (hasMembership(me)) via = 'subscription';
    else {
      // Take one credit only if there is one (no going below zero on double clicks).
      const r = await User.updateOne({ _id: me._id, buyerContactCredits: { $gt: 0 } }, { $inc: { buyerContactCredits: -1 } });
      if (r.modifiedCount) via = 'buyer_credit';
    }
    if (!via) {
      return res.status(402).json({ paymentRequired: true, message: 'Buy a contact-reveal pack to see this buyer\'s mobile number. One credit shows one buyer.' });
    }
    try {
      await LeadBuyerUnlock.create({ builderUserId: String(me._id), phone: person.mobile, via });
    } catch (err) {
      // Unlocked at the same moment by another click: give the credit back.
      if (err.code === 11000 && via === 'buyer_credit') await User.updateOne({ _id: me._id }, { $inc: { buyerContactCredits: 1 } });
      else if (err.code !== 11000) throw err;
    }
    const fresh = await User.findById(me._id).select('buyerContactCredits').lean();
    res.json({ contactUnlocked: true, contact, via, credits: fresh?.buyerContactCredits || 0 });
  } catch (err) {
    console.error('[lead buyers] unlock', err);
    res.status(500).json({ error: 'Could not show the contact.' });
  }
});

module.exports = router;
