// Leads arriving straight from ads (Meta Lead Ads webhook, Google lead form
// webhook) become Marketing Leads of the campaign's project within seconds,
// and get the WhatsApp welcome right away. They are also mirrored into the
// project's own Google Sheet when a Google account is connected (best-effort,
// lib/leadsSheetExport.js) - the Marketing Lead is the source of truth.
const AdCampaign = require('../models/AdCampaign');
const AdConnection = require('../models/AdConnection');
const MarketingLead = require('../models/MarketingLead');
const { fetchMetaLead } = require('./metaAds');
const { metaManaged, portalManaged, env } = require('./adsConfig');
const { decrypt } = require('./adCrypto');

const normalizePhone = (value) => {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return digits ? `+${digits}` : '';
};
const label = (key) => String(key || '').replace(/[_?]+/g, ' ').trim().replace(/^\w/, (c) => c.toUpperCase());

// Save one lead. Returns the lead, or null if it was already saved.
const saveAdLead = async (campaign, { rowKey, leadAt, name, phone, email, answers, source, sourceLabel }) => {
  const last10 = phone.replace(/\D/g, '').slice(-10);
  const earlier = last10.length === 10
    ? await MarketingLead.countDocuments({ propertyId: campaign.propertyId, phone: { $regex: `${last10}$` }, rowKey: { $ne: rowKey } })
    : 0;
  const result = await MarketingLead.updateOne(
    { propertyId: campaign.propertyId, rowKey },
    { $setOnInsert: {
      propertyId: campaign.propertyId,
      ownerUserId: campaign.ownerUserId,
      rowKey,
      source,
      adCampaignId: String(campaign._id),
      leadAt: leadAt || new Date(),
      name,
      phone,
      email,
      answers,
      campaigns: [sourceLabel],
      isRepeated: earlier > 0,
      repeatCount: earlier + 1,
      enquiryDates: [leadAt || new Date()]
    } },
    { upsert: true }
  );
  if (!result.upsertedCount) return null;
  await AdCampaign.updateOne({ _id: campaign._id }, { $inc: { leadCount: 1 }, $set: { lastLeadAt: new Date() } });
  // Builder team: share it with the next telecaller (round-robin).
  await require('./teamFlow').autoAssignNewLeads(campaign.propertyId).catch((err) => console.error('[team round-robin]', err.message));
  // AI calling: ring the new lead within minutes (if the builder has it).
  setImmediate(() => require('./aiCalls').runAiCallCycle().catch(() => {}));
  const lead = await MarketingLead.findOne({ propertyId: campaign.propertyId, rowKey });
  // WhatsApp welcome now (the shared function never sends twice).
  require('./marketingLeadWhatsApp').sendWelcomeForLead(lead._id)
    .catch((err) => console.error('[ad lead welcome]', err.message));
  // And tell the builder/owner on WhatsApp.
  require('./marketingLeadWhatsApp').alertBuilderNewLead(lead._id)
    .catch((err) => console.error('[ad lead builder alert]', err.message));
  // Automated lead delivery: append the lead to the project's Google Sheet
  // (one spreadsheet per project, a tab per month). Best-effort, never blocks.
  require('./leadsSheetExport').exportLead(lead, campaign.propertyId)
    .catch((err) => console.error('[ad lead sheet export]', err.message));
  return lead;
};

// ---------- Meta (webhook: object "page", field "leadgen") ----------
const metaTokenFor = async (campaign) => {
  if (campaign.mode === 'own_account') {
    const conn = await AdConnection.findOne({ userId: campaign.ownerUserId, platform: 'meta' });
    return decrypt(conn?.pageTokenEnc) || decrypt(conn?.tokenEnc);
  }
  return metaManaged().token;
};

