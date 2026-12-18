// HomeFeet portal WhatsApp campaign to builder contacts.
//
// One approved Marketing template ("homefeet_builder_invite") serves every
// builder: {{1}} = company name, {{2}} = city. It is sent only to contacts
// marked genuine/consented AND opted in, never to anyone who opted out, at
// most once a week per contact, and in batches under a daily limit so the
// WhatsApp number keeps a good quality rating.
//
// Replies (from the webhook):
//   "Stop updates" / STOP / unsubscribe -> opted out for good (campaigns and
//     daily digests)
//   "I'm interested" -> marked interested, admin alerted on WhatsApp
//   any other reply to the campaign -> saved on the contact, admin alerted
const BuilderContact = require('../models/BuilderContact');
const AppSetting = require('../models/AppSetting');
const { sendTemplate, toWhatsAppNumber } = require('./marketingLeadWhatsApp');
const { createTemplateFromSpec, getTemplateStatusByName, templateName } = require('./leadTemplates');

const SITE = () => (process.env.PUBLIC_SITE_URL || 'https://www.homefeet.in').replace(/\/$/, '');
// HomeFeet logo on white, 1200 x 628 (WhatsApp's 1.91:1 header shape), JPG.
const BANNER = 'https://www.homefeet.in/banners/homefeet-whatsapp-1200x628.jpg';

const BUILDER_TEMPLATE = {
  name: process.env.WHATSAPP_BUILDER_CAMPAIGN_TEMPLATE || 'homefeet_builder_invite',
  category: 'MARKETING',
  headerImageUrl: BANNER,
  body: [
    '🏗️ Hello {{1}},',
    '',
    'HomeFeet helps builders in {{2}} sell faster:',
    '',
    '✅ List your projects free on www.homefeet.in',
    '📲 Get verified buyer enquiries directly on WhatsApp',
    '📊 Free marketing-lead CRM: your Facebook/Instagram leads, follow-ups and site visits in one place, with automatic WhatsApp to every new lead',
    '🔔 Instant alerts when a buyer replies',
    '',
    'Reply or tap a button below to get started.',
    '',
    '- Team HomeFeet'
  ].join('\n'),
  examples: ['Vaarahi Builders', 'Hyderabad'],
  footer: 'Reply STOP to unsubscribe',
  buttons: [
    { type: 'URL', text: 'Visit website', url: 'https://www.homefeet.in/post-property' },
    { type: 'QUICK_REPLY', text: "I'm interested" },
    { type: 'QUICK_REPLY', text: 'Stop updates' }
  ]
};

const DAILY_LIMIT = () => Math.max(1, Number(process.env.BUILDER_CAMPAIGN_DAILY_LIMIT) || 200);
const RESEND_AFTER_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const istMidnight = (now = new Date()) => new Date(`${new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)}T00:00:00+05:30`);

const escapeRegex = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cityFilter = (city) => (city && city !== 'all' ? { city: new RegExp(`^${escapeRegex(city)}$`, 'i') } : {});

// Contacts that may get the campaign now (numbers are checked in code:
// they are saved in many formats, e.g. "+91 98480 12345").
const eligibleQuery = (city, now = new Date(), onlyNew = false) => ({
  ...cityFilter(city),
  isGenuineContact: true,
  dailyDigestEnabled: true,
  campaignOptOut: { $ne: true },
  mobile: { $nin: ['', null] },
  // onlyNew: contacts never invited (the automatic daily run).
  $or: onlyNew ? [{ campaignSentAt: null }] : [{ campaignSentAt: null }, { campaignSentAt: { $lt: new Date(now.getTime() - RESEND_AFTER_DAYS * DAY_MS) } }]
});
const eligibleContacts = async (city, limit = Infinity, onlyNew = false) => {
  const all = await BuilderContact.find(eligibleQuery(city, new Date(), onlyNew)).sort({ campaignSentAt: 1, createdAt: 1 }).limit(5000);
  return all.filter((c) => toWhatsAppNumber(c.mobile)).slice(0, limit);
};
// Matches a number however it was typed: its last 10 digits with anything
// (spaces, dashes) between them, at the end of the field.
const phoneRegex = (last10) => `${last10.split('').join('\\D*')}\\D*$`;

const sentTodayCount = () => BuilderContact.countDocuments({ campaignStatus: 'sent', campaignSentAt: { $gte: istMidnight() } });

