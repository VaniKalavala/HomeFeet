// Auto WhatsApp for new marketing leads.
//
// Every 10 minutes: for each project with auto-WhatsApp switched on,
// re-import its leads sheet, then send each NEW lead (one that arrived after
// auto-WhatsApp was switched on, has a phone, and hasn't been messaged yet)
// a WhatsApp template with the project's description, price, type, size,
// possession and amenities, its brochure, Google Maps and project page links,
// and the builder/owner's contact number.
//
// WhatsApp only allows business-initiated messages through an approved
// template. The three templates are generic (one set for every project) and
// are created in Meta by HomeFeet itself (see leadTemplates.js); a message is
// only sent once Meta has approved its template, so leads simply wait until
// then.
const { placeName } = require('./placeName');
const { visitDayOf } = require('./visitConfirm');
const Property = require('../models/Property');
const User = require('../models/User');
const MarketingLead = require('../models/MarketingLead');
const LeadMessage = require('../models/LeadMessage');

// Record a WhatsApp message in the project's conversation log. Never throws.
const logMessage = (entry) => LeadMessage.create({ at: new Date(), ...entry }).catch((err) => {
  console.error('[lead message log]', err.message);
});
const { syncPropertyMarketingLeads } = require('./marketingLeads');
const { PHONE_NUMBER_ID, API_VERSION } = require('./whatsappCampaign');
const {
  LEAD_TEMPLATE_BODY,
  REMINDER_TEMPLATE_BODY,
  REPLY_ALERT_TEMPLATE_BODY,
  templateName,
  getLeadTemplateStatuses,
  isTemplateApproved,
  ensureLeadTemplates,
  resolvePhoneNumberId
} = require('./leadTemplates');

// How often the server checks for new leads (MARKETING_AUTO_WHATSAPP_EVERY_MIN, default 10).
const INTERVAL_MS = Math.max(5, Number(process.env.MARKETING_AUTO_WHATSAPP_EVERY_MIN) || 10) * 60 * 1000;
// Never message leads older than this, even if they turn up in the sheet late.
const MAX_LEAD_AGE_MS = 3 * 24 * 60 * 60 * 1000;

// Only the access token must be set; the phone number id and WhatsApp
// account have defaults (whatsappCampaign.js) and template names are fixed.
const getMissingConfig = () => (process.env.WHATSAPP_ACCESS_TOKEN ? [] : ['WHATSAPP_ACCESS_TOKEN']);
const NOT_APPROVED = (key) => `Waiting for Meta to approve the ${templateName(key)} template`;