const ingestMetaLead = async ({ leadgen_id: leadgenId, form_id: formId, ad_id: adId, created_time: createdTime }) => {
  if (!leadgenId) return { saved: false, reason: 'no lead id' };
  // HomeFeet's own campaign for builders: the lead becomes a Builder contact.
  const portal = require('./portalCampaigns');
  let portalCampaign = await portal.findPortalCampaign({ formId, adId });
  if (portalCampaign) {
    const lead = await fetchMetaLead(String(leadgenId), portalManaged().token);
    const r = await portal.savePortalLead(portalCampaign, lead, leadgenId);
    return { saved: Boolean(r.contact), portalCampaignId: String(portalCampaign._id) };
  }
  let campaign = await AdCampaign.findOne({ $or: [{ 'meta.formId': String(formId || '-') }, { 'meta.adId': String(adId || '-') }] })
    // An earlier run of a campaign that was launched again.
    || await AdCampaign.findOne({ $or: [{ 'history.meta.formId': String(formId || '-') }, { 'history.meta.adId': String(adId || '-') }] });
  // Without a campaign we cannot pick a token for an own-account page; try HomeFeet's.
  const token = campaign ? await metaTokenFor(campaign) : metaManaged().token;
  if (!token) return { saved: false, reason: 'no Meta token on the server' };
  let lead;
  try {
    lead = await fetchMetaLead(String(leadgenId), token);
  } catch (err) {
    // A lead from HomeFeet's own builder ads on a separate Page (META_PORTAL_*)
    // needs that Page's token.
    const pt = portalManaged().token;
    if (campaign || !pt || pt === token) throw err;
    lead = await fetchMetaLead(String(leadgenId), pt);
  }
  if (!campaign && lead.campaign_id) campaign = await AdCampaign.findOne({ $or: [{ 'meta.campaignId': String(lead.campaign_id) }, { 'history.meta.campaignId': String(lead.campaign_id) }] });
  if (!campaign && lead.campaign_id && (portalCampaign = await portal.findPortalCampaign({ campaignId: lead.campaign_id }))) {
    const r = await portal.savePortalLead(portalCampaign, lead, leadgenId);
    return { saved: Boolean(r.contact), portalCampaignId: String(portalCampaign._id) };
  }
  if (!campaign) {
    console.warn('[meta lead] no HomeFeet campaign for form', formId, 'campaign', lead.campaign_id);
    return { saved: false, reason: 'no matching campaign' };
  }
  const fields = Object.fromEntries((lead.field_data || []).map((f) => [String(f.name).toLowerCase(), (f.values || []).join(', ')]));
  const name = fields.full_name || [fields.first_name, fields.last_name].filter(Boolean).join(' ');
  const phone = normalizePhone(fields.phone_number || fields.phone);
  const known = new Set(['full_name', 'first_name', 'last_name', 'phone_number', 'phone', 'email']);
  const answers = Object.entries(fields).filter(([k, v]) => !known.has(k) && v).map(([k, v]) => ({ label: label(k), value: v }));
  const saved = await saveAdLead(campaign, {
    rowKey: `meta:${leadgenId}`,
    leadAt: lead.created_time ? new Date(lead.created_time) : (createdTime ? new Date(createdTime * 1000) : new Date()),
    name,
    phone,
    email: fields.email || '',
    answers,
    source: 'meta_ads',
    sourceLabel: lead.platform === 'ig' ? 'Instagram ad' : 'Facebook ad'
  });
  return { saved: Boolean(saved), campaignId: String(campaign._id) };
};

// ---------- Google (lead form webhook, payload schema v3) ----------
const ingestGoogleLead = async (body) => {
  if (!env('GOOGLE_LEAD_WEBHOOK_KEY') || body.google_key !== env('GOOGLE_LEAD_WEBHOOK_KEY')) {
    return { saved: false, reason: 'wrong key', status: 401 };
  }
  const gid = String(body.campaign_id || '-');
  const campaign = await AdCampaign.findOne({ $or: [{ 'google.campaignId': gid }, { 'history.google.campaignId': gid }] });
  if (!campaign) return { saved: false, reason: body.is_test ? 'test lead received' : 'no matching campaign' };
  const cols = body.user_column_data || [];
  const col = (id) => cols.find((c) => c.column_id === id)?.string_value || '';
  const known = new Set(['FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'PHONE_NUMBER', 'EMAIL']);
  const saved = await saveAdLead(campaign, {
    rowKey: `google:${body.lead_id}`,
    leadAt: new Date(),
    name: col('FULL_NAME') || [col('FIRST_NAME'), col('LAST_NAME')].filter(Boolean).join(' '),
    phone: normalizePhone(col('PHONE_NUMBER')),
    email: col('EMAIL'),
    answers: cols.filter((c) => !known.has(c.column_id) && c.string_value).map((c) => ({ label: label(c.column_name || c.column_id), value: c.string_value })),
    source: 'google_ads',
    sourceLabel: 'Google ad'
  });
  return { saved: Boolean(saved), campaignId: String(campaign._id) };
};

module.exports = { ingestMetaLead, ingestGoogleLead, saveAdLead, normalizePhone };