// For the Admin Panel: template status, how many can be sent, today's count, job.
let job = null;
const getCampaignOverview = async (city = 'all') => {
  const [template, eligible, sentToday, totals] = await Promise.all([
    getTemplateStatusByName(BUILDER_TEMPLATE.name),
    eligibleContacts(city).then((list) => list.length),
    sentTodayCount(),
    BuilderContact.aggregate([
      { $match: cityFilter(city) },
      { $group: {
        _id: null,
        contacts: { $sum: 1 },
        consented: { $sum: { $cond: [{ $and: ['$isGenuineContact', '$dailyDigestEnabled', { $ne: ['$campaignOptOut', true] }] }, 1, 0] } },
        interested: { $sum: { $cond: ['$campaignInterested', 1, 0] } },
        optedOut: { $sum: { $cond: ['$campaignOptOut', 1, 0] } },
        sent: { $sum: { $cond: [{ $eq: ['$campaignStatus', 'sent'] }, 1, 0] } }
      } }
    ])
  ]);
  return {
    template: { ...template, body: BUILDER_TEMPLATE.body, footer: BUILDER_TEMPLATE.footer, buttons: BUILDER_TEMPLATE.buttons.map((b) => b.text) },
    eligible,
    sentToday,
    dailyLimit: DAILY_LIMIT(),
    remainingToday: Math.max(0, DAILY_LIMIT() - sentToday),
    totals: totals[0] || { contacts: 0, consented: 0, interested: 0, optedOut: 0, sent: 0 },
    job,
    auto: await getAutoInvite(),
    newContacts: (await eligibleContacts(city, Infinity, true)).length
  };
};

const createBuilderTemplate = async () => {
  const before = await getTemplateStatusByName(BUILDER_TEMPLATE.name);
  if (before.status !== 'MISSING') return { status: before, created: false };
  await createTemplateFromSpec(BUILDER_TEMPLATE);
  return { status: await getTemplateStatusByName(BUILDER_TEMPLATE.name), created: true };
};

const sendOne = (to, contact) => sendTemplate(to, BUILDER_TEMPLATE.name, [
  String(contact.companyName || contact.contactPersonName || 'there').replace(/[\r\n\t]+/g, ' ').slice(0, 120),
  String(contact.city || 'your city').slice(0, 60)
], BANNER);

// Test send to any number (nothing saved).
const sendBuilderTest = async (phone, city = 'Hyderabad') => {
  const to = toWhatsAppNumber(phone);
  if (!to) return { ok: false, error: 'Enter a 10-digit mobile number.' };
  const st = await getTemplateStatusByName(BUILDER_TEMPLATE.name);
  if (st.status !== 'APPROVED') return { ok: false, error: `The ${st.name} template is ${String(st.status).toLowerCase()} in Meta${st.reason ? ` (${st.reason})` : ''}. It must be Approved first.` };
  try {
    const id = await sendOne(to, { companyName: 'Test Builders', city });
    return { ok: true, message: `Sent the builder campaign test to +${to}.`, messageId: id };
  } catch (err) {
    return { ok: false, error: `Meta refused the message: ${err.message}` };
  }
};

// Start sending to up to `limit` eligible contacts (capped by what is left
// of today's limit). Runs in the background; progress is in `job`.
const startBuilderCampaign = async ({ city = 'all', limit, onlyNew = false, source = 'admin' } = {}) => {
  if (job && job.running) return { ok: false, error: 'A campaign is already sending. Wait for it to finish.' };
  const st = await getTemplateStatusByName(BUILDER_TEMPLATE.name);
  if (st.status !== 'APPROVED') return { ok: false, error: `The ${st.name} template is ${String(st.status).toLowerCase()} in Meta${st.reason ? ` (${st.reason})` : ''}. It must be Approved first.` };
  const remaining = Math.max(0, DAILY_LIMIT() - await sentTodayCount());
  if (!remaining) return { ok: false, error: `Today's limit of ${DAILY_LIMIT()} builder messages is used up. Send the rest tomorrow.` };
  const take = Math.min(remaining, Math.max(1, Number(limit) || remaining));
  const contacts = await eligibleContacts(city, take, onlyNew);
  if (!contacts.length) return { ok: false, error: onlyNew ? 'No new builder contacts to invite.' : 'No contacts to send to: only genuine/consented contacts with the opt-in ticked, not opted out and not messaged in the last 7 days.' };

  job = { running: true, source, city, total: contacts.length, sent: 0, failed: 0, startedAt: new Date(), finishedAt: null, errors: [] };
  (async () => {
    for (const c of contacts) {
      const to = toWhatsAppNumber(c.mobile);
      const update = { campaignSentAt: new Date(), campaignDelivery: '' };
      if (!to) {
        Object.assign(update, { campaignStatus: 'failed', campaignError: 'Invalid mobile number' });
        job.failed += 1;
      } else {
        try {
          const id = await sendOne(to, c);
          Object.assign(update, { campaignStatus: 'sent', campaignMessageId: id, campaignError: '' });
          job.sent += 1;
        } catch (err) {
          Object.assign(update, { campaignStatus: 'failed', campaignError: err.message });
          job.failed += 1;
          if (job.errors.length < 5) job.errors.push(`${c.companyName}: ${err.message}`);
        }
      }
      await BuilderContact.updateOne({ _id: c._id }, { $set: update }).catch(() => {});
      await new Promise((r) => setTimeout(r, 400)); // gentle pace for Meta
    }
  })().catch((err) => job.errors.push(err.message)).finally(() => {
    job.running = false;
    job.finishedAt = new Date();
    console.log('[builder campaign]', JSON.stringify({ ...job, errors: job.errors.length }));
  });
  return { ok: true, total: contacts.length };
};