// WhatsApp rejects template parameters with newlines, tabs or 4+ spaces.
const param = (value, fallback = '-', max = 300) => {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim();
  const out = text || fallback;
  return out.length > max ? `${out.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : out;
};

const toNumber = (value) => Number(String(value ?? '').replace(/[^\d.]/g, '')) || 0;
const formatRs = (num) => (num ? `Rs. ${Math.round(num).toLocaleString('en-IN')}` : '');

const priceText = (property) => {
  const prices = (property.floorPlanUnits || []).map((u) => toNumber(u.price)).filter((n) => n > 0);
  if (prices.length) {
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return min === max ? formatRs(min) : `${formatRs(min)} - ${formatRs(max)}`;
  }
  if (property.priceRange) return property.priceRange;
  const budget = formatRs(toNumber(property.totalBudget));
  if (budget) return `${budget}${property.totalBudgetOnwards ? ' onwards' : ''}`;
  const perSft = formatRs(toNumber(property.squareFeetPrice));
  return perSft ? `${perSft} per sq.ft.` : 'Price on request';
};

const cleanType = (value) => String(value || '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const typeText = (property) => {
  const bhks = [...new Set((property.floorPlanUnits || []).map((u) => String(u.bedrooms || '').trim()).filter(Boolean))]
    .map((b) => (/bhk/i.test(b) ? b.replace(/\s*bhk/i, ' BHK') : `${b} BHK`));
  const bedrooms = bhks.length ? bhks.join(', ')
    : property.bedrooms ? (/bhk/i.test(property.bedrooms) ? property.bedrooms : `${property.bedrooms} BHK`) : '';
  return [bedrooms, cleanType(property.developmentType)].filter(Boolean).join(' ');
};

const sizeText = (property) => {
  if (property.flatSizeMin && property.flatSizeMax) return `${property.flatSizeMin} - ${property.flatSizeMax} sq.ft.`;
  if (property.flatSize) return `${property.flatSize} sq.ft.`;
  if (property.totalArea) return `${property.totalArea} ${property.areaUnit || 'Sq Yd'}`;
  return '';
};

// Uploaded files (the brochure is propertyFormUrl) are "/uploads/..." paths
// on the API server.
const absoluteFileUrl = (url) => {
  const value = String(url || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  const api = (process.env.API_PUBLIC_ORIGIN || 'https://homefeet.onrender.com').replace(/\/$/, '');
  return `${api}${value.startsWith('/') ? '' : '/'}${value}`;
};

// Google Maps link: the saved map link, else the map pin, else the address.
const mapsLink = (property) => {
  const map = String(property.map || '').trim();
  if (/^https?:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.google\.|maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(map)) return map;
  let query = '';
  try {
    const c = JSON.parse(property.coordinates || '');
    if (c && c.lat && c.lng) query = `${c.lat},${c.lng}`;
  } catch { /* not JSON */ }
  if (!query) {
    const m = map.match(/(-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/);
    if (m) query = `${m[1]},${m[2]}`;
  }
  if (!query) query = [property.projectName, property.address || property.landmark, property.locality, property.city].filter(Boolean).join(', ');
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : '';
};

const descriptionText = (property) => property.description || property.projectHighlights
  || `${cleanType(property.developmentType) || 'Project'} by ${property.companyName || 'a trusted builder'}`;

const contactFor = (property, owner) => {
  const name = owner?.builderCompanyName || owner?.agentCompanyName || property.companyName
    || [owner?.firstName, owner?.lastName].filter(Boolean).join(' ') || 'our sales team';
  const phone = property.contactPhone || property.phone || owner?.phone || '';
  return { name, phone };
};

const toWhatsAppNumber = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return digits.length >= 11 ? digits : '';
};

const buildTemplateParams = (property, owner, lead) => {
  const site = (process.env.PUBLIC_SITE_URL || 'https://www.homefeet.in').replace(/\/$/, '');
  const contact = contactFor(property, owner);
  const possession = property.possessionDate || property.possessionStatus;
  const amenities = (property.selectedAmenities || []).slice(0, 3).join(', ');
  return [
    param(lead.name?.split(/\s+/)[0], 'there'),
    param(property.projectName, 'our project'),
    param(placeName(property.locality, property.city), 'Hyderabad'),
    param(descriptionText(property), '-', 250),
    param(priceText(property)),
    param(typeText(property)),
    param(sizeText(property)),
    param(possession),
    param(amenities),
    param(absoluteFileUrl(property.propertyFormUrl), 'on the project page'),
    param(mapsLink(property), 'on the project page'),
    param(`${site}/share/property/${property._id}`),
    param(contact.name),
    param(contact.phone, 'the number on the project page')
  ];
};

// The template's header is an image: the project's display image (WhatsApp
// takes JPG/PNG only, from a public https link), else the HomeFeet logo.
const FALLBACK_IMAGE = 'https://www.homefeet.in/HomeFeet_logo.png';
const headerImageUrl = async (property) => {
  const candidates = [
    property.imageUrl,
    ...(property.images || []),
    property.plotDiagramUrl,
    ...(property.floorPlanUnits || []).flatMap((u) => [u.imageUrl, ...(u.imageUrls || [])])
  ];
  for (const raw of candidates) {
    const path = typeof raw === 'string' ? raw : raw?.url;
    // Uploaded photos: the small JPEG preview (1200x630, under 300 KB) - WhatsApp
    // rejects headers over 5 MB or in WebP etc., which then fell back to the logo.
    const url = /^\/api\/files\/[a-f0-9]{24}$/i.test(String(path || '')) ? `${absoluteFileUrl(path)}/preview` : absoluteFileUrl(path);
    if (!url || !/^https:\/\//i.test(url) || /\.(webp|gif|svg|heic|avif|pdf)(\?|#|$)/i.test(url)) continue;
    // Uploaded files (/api/files/<id>) have no extension: ask the server.
    if (await isJpegOrPng(url)) return url;
  }
  return FALLBACK_IMAGE;
};

const isJpegOrPng = async (url) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: controller.signal });
    const type = String(res.headers.get('content-type') || '');
    const size = Number(res.headers.get('content-length') || 0);
    return res.ok && /image\/(jpe?g|png)/i.test(type) && (!size || size <= 5 * 1024 * 1024);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

// Send an approved template. Returns the WhatsApp message id.
const sendTemplate = async (to, templateName, params, imageUrl = '') => {
  const components = [];
  if (imageUrl) components.push({ type: 'header', parameters: [{ type: 'image', image: { link: imageUrl } }] });
  components.push({ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) });
  const res = await fetch(`https://graph.facebook.com/${API_VERSION}/${await resolvePhoneNumberId()}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en' },
        components
      }
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(String(data.error?.error_data?.details || data.error?.message || `WhatsApp API error ${res.status}`).slice(0, 300));
  }
  return data.messages?.[0]?.id || '';
};

const sendLeadWelcome = (to, params, imageUrl = FALLBACK_IMAGE) =>
  sendTemplate(to, templateName('welcome'), params, imageUrl);

// Send to the new leads of one project. Returns { sent, failed, skipped }.
const sendForProperty = async (property) => {
  const since = property.marketingAutoWhatsAppSince;
  if (!since) return { sent: 0, failed: 0, skipped: 0 };
  const owner = property.userId ? await User.findById(property.userId).catch(() => null) : null;
  const minLeadAt = new Date(Math.max(new Date(since).getTime(), Date.now() - MAX_LEAD_AGE_MS));

  const pending = await MarketingLead.find({
    propertyId: String(property._id),
    whatsappStatus: { $in: [null, ''] },
    leadAt: { $gte: minLeadAt }
  }).limit(100);

  const counts = { sent: 0, failed: 0, skipped: 0 };
  for (const lead of pending) {
    const to = toWhatsAppNumber(lead.phone);
    if (!to) {
      lead.whatsappStatus = 'skipped';
      lead.whatsappError = 'No valid phone number';
      counts.skipped += 1;
    } else {
      // Claim the lead first so an overlapping run can never send twice.
      const claimed = await MarketingLead.updateOne(
        { _id: lead._id, whatsappStatus: { $in: [null, ''] } },
        { $set: { whatsappStatus: 'sending' } }
      );
      if (!claimed.modifiedCount) continue;
      try {
        lead.whatsappMessageId = await sendLeadWelcome(to, buildTemplateParams(property, owner, lead), await headerImageUrl(property));
        lead.whatsappStatus = 'sent';
        lead.whatsappError = '';
        counts.sent += 1;
      } catch (err) {
        lead.whatsappStatus = 'failed';
        lead.whatsappError = err.message;
        counts.failed += 1;
      }
      logMessage({
        propertyId: String(property._id), leadId: String(lead._id), party: 'customer', direction: 'out', kind: 'welcome',
        phone: lead.phone, name: lead.name, text: `Welcome message: ${property.projectName} details, brochure & location`,
        messageId: lead.whatsappMessageId || '', status: lead.whatsappStatus, error: lead.whatsappError
      });
    }
    lead.whatsappSentAt = new Date();
    await lead.save();
    await new Promise((r) => setTimeout(r, 200)); // stay well under Meta rate limits
  }
  return counts;
};

