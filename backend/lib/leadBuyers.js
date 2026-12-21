// Buyers from marketing leads: every real person who enquired about a project
// listed on HomeFeet (Google Sheet import, Meta / Google lead forms) gets a
// HomeFeet buyer account, so they can sign in with their mobile number (OTP)
// and explore the listed projects.
//
// - One account per mobile number: a person who enquired several times, or for
//   several projects, is added once.
// - Test leads (test / dummy / sample names, fake numbers like 9999999999 or
//   1234567890, Meta's "<test lead: dummy data ...>") are skipped.
// - Numbers that already have a HomeFeet account, belong to a builder's team
//   member, a listed property's contact, or an admin are skipped.
const MarketingLead = require('../models/MarketingLead');
const User = require('../models/User');
const TeamMember = require('../models/TeamMember');
const Property = require('../models/Property');

const LEAD_WELCOME = 'You enquired earlier about properties listed on HomeFeet, so your HomeFeet account is ready. '
  + 'Please sign in with your mobile number (OTP) and explore the projects listed on homefeet.in.';

// 10-digit Indian mobile from "+91 98490 12345", "919849012345", "09849012345"...
const mobileOf = (value) => {
  let d = String(value || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : '';
};

const TEST_WORDS = /(<\s*test lead|dummy|\btest(ing)?\b|\bsample\b|\bfake\b|\basdf|\bqwer|\bxyz\b|\babc\b)/i;
const FAKE_NUMBERS = new Set(['9876543210', '6789012345', '9123456789', '9012345678', '7894561230', '9999988888', '8888899999']);
const isFakeNumber = (m) => /^(\d)\1{9}$/.test(m) || FAKE_NUMBERS.has(m) || /^(\d{2})\1{4}$/.test(m) || /^(\d{5})\1$/.test(m);
const isTestLead = (lead, mobile) =>
  TEST_WORDS.test(lead.name || '') || TEST_WORDS.test(lead.feedback || '')
  || /(@example\.|@test\.|^test)/i.test(lead.email || '') || isFakeNumber(mobile);

const cleanName = (name) => String(name || '').replace(/[^\p{L}\p{M} .'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim()) ? String(e).trim().toLowerCase() : '';

const adminPhones = () => String(process.env.ADMIN_PHONES || '9014011885,7416995503').split(',').map((x) => x.trim()).filter(Boolean);

let running = null;

const syncLeadBuyers = async ({ dryRun = false } = {}) => {
  const leads = await MarketingLead.find({}).select('name phone email feedback leadAt propertyId source').sort({ leadAt: 1 }).lean();
  const counts = { leads: leads.length, people: 0, added: 0, alreadyHaveAccount: 0, testLeads: 0, noMobile: 0, failed: 0 };

  // One entry per mobile number (repeated enquiries merged).
  const people = new Map();
  for (const lead of leads) {
    const mobile = mobileOf(lead.phone);
    if (!mobile) { counts.noMobile += 1; continue; }
    if (isTestLead(lead, mobile)) { counts.testLeads += 1; continue; }
    const p = people.get(mobile) || { mobile, name: '', email: '', propertyIds: new Set(), firstAt: null, lastAt: null };
    const name = cleanName(lead.name);
    if (name.length >= 2) p.name = name;               // newest good name wins
    if (validEmail(lead.email)) p.email = validEmail(lead.email);
    if (lead.propertyId) p.propertyIds.add(String(lead.propertyId));
    const at = lead.leadAt ? new Date(lead.leadAt) : null;
    if (at && (!p.firstAt || at < p.firstAt)) p.firstAt = at;
    if (at && (!p.lastAt || at > p.lastAt)) p.lastAt = at;
    people.set(mobile, p);
  }
  counts.people = people.size;
  if (!people.size) return counts;

  const mobiles = [...people.keys()];
  const [users, team, props] = await Promise.all([
    User.find({ phone: { $in: mobiles } }).select('phone').lean(),
    TeamMember.find({ phone: { $in: mobiles } }).select('phone').lean(),
    Property.find({ phone: { $in: mobiles } }).select('phone').lean()
  ]);
  const skip = new Set([...users, ...team, ...props].map((x) => String(x.phone)).concat(adminPhones()));
  const emails = [...people.values()].map((p) => p.email).filter(Boolean);
  const takenEmails = new Set((await User.find({ email: { $in: emails } }).select('email').lean()).map((u) => u.email));

  for (const p of people.values()) {
    if (skip.has(p.mobile)) { counts.alreadyHaveAccount += 1; continue; }
    if (dryRun) { counts.added += 1; continue; }
    const [firstName, ...rest] = (p.name || 'HomeFeet Buyer').split(' ');
    const doc = {
      phone: p.mobile, firstName: firstName.length >= 2 ? firstName : (p.name || 'HomeFeet'), lastName: rest.join(' '),
      accountType: 'buyer', builderVerificationStatus: 'not_required', isVerified: false,
      leadImport: { at: new Date(), propertyIds: [...p.propertyIds], firstEnquiryAt: p.firstAt, lastEnquiryAt: p.lastAt }
    };
    if (p.email && !takenEmails.has(p.email)) { doc.email = p.email; takenEmails.add(p.email); }
    try {
      await User.create(doc);
      counts.added += 1;
    } catch (err) {
      if (err.code === 11000) counts.alreadyHaveAccount += 1; else { counts.failed += 1; console.error('[lead buyers]', p.mobile.slice(-4), err.message); }
    }
  }
  return counts;
};

// Run once now and then every hour (new leads arrive from sheets and ad forms).
const runOnce = () => {
  if (running) return running;
  running = require('./whatsappIntake').fixWhatsAppOwnerAccounts()
    .then((n) => { if (n) console.log(`[lead buyers] ${n} WhatsApp-made owner accounts changed to buyer`); })
    .catch((err) => console.error('[whatsapp owners]', err.message))
    .then(() => syncLeadBuyers())
    .then((c) => { if (c.added) console.log(`[lead buyers] added ${c.added} buyer accounts from marketing leads`); return c; })
    .catch((err) => { console.error('[lead buyers]', err.message); return null; })
    .finally(() => { running = null; });
  return running;
};
const startLeadBuyerSync = () => {
  setTimeout(runOnce, 2 * 60 * 1000);
  setInterval(runOnce, 60 * 60 * 1000);
};

module.exports = { syncLeadBuyers, startLeadBuyerSync, runOnce, mobileOf, isTestLead, LEAD_WELCOME };