// ---------- One builder (the "Send invite" button on a contact) ----------
const sendInviteToContact = async (contactId) => {
  const c = await BuilderContact.findById(contactId);
  if (!c) return { ok: false, error: 'Builder contact not found.' };
  if (c.campaignOptOut) return { ok: false, error: `${c.companyName} opted out of WhatsApp messages (replied STOP). They cannot be messaged again.` };
  if (c.isGenuineContact === false) return { ok: false, error: 'Mark this contact as Genuine / consented first.' };
  if (!c.dailyDigestEnabled) return { ok: false, error: 'Tick "Daily digest opt-in" for this contact first: WhatsApp only allows messages to people who agreed to receive them.' };
  const to = toWhatsAppNumber(c.mobile);
  if (!to) return { ok: false, error: 'This contact has no valid mobile number.' };
  if (c.campaignSentAt && Date.now() - c.campaignSentAt < DAY_MS && c.campaignStatus === 'sent') {
    return { ok: false, error: `${c.companyName} already got the invite in the last 24 hours.` };
  }
  const st = await getTemplateStatusByName(BUILDER_TEMPLATE.name);
  if (st.status !== 'APPROVED') return { ok: false, error: `The ${st.name} template is ${String(st.status).toLowerCase()} in Meta. It must be Approved first.` };
  const update = { campaignSentAt: new Date(), campaignDelivery: '' };
  let result;
  try {
    const id = await sendOne(to, c);
    Object.assign(update, { campaignStatus: 'sent', campaignMessageId: id, campaignError: '' });
    result = { ok: true, message: `Sent the HomeFeet invite to ${c.companyName} (+${to}).` };
  } catch (err) {
    Object.assign(update, { campaignStatus: 'failed', campaignError: err.message });
    result = { ok: false, error: `Meta refused the message to ${c.companyName}: ${err.message}` };
  }
  await BuilderContact.updateOne({ _id: c._id }, { $set: update });
  return result;
};

// ---------- Automatic invite to new builder contacts ----------
// Once a day from AUTO_HOUR_IST (11 AM, until 8 PM): every consented,
// opted-in contact that was never invited gets the invite, within the
// daily limit. Switched on/off in the Admin Panel.
const AUTO_KEY = 'builderAutoInvite';
const AUTO_HOUR_IST = Number(process.env.BUILDER_AUTO_INVITE_HOUR_IST || 11);
const getAutoInvite = async () => {
  const doc = await AppSetting.findOne({ key: AUTO_KEY }).lean().catch(() => null);
  return { enabled: false, lastRunDate: '', lastResult: '', hour: AUTO_HOUR_IST, ...(doc?.value || {}) };
};
const setAutoInvite = async (enabled) => {
  const current = await getAutoInvite();
  const value = { ...current, enabled: Boolean(enabled) };
  delete value.hour;
  await AppSetting.findOneAndUpdate({ key: AUTO_KEY }, { value }, { upsert: true });
  return getAutoInvite();
};
// Called by the 10-minute cycle. Sends at most once a day.
const runAutoInvite = async (now = new Date()) => {
  const auto = await getAutoInvite();
  if (!auto.enabled) return null;
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const today = istNow.toISOString().slice(0, 10);
  const hour = istNow.getUTCHours();
  if (auto.lastRunDate === today || hour < AUTO_HOUR_IST || hour >= 20) return null;
  // Claim today's run first so overlapping cycles never send twice.
  const claimed = await AppSetting.updateOne(
    { key: AUTO_KEY, 'value.lastRunDate': { $ne: today } },
    { $set: { 'value.lastRunDate': today } }
  );
  if (!claimed.modifiedCount) return null;
  const result = await startBuilderCampaign({ city: 'all', onlyNew: true, source: 'auto' });
  const text = result.ok ? `${today}: sending to ${result.total} new builder${result.total === 1 ? '' : 's'}` : `${today}: ${result.error}`;
  await AppSetting.updateOne({ key: AUTO_KEY }, { $set: { 'value.lastResult': text } });
  return result;
};