// ---------- Retry welcomes Meta held back ("healthy ecosystem") ----------
//
// Meta error 131049: Meta limits how many marketing messages one person gets
// from businesses and drops the rest. It is not a fault with the number or
// the template; Meta advises waiting before trying again. Such welcomes are
// sent once more, RETRY_AFTER_MS after the failure, in daytime (IST).
const RETRY_AFTER_MS = 2 * 24 * 60 * 60 * 1000;
const MAX_RETRIES = 1;
const RETRY_MAX_LEAD_AGE_MS = 10 * 24 * 60 * 60 * 1000;
const ECOSYSTEM_RE = /healthy ecosystem/i;
const isEcosystemFailure = (lead) => lead.whatsappDelivery === 'failed'
  && (lead.whatsappDeliveryCode === '131049' || ECOSYSTEM_RE.test(lead.whatsappDeliveryError || ''));

const retryHeldBackWelcomes = async (now = new Date()) => {
  const counts = { sent: 0, failed: 0 };
  const hour = istHour(now);
  if (hour < 9 || hour >= 20) return counts;
  const due = await MarketingLead.find({
    whatsappStatus: 'sent',
    whatsappDelivery: 'failed',
    $or: [{ whatsappDeliveryCode: '131049' }, { whatsappDeliveryError: ECOSYSTEM_RE }],
    whatsappRetryCount: { $not: { $gte: MAX_RETRIES } },
    whatsappDeliveryAt: { $lte: new Date(now.getTime() - RETRY_AFTER_MS) },
    leadAt: { $gte: new Date(now.getTime() - RETRY_MAX_LEAD_AGE_MS) }
  }).limit(50);
  const owners = new Map();
  const properties = new Map();
  for (const lead of due) {
    // Claim first so an overlapping run can never send twice.
    const claimed = await MarketingLead.updateOne(
      { _id: lead._id, whatsappMessageId: lead.whatsappMessageId, whatsappDelivery: 'failed' },
      { $inc: { whatsappRetryCount: 1 }, $set: { whatsappRetryAt: now } }
    );
    if (!claimed.modifiedCount) continue;
    if (!properties.has(lead.propertyId)) properties.set(lead.propertyId, await Property.findById(lead.propertyId).catch(() => null));
    const property = properties.get(lead.propertyId);
    const to = toWhatsAppNumber(lead.phone);
    if (!property || !to) continue;
    if (!owners.has(lead.propertyId)) owners.set(lead.propertyId, property.userId ? await User.findById(property.userId).catch(() => null) : null);
    const update = { whatsappSentAt: new Date() };
    let messageId = '';
    let error = '';
    try {
      messageId = await sendLeadWelcome(to, buildTemplateParams(property, owners.get(lead.propertyId), lead), await headerImageUrl(property));
      Object.assign(update, { whatsappMessageId: messageId, whatsappDelivery: '', whatsappDeliveryError: '', whatsappDeliveryCode: '', whatsappDeliveryAt: null });
      counts.sent += 1;
    } catch (err) {
      error = err.message;
      Object.assign(update, { whatsappDeliveryError: `Retry failed: ${err.message}` });
      counts.failed += 1;
    }
    await MarketingLead.updateOne({ _id: lead._id }, { $set: update });
    logMessage({
      propertyId: lead.propertyId, leadId: String(lead._id), party: 'customer', direction: 'out', kind: 'welcome',
      phone: lead.phone, name: lead.name, text: `Welcome message (sent again 2 days after Meta held it back): ${property.projectName} details, brochure & location`,
      messageId, status: messageId ? 'sent' : 'failed', error
    });
    await new Promise((r) => setTimeout(r, 200));
  }
  return counts;
};