// ---------- Replies from builders (called by the WhatsApp webhook) ----------

const STOP_RE = /^\s*(stop( updates)?|unsubscribe|opt[\s-]?out|no more messages)\s*[.!]*\s*$/i;
const INTERESTED_RE = /interested/i;
const adminAlertNumber = () => toWhatsAppNumber(
  process.env.ADMIN_ALERT_WHATSAPP || String(process.env.ADMIN_PHONES || '9014011885').split(',')[0]
);

const alertAdmin = async (contact, text, title = 'HomeFeet builder campaign') => {
  const to = adminAlertNumber();
  if (!to) return;
  await sendTemplate(to, templateName('replyAlert'), [
    String(title).slice(0, 120),
    String(contact.companyName || 'Builder').slice(0, 120),
    String(contact.mobile || ''),
    String(text || '').replace(/[\r\n\t]+/g, ' ').slice(0, 500) || '(no text)',
    `${SITE()}/admin`
  ]).catch((err) => console.error('[builder campaign] admin alert failed:', err.message));
};

// Returns true when the message was a builder's response to the campaign
// (so it is not treated as a property submission).
const handleBuilderCampaignReply = async ({ from, text, kind = 'reply', contextId = '', hasMedia = false }) => {
  const last10 = String(from || '').replace(/\D/g, '').slice(-10);
  if (last10.length < 10) return false;
  const contact = await BuilderContact.findOne({ mobile: { $regex: phoneRegex(last10) } }).sort({ campaignSentAt: -1 });
  if (!contact) return false;
  const now = new Date();
  const t = String(text || '').trim();

  if (STOP_RE.test(t)) {
    await BuilderContact.updateMany({ mobile: { $regex: phoneRegex(last10) } }, { $set: {
      campaignOptOut: true, campaignOptOutAt: now, dailyDigestEnabled: false, campaignLastReply: t, campaignLastReplyAt: now
    } });
    return true;
  }
  const recentCampaign = contact.campaignSentAt && now - contact.campaignSentAt < 14 * DAY_MS;
  // A builder the AI agent called recently (it offers to send the link on WhatsApp)
  // writing to us is answering that call, not sending in a property.
  const recentAiCall = contact.aiIntro?.calledAt && now - contact.aiIntro.calledAt < 14 * DAY_MS;
  const repliedToCampaign = contextId && contextId === contact.campaignMessageId;
  if (!recentCampaign && !recentAiCall && !repliedToCampaign) return false;
  // A long text or photos is probably a property being sent in: not ours.
  if (!repliedToCampaign && kind !== 'button' && (hasMedia || t.length >= 120)) return false;

  const interested = INTERESTED_RE.test(t);
  contact.campaignLastReply = t.slice(0, 1000);
  contact.campaignLastReplyAt = now;
  if (interested) {
    contact.campaignInterested = true;
    contact.campaignInterestedAt = now;
  }
  await contact.save();
  const head = recentAiCall && !recentCampaign && !repliedToCampaign ? 'Reply after AI call: ' : '';
  await alertAdmin(contact, head + (interested ? `Interested in HomeFeet ("${t}")` : t));
  return true;
};

// Meta delivery report for a campaign message (from the webhook).
const recordCampaignDelivery = (messageId, status) =>
  BuilderContact.updateOne({ campaignMessageId: messageId }, { $set: { campaignDelivery: status } }).catch(() => {});

module.exports = {
  alertAdmin,
  BUILDER_TEMPLATE,
  sendInviteToContact,
  getAutoInvite,
  setAutoInvite,
  runAutoInvite,
  getCampaignOverview,
  createBuilderTemplate,
  sendBuilderTest,
  startBuilderCampaign,
  handleBuilderCampaignReply,
  recordCampaignDelivery
};