// ---------- Follow-up reminders (to the customer) ----------
//
// Two reminders per follow-up date (IST):
//  - "evening": the evening before, from 6 PM (until 9 PM, so nobody gets a
//    late-night message when a follow-up is set late in the evening)
//  - "morning": on the day, from 8 AM - before the 9 AM working start. If
//    the follow-up is set later that day, it still goes the same day (until
//    8 PM).
const EVENING_HOUR_IST = Number(process.env.MARKETING_REMINDER_EVENING_HOUR_IST || 18);
const EVENING_END_HOUR_IST = 21;
const MORNING_HOUR_IST = Number(process.env.MARKETING_REMINDER_MORNING_HOUR_IST || 8);
const MORNING_END_HOUR_IST = 20;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const istDateKey = (date) => new Date(new Date(date).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const istHour = (date = new Date()) => new Date(date.getTime() + IST_OFFSET_MS).getUTCHours();
const formatDay = (date) => new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' });

// when: 'today' (morning reminder) or 'tomorrow' (evening-before reminder)
const reminderLine = (lead, when = 'today') => {
  const day = formatDay(visitDayOf(lead) || lead.nextFollowUpAt);
  if (lead.crmStage === 'site_visit') {
    return when === 'tomorrow'
      ? `Your site visit is planned for tomorrow (${day}). We look forward to welcoming you at the site!`
      : `Your site visit is planned for today (${day}). We look forward to welcoming you at the site!`;
  }
  if (lead.crmStage === 'negotiation') return `We will get in touch with you ${when} (${day}) to take your booking discussion forward.`;
  return `We will get in touch with you ${when} (${day}) about your enquiry. Let us know a good time to talk.`;
};

const buildReminderParams = (property, owner, lead, when = 'today') => {
  const site = (process.env.PUBLIC_SITE_URL || 'https://www.homefeet.in').replace(/\/$/, '');
  const contact = contactFor(property, owner);
  return [
    param(lead.name?.split(/\s+/)[0], 'there'),
    param(property.projectName, 'our project'),
    param(reminderLine(lead, when)),
    param(mapsLink(property) || placeName(property.locality, property.city)),
    param(`${site}/share/property/${property._id}`),
    param(contact.name),
    param(contact.phone, 'the number on the project page')
  ];
};

// Send the reminders that are due now for one project.
// Returns { sent, failed, skipped }.
const sendRemindersForProperty = async (property, now = new Date()) => {
  const counts = { sent: 0, failed: 0, skipped: 0 };
  const hour = istHour(now);
  const today = istDateKey(now);
  const tomorrow = istDateKey(new Date(now.getTime() + DAY_MS));
  const slots = [];
  // Field names: which follow-up date each reminder was last sent for.
  if (hour >= MORNING_HOUR_IST && hour < MORNING_END_HOUR_IST) slots.push({ when: 'today', day: today, field: 'followUpReminderSentFor' });
  if (hour >= EVENING_HOUR_IST && hour < EVENING_END_HOUR_IST) slots.push({ when: 'tomorrow', day: tomorrow, field: 'followUpEveReminderSentFor' });
  if (!slots.length) return counts;
  let owner;

  for (const slot of slots) {
    const dayStart = new Date(`${slot.day}T00:00:00+05:30`);
    const inDay = { $gte: dayStart, $lt: new Date(dayStart.getTime() + DAY_MS) };
    // Site Visit leads are reminded about the visit day (visitAt), others about the follow-up.
    const due = await MarketingLead.find({
      propertyId: String(property._id),
      [slot.field]: { $ne: slot.day },
      $or: [
        { crmStage: { $nin: ['won', 'lost', 'site_visit'] }, nextFollowUpAt: inDay },
        { crmStage: 'site_visit', visitAt: inDay },
        { crmStage: 'site_visit', visitAt: null, nextFollowUpAt: inDay }
      ]
    }).limit(200);
    if (!due.length) continue;
    if (owner === undefined) owner = property.userId ? await User.findById(property.userId).catch(() => null) : null;

    for (const lead of due) {
      // Claim it first so an overlapping run can never send twice.
      const claimed = await MarketingLead.updateOne(
        { _id: lead._id, [slot.field]: { $ne: slot.day } },
        { $set: { [slot.field]: slot.day } }
      );
      if (!claimed.modifiedCount) continue;
      const to = toWhatsAppNumber(lead.phone);
      if (!to) {
        lead.followUpReminderStatus = 'skipped';
        lead.followUpReminderError = 'No valid phone number';
        counts.skipped += 1;
      } else {
        let reminderId = '';
        try {
          reminderId = await sendTemplate(to, templateName('reminder'), buildReminderParams(property, owner, lead, slot.when));
          lead.followUpReminderStatus = 'sent';
          lead.followUpReminderError = '';
          counts.sent += 1;
        } catch (err) {
          lead.followUpReminderStatus = 'failed';
          lead.followUpReminderError = err.message;
          counts.failed += 1;
        }
        logMessage({
          propertyId: String(property._id), leadId: String(lead._id), party: 'customer', direction: 'out', kind: 'reminder',
          phone: lead.phone, name: lead.name,
          text: `Follow-up reminder (${slot.when === 'tomorrow' ? 'evening before' : 'morning of the day'}): ${reminderLine(lead, slot.when)}`,
          messageId: reminderId, status: lead.followUpReminderStatus, error: lead.followUpReminderError
        });
      }
      lead[slot.field] = slot.day;
      lead.followUpReminderAt = new Date();
      await lead.save();
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  return counts;
};

// ---------- Customer replies (alert the builder/owner on WhatsApp) ----------

// Builder/owner alerts (new lead, customer reply) go to the project's alert
// number set in the Admin Panel; without one, to the project contact or the
// owner's mobile - but never to a HomeFeet admin number (projects HomeFeet
// posts for builders carry the admin's phone), so those alerts are skipped
// until the builder's number is entered.
const adminNumbers = () => String(process.env.ADMIN_PHONES || '9014011885,7416995503')
  .split(',').map((x) => x.replace(/\D/g, '').slice(-10)).filter(Boolean);
const replyAlertNumber = (property, owner) => {
  if (property.marketingWhatsAppNumber) return toWhatsAppNumber(property.marketingWhatsAppNumber);
  const admins = adminNumbers();
  const pick = [property.contactPhone, property.phone, owner?.phone].find((v) => {
    const d = String(v || '').replace(/\D/g, '').slice(-10);
    return d.length === 10 && !admins.includes(d);
  });
  return toWhatsAppNumber(pick || '');
};
const NO_BUILDER_NUMBER = 'No builder number for this project (only the HomeFeet number) - enter it in Admin Panel > New lead & reply alerts to';

// Called by the WhatsApp webhook for every incoming message. If it comes
// from a marketing lead's number, the reply is saved on that lead and the
// builder/owner is alerted. Returns true when it was a lead reply (so the
// webhook does not treat it as a property submission).
const handleLeadReply = async ({ from, name, text, messageId, kind = 'reply', contextId = '' }) => {
  const last10 = String(from || '').replace(/\D/g, '').slice(-10);
  if (last10.length < 10) return false;
  const lead = await MarketingLead.findOne({ phone: { $in: [`+91${last10}`, last10, `91${last10}`] } }).sort({ leadAt: -1 });
  if (!lead) return false;
  if (messageId && (lead.whatsappReplies || []).some((r) => r.messageId === messageId)) return true;

  const reply = { text: String(text || '(media message)').slice(0, 1000), at: new Date(), messageId: messageId || '' };
  lead.whatsappReplies = [...(lead.whatsappReplies || []), reply].slice(-20);
  lead.lastReplyAt = reply.at;
  logMessage({
    propertyId: lead.propertyId, leadId: String(lead._id), party: 'customer', direction: 'in', kind,
    phone: lead.phone, name: lead.name || name, text: reply.text, messageId: reply.messageId, contextId
  });

  const property = await Property.findById(lead.propertyId).catch(() => null);
  const owner = property?.userId ? await User.findById(property.userId).catch(() => null) : null;
  const to = property ? replyAlertNumber(property, owner) : '';
  const template = templateName('replyAlert');
  const missing = getMissingConfig();
  if (!to) {
    lead.replyAlertStatus = 'skipped';
    lead.replyAlertError = NO_BUILDER_NUMBER;
  } else if (missing.length) {
    lead.replyAlertStatus = 'skipped';
    lead.replyAlertError = `Not set on the server: ${missing.join(', ')}`;
  } else if (!(await isTemplateApproved('replyAlert'))) {
    lead.replyAlertStatus = 'skipped';
    lead.replyAlertError = NOT_APPROVED('replyAlert');
  } else {
    const site = (process.env.PUBLIC_SITE_URL || 'https://www.homefeet.in').replace(/\/$/, '');
    let alertId = '';
    try {
      alertId = await sendTemplate(to, template, [
        param(property.projectName, 'your project'),
        param(lead.name || name, 'Customer'),
        param(lead.phone),
        param(reply.text, '(media message)', 500),
        param(`${site}/dashboard`)
      ]);
      lead.replyAlertStatus = 'sent';
      lead.replyAlertError = '';
    } catch (err) {
      lead.replyAlertStatus = 'failed';
      lead.replyAlertError = err.message;
    }
    logMessage({
      propertyId: lead.propertyId, leadId: String(lead._id), party: 'builder', direction: 'out', kind: 'reply_alert',
      phone: `+${to}`, name: 'Builder/owner', text: `Alert: ${lead.name || 'a customer'} replied "${reply.text}"`,
      messageId: alertId, status: lead.replyAlertStatus, error: lead.replyAlertError
    });
  }
  await lead.save();
  return true;
};

// ---------- New lead (alert the builder/owner on WhatsApp) ----------
//
// Every new lead from ads or the project's sheet: the builder/owner gets its
// name, number and source on the same number as reply alerts. Leads added by
// hand (Direct Leads) are not alerted - the builder's team entered them.
// Only leads that reached HomeFeet in the last NEW_LEAD_WINDOW_MS (and are
// from the last day), so a first sheet import never alerts old leads, and
// leads waiting for Meta's approval are not sent in a burst later.
const NEW_LEAD_WINDOW_MS = 3 * 60 * 60 * 1000;
const SOURCE_LABEL = { meta_ads: 'Facebook / Instagram ad', google_ads: 'Google ad', sheet: 'Leads sheet' };

const alertBuilderNewLead = async (leadId) => {
  if (getMissingConfig().length || !(await isTemplateApproved('newLeadAlert').catch(() => false))) return '';
  const now = Date.now();
  // Claim first so the ad webhook and the 10-minute run never both send.
  const lead = await MarketingLead.findOneAndUpdate(
    {
      _id: leadId,
      newLeadAlertStatus: { $in: [null, ''] },
      source: { $ne: 'manual' },
      createdAt: { $gte: new Date(now - NEW_LEAD_WINDOW_MS) },
      leadAt: { $gte: new Date(now - 24 * 60 * 60 * 1000) }
    },
    { $set: { newLeadAlertStatus: 'sending' } },
    { new: true }
  );
  if (!lead) return '';
  const property = await Property.findById(lead.propertyId).catch(() => null);
  const owner = property?.userId ? await User.findById(property.userId).catch(() => null) : null;
  const to = property ? replyAlertNumber(property, owner) : '';
  let messageId = '';
  if (!to) {
    lead.newLeadAlertStatus = 'skipped';
    lead.newLeadAlertError = NO_BUILDER_NUMBER;
  } else {
    const site = (process.env.PUBLIC_SITE_URL || 'https://www.homefeet.in').replace(/\/$/, '');
    const from = [SOURCE_LABEL[lead.source] || 'Marketing lead', lead.isRepeated ? `enquired ${lead.repeatCount || 2} times` : ''].filter(Boolean).join(' · ');
    try {
      messageId = await sendTemplate(to, templateName('newLeadAlert'), [
        param(property.projectName, 'your project'),
        param(lead.name, 'Customer'),
        param(lead.phone, 'not given'),
        param(from),
        param(`${site}/dashboard`)
      ]);
      lead.newLeadAlertStatus = 'sent';
      lead.newLeadAlertError = '';
    } catch (err) {
      lead.newLeadAlertStatus = 'failed';
      lead.newLeadAlertError = err.message;
    }
    logMessage({
      propertyId: lead.propertyId, leadId: String(lead._id), party: 'builder', direction: 'out', kind: 'new_lead_alert',
      phone: `+${to}`, name: 'Builder/owner', text: `Alert: new lead ${lead.name || ''} ${lead.phone || ''}`.replace(/\s+/g, ' ').trim(),
      messageId, status: lead.newLeadAlertStatus, error: lead.newLeadAlertError
    });
  }
  lead.newLeadAlertAt = new Date();
  await lead.save();
  return lead.newLeadAlertStatus;
};

// Every run: alert any new lead not alerted yet (sheet leads, or an ad lead
// whose alert could not go at once).
const alertNewLeads = async () => {
  const counts = { sent: 0, failed: 0 };
  if (getMissingConfig().length || !(await isTemplateApproved('newLeadAlert').catch(() => false))) return counts;
  const now = Date.now();
  const due = await MarketingLead.find({
    newLeadAlertStatus: { $in: [null, ''] },
    source: { $ne: 'manual' },
    createdAt: { $gte: new Date(now - NEW_LEAD_WINDOW_MS) },
    leadAt: { $gte: new Date(now - 24 * 60 * 60 * 1000) }
  }).select('_id').sort({ createdAt: 1 }).limit(100).lean();
  for (const { _id } of due) {
    const status = await alertBuilderNewLead(_id).catch(() => 'failed');
    if (status === 'sent') counts.sent += 1;
    else if (status === 'failed') counts.failed += 1;
    await new Promise((r) => setTimeout(r, 200));
  }
  return counts;
};

// Called by the webhook for an incoming message that is not from a lead.
// Returns true when it is an interaction to log (not a property submission):
//  - from a project's builder/owner number (unless it carries photos or a
//    long text - builders also send new properties to this number), or
//  - any button tap or reply to one of our messages.
const PROPERTY_LIKE_TEXT = 120;
const handleOtherInteraction = async ({ from, name, text, messageId, kind = 'reply', contextId = '', hasMedia = false }) => {
  const last10 = String(from || '').replace(/\D/g, '').slice(-10);
  if (last10.length < 10) return false;
  const isButton = kind === 'button';
  const replyToUs = Boolean(contextId);
  if (messageId && await LeadMessage.exists({ messageId, direction: 'in' })) return true;

  const sameNumber = (v) => String(v || '').replace(/\D/g, '').slice(-10) === last10;
  const projects = await Property.find({ marketingSheetUrl: { $ne: '' } })
    .select('projectName marketingWhatsAppNumber contactPhone phone updatedAt').sort({ updatedAt: -1 }).lean();
  const builderOf = projects.find((p) => [p.marketingWhatsAppNumber, p.contactPhone, p.phone].some(sameNumber));
  const looksLikeProperty = hasMedia || String(text || '').length >= PROPERTY_LIKE_TEXT;

  if (builderOf && (isButton || replyToUs || !looksLikeProperty)) {
    // Prefer the project the replied-to message belonged to.
    const ctx = contextId ? await LeadMessage.findOne({ messageId: contextId }).lean() : null;
    logMessage({
      propertyId: ctx?.propertyId || String(builderOf._id), leadId: ctx?.leadId || '', party: 'builder', direction: 'in', kind,
      phone: `+91${last10}`, name: name || 'Builder/owner', text: String(text || '(media message)').slice(0, 1000), messageId, contextId
    });
    return true;
  }
  if (isButton || replyToUs) {
    const ctx = contextId ? await LeadMessage.findOne({ messageId: contextId }).lean() : null;
    logMessage({
      propertyId: ctx?.propertyId || '', leadId: ctx?.leadId || '', party: 'unknown', direction: 'in', kind,
      phone: `+91${last10}`, name, text: String(text || '').slice(0, 1000), messageId, contextId
    });
    return true;
  }
  return false;
};

let running = false;

// One cycle: re-import each WhatsApp-enabled project's sheet, message new
// leads (auto WhatsApp) and send today's follow-up reminders.
const runAutoWhatsAppCycle = async () => {
  if (running) return { skipped: 'already running' };
  running = true;
  const summary = { projects: 0, sent: 0, failed: 0, skipped: 0, reminders: 0, errors: [] };
  try {
    const missing = getMissingConfig();
    // Make sure the three templates exist in Meta (submits missing ones, at
    // most once an hour), then see which are approved.
    if (!missing.length) await ensureLeadTemplates({ auto: true }).catch(() => {});
    const approved = {
      welcome: await isTemplateApproved('welcome').catch(() => false),
      reminder: await isTemplateApproved('reminder').catch(() => false)
    };
    const properties = await Property.find({
      $or: [{ marketingAutoWhatsApp: true }, { marketingFollowUpReminders: true }],
      marketingSheetUrl: { $ne: '' }
    });
    for (const property of properties) {
      summary.projects += 1;
      if (property.marketingAutoWhatsApp) {
        try {
          await syncPropertyMarketingLeads(property);
        } catch (err) {
          summary.errors.push(`${property.projectName}: sheet sync failed - ${err.message}`);
        }
        if (missing.length) {
          summary.errors.push(`WhatsApp not configured (missing ${missing.join(', ')}) - nothing sent`);
        } else if (!approved.welcome) {
          // New leads stay pending and are messaged once Meta approves.
          property.marketingAutoWhatsAppLastRunAt = new Date();
          property.marketingAutoWhatsAppLastResult = NOT_APPROVED('welcome');
        } else {
          const counts = await sendForProperty(property);
          summary.sent += counts.sent;
          summary.failed += counts.failed;
          summary.skipped += counts.skipped;
          property.marketingAutoWhatsAppLastRunAt = new Date();
          property.marketingAutoWhatsAppLastResult = `${counts.sent} sent, ${counts.failed} failed`;
        }
      }
      if (property.marketingFollowUpReminders) {
        if (missing.length) {
          summary.errors.push(`Reminders not configured (missing ${missing.join(', ')})`);
        } else if (!approved.reminder) {
          property.marketingFollowUpRemindersLastResult = NOT_APPROVED('reminder');
        } else {
          const r = await sendRemindersForProperty(property);
          summary.reminders += r.sent;
          if (r.sent || r.failed) {
            property.marketingFollowUpRemindersLastResult = `${formatDay(new Date())}: ${r.sent} reminder${r.sent === 1 ? '' : 's'} sent, ${r.failed} failed`;
          }
        }
      }
      await property.save().catch(() => {});
    }
    // New leads: alert the builder/owner on WhatsApp.
    if (!missing.length) {
      const alerted = await alertNewLeads().catch((err) => {
        summary.errors.push(`new lead alerts: ${err.message}`);
        return { sent: 0, failed: 0 };
      });
      if (alerted.sent || alerted.failed) console.log('[marketing auto-whatsapp] new lead alerts', JSON.stringify(alerted));
    }
    // Welcomes Meta held back 2+ days ago: send them once more.
    if (!missing.length && approved.welcome) {
      const retried = await retryHeldBackWelcomes().catch((err) => {
        summary.errors.push(`welcome retry: ${err.message}`);
        return { sent: 0, failed: 0 };
      });
      summary.retried = retried.sent;
      if (retried.sent || retried.failed) console.log('[marketing auto-whatsapp] retried held-back welcomes', JSON.stringify(retried));
    }
    // Daily automatic HomeFeet invite to new builder contacts (if switched
    // on). Loaded here because builderCampaign itself uses this file.
    if (!missing.length) {
      await require('./builderCampaign').runAutoInvite().catch((err) => summary.errors.push(`builder auto invite: ${err.message}`));
    }
    // Project ad campaigns: refresh results hourly, end finished ones.
    await require('./adCampaigns').syncAllCampaigns().catch((err) => summary.errors.push(`ad campaigns: ${err.message}`));
    // GST tax invoices for new payments.
    await require('./gstInvoices').ensureInvoices(null).catch((err) => summary.errors.push(`gst invoices: ${err.message}`));
  } catch (err) {
    summary.errors.push(err.message);
  } finally {
    running = false;
  }
  if (summary.projects) console.log('[marketing auto-whatsapp]', JSON.stringify(summary));
  return summary;
};

const startAutoWhatsAppScheduler = () => {
  if (process.env.MARKETING_AUTO_WHATSAPP_DISABLED === 'true') return;
  // First run shortly after boot (DB connects asynchronously), then every 10 min.
  setTimeout(() => runAutoWhatsAppCycle().catch(() => {}), 60 * 1000);
  setInterval(() => runAutoWhatsAppCycle().catch(() => {}), INTERVAL_MS);
};

// Admin "Send test message": send this project's real welcome or reminder
// message to a number now, and report exactly what Meta said. Nothing is
// saved on any lead.
const sendTestMessage = async (property, phone, kind = 'welcome') => {
  const to = toWhatsAppNumber(phone);
  if (!to) return { ok: false, error: 'Enter a 10-digit mobile number (or with 91 in front).' };
  const missing = getMissingConfig();
  if (missing.length) return { ok: false, error: `Not set on the server: ${missing.join(', ')}` };
  const key = kind === 'reminder' ? 'reminder' : 'welcome';
  const statuses = await getLeadTemplateStatuses({ fresh: true });
  const st = statuses[key];
  if (st?.status !== 'APPROVED') {
    return { ok: false, error: `The ${st?.name || templateName(key)} template is ${String(st?.status || 'unknown').toLowerCase().replace('_', ' ')} in Meta${st?.reason ? ` (${st.reason})` : ''}. It must be Approved first.` };
  }
  const owner = property.userId ? await User.findById(property.userId).catch(() => null) : null;
  const testLead = {
    name: 'Test',
    phone,
    crmStage: 'site_visit',
    nextFollowUpAt: new Date()
  };
  try {
    const messageId = key === 'welcome'
      ? await sendLeadWelcome(to, buildTemplateParams(property, owner, testLead), await headerImageUrl(property))
      : await sendTemplate(to, templateName('reminder'), buildReminderParams(property, owner, testLead));
    return { ok: true, messageId, to, template: templateName(key) };
  } catch (err) {
    return { ok: false, error: `Meta refused the message: ${err.message}` };
  }
};

// Admin "Send welcome to latest lead": the project's newest lead with a
// phone number gets the real welcome message now (even if auto WhatsApp is
// off or it was already messaged). The result is saved on the lead.
const sendWelcomeToLatestLead = async (property) => {
  const missing = getMissingConfig();
  if (missing.length) return { ok: false, error: `Not set on the server: ${missing.join(', ')}` };
  const st = (await getLeadTemplateStatuses({ fresh: true })).welcome;
  if (st?.status !== 'APPROVED') {
    return { ok: false, error: `The ${st?.name || templateName('welcome')} template is ${String(st?.status || 'unknown').toLowerCase().replace('_', ' ')} in Meta${st?.reason ? ` (${st.reason})` : ''}. It must be Approved first.` };
  }
  const candidates = await MarketingLead.find({ propertyId: String(property._id), phone: { $ne: '' } }).sort({ leadAt: -1 }).limit(5);
  const lead = candidates.find((l) => toWhatsAppNumber(l.phone));
  if (!lead) return { ok: false, error: 'This project has no lead with a valid phone number yet.' };
  const owner = property.userId ? await User.findById(property.userId).catch(() => null) : null;
  try {
    lead.whatsappMessageId = await sendLeadWelcome(toWhatsAppNumber(lead.phone), buildTemplateParams(property, owner, lead), await headerImageUrl(property));
    lead.whatsappStatus = 'sent';
    lead.whatsappError = '';
    lead.whatsappDelivery = '';
    lead.whatsappDeliveryError = '';
    lead.whatsappDeliveryCode = '';
  } catch (err) {
    lead.whatsappStatus = 'failed';
    lead.whatsappError = err.message;
  }
  logMessage({
    propertyId: String(property._id), leadId: String(lead._id), party: 'customer', direction: 'out', kind: 'welcome',
    phone: lead.phone, name: lead.name, text: `Welcome message (sent by admin): ${property.projectName} details, brochure & location`,
    messageId: lead.whatsappMessageId || '', status: lead.whatsappStatus, error: lead.whatsappError
  });
  lead.whatsappSentAt = new Date();
  await lead.save();
  return lead.whatsappStatus === 'sent'
    ? { ok: true, lead }
    : { ok: false, error: `Meta refused the message to ${lead.name || lead.phone}: ${lead.whatsappError}`, lead };
};

// Welcome WhatsApp for one lead right away (leads arriving from ads). Claims
// the lead first so the 10-minute cycle never sends it a second time.
// Returns the lead's whatsappStatus ('' when nothing was tried).
const sendWelcomeForLead = async (leadId) => {
  if (getMissingConfig().length || !(await isTemplateApproved('welcome').catch(() => false))) return '';
  const claimed = await MarketingLead.findOneAndUpdate(
    { _id: leadId, whatsappStatus: { $in: [null, ''] } },
    { $set: { whatsappStatus: 'sending' } },
    { new: true }
  );
  if (!claimed) return '';
  const property = await Property.findById(claimed.propertyId).catch(() => null);
  const to = toWhatsAppNumber(claimed.phone);
  if (!property || !to) {
    claimed.whatsappStatus = 'skipped';
    claimed.whatsappError = to ? 'Project not found' : 'No valid phone number';
    await claimed.save();
    return claimed.whatsappStatus;
  }
  const owner = property.userId ? await User.findById(property.userId).catch(() => null) : null;
  try {
    claimed.whatsappMessageId = await sendLeadWelcome(to, buildTemplateParams(property, owner, claimed), await headerImageUrl(property));
    claimed.whatsappStatus = 'sent';
    claimed.whatsappError = '';
  } catch (err) {
    claimed.whatsappStatus = 'failed';
    claimed.whatsappError = err.message;
  }
  claimed.whatsappSentAt = new Date();
  await claimed.save();
  logMessage({
    propertyId: claimed.propertyId, leadId: String(claimed._id), party: 'customer', direction: 'out', kind: 'welcome',
    phone: claimed.phone, name: claimed.name, text: `Welcome message: ${property.projectName} details, brochure & location`,
    messageId: claimed.whatsappMessageId || '', status: claimed.whatsappStatus, error: claimed.whatsappError
  });
  return claimed.whatsappStatus;
};

module.exports = {
  mapsLink,
  alertBuilderNewLead,
  alertNewLeads,
  sendWelcomeForLead,
  retryHeldBackWelcomes,
  isEcosystemFailure,
  sendTemplate,
  toWhatsAppNumber,
  handleOtherInteraction,
  sendWelcomeToLatestLead,
  sendTestMessage,
  LEAD_TEMPLATE_BODY,
  REMINDER_TEMPLATE_BODY,
  REPLY_ALERT_TEMPLATE_BODY,
  getMissingConfig,
  getLeadTemplateStatuses,
  ensureLeadTemplates,
  buildTemplateParams,
  buildReminderParams,
  sendRemindersForProperty,
  handleLeadReply,
  istDateKey,
  headerImageUrl,
  runAutoWhatsAppCycle,
  startAutoWhatsAppScheduler
};
