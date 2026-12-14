// Admin "Campaign Report": per marketing campaign - builder, project, amount
// spent, leads generated and success ratio.
//
// Two kinds of campaign:
//  - HomeFeet ad campaigns (AdCampaign): spend comes from Meta / Google, leads
//    are the Marketing Leads linked to the campaign (adCampaignId).
//  - Sheet campaigns: leads imported from a project's Google Sheet carry the
//    campaign name (e.g. "Vaarahi Heights | Christmas & New Year Offer"). HomeFeet
//    does not know what was spent on them; the admin can type the amount in.
//
//  - HomeFeet's own Facebook campaigns for builders (PortalCampaign): leads are
//    Builder contacts; demos booked and sign-ups instead of visits and bookings.
//
// Success = the lead reached a site visit (stage Site Visit / Negotiation /
// Won, or a visit date was set). Won = booked.
const AdCampaign = require('../models/AdCampaign');
const MarketingLead = require('../models/MarketingLead');
const Property = require('../models/Property');
const User = require('../models/User');
const AppSetting = require('../models/AppSetting');
const { spentOf } = require('./adCarry');

const SPEND_KEY = 'campaignReportSpend';
const VISIT_STAGES = ['site_visit', 'negotiation', 'won'];
const sheetKey = (propertyId, name) => `${propertyId}|${name}`;

const stats = (leads) => {
  const visits = leads.filter((l) => VISIT_STAGES.includes(l.crmStage) || l.visitAt).length;
  const won = leads.filter((l) => l.crmStage === 'won').length;
  return { leads: leads.length, visits, won };
};
const finish = (row) => ({
  ...row,
  successRatio: row.leads ? Math.round((row.visits / row.leads) * 1000) / 10 : 0,
  costPerLead: row.spent && row.leads ? Math.round(row.spent / row.leads) : null
});

const builderNames = async (userIds) => {
  const users = await User.find({ _id: { $in: [...new Set(userIds.filter((id) => /^[a-f0-9]{24}$/i.test(id)))] } })
    .select('firstName lastName builderCompanyName phone').lean();
  return Object.fromEntries(users.map((u) => [String(u._id), u.builderCompanyName || [u.firstName, u.lastName].filter(Boolean).join(' ') || u.phone || '']));
};

const inRange = (d, from, to) => (!from || (d && d >= from)) && (!to || (d && d <= to));

// from / to (optional Date): leads counted by enquiry date; HomeFeet campaigns
// shown when they ran in the period.
const buildReport = async ({ from = null, to = null } = {}) => {
  const fields = 'propertyId adCampaignId campaigns crmStage visitAt leadAt source';

  // 1) HomeFeet ad campaigns that were paid / launched.
  const campaigns = await AdCampaign.find({ status: { $in: ['in_review', 'live', 'paused', 'ended'] } })
    .select('ownerUserId propertyId projectName platforms status startDate endDate launchedAt pricing mode meta google history leadCount')
    .lean();
  const ranIn = (c) => {
    const start = c.startDate || c.launchedAt;
    return (!to || !start || start <= to) && (!from || !c.endDate || c.endDate >= from);
  };
  const shown = campaigns.filter(ranIn);
  const adLeads = await MarketingLead.find({ adCampaignId: { $in: shown.map((c) => String(c._id)) } }).select(fields).lean();

  // 2) Sheet leads with a campaign name.
  const sheetLeads = await MarketingLead.find({ source: { $nin: ['meta_ads', 'google_ads'] }, 'campaigns.0': { $exists: true } }).select(fields).lean();

  const propIds = [...new Set([...shown.map((c) => c.propertyId), ...sheetLeads.map((l) => l.propertyId)].filter(Boolean))];
  const props = await Property.find({ _id: { $in: propIds.filter((id) => /^[a-f0-9]{24}$/i.test(id)) } }).select('projectName userId').lean();
  const propOf = Object.fromEntries(props.map((p) => [String(p._id), p]));
  const names = await builderNames([...shown.map((c) => c.ownerUserId), ...props.map((p) => String(p.userId || ''))]);
  const spendSaved = (await AppSetting.findOne({ key: SPEND_KEY }).lean())?.value || {};

  const rows = [];
  for (const c of shown) {
    const leads = adLeads.filter((l) => l.adCampaignId === String(c._id) && inRange(l.leadAt, from, to));
    rows.push(finish({
      id: `ad:${c._id}`,
      kind: 'homefeet',
      builder: names[c.ownerUserId] || '',
      project: c.projectName || propOf[c.propertyId]?.projectName || '',
      campaign: `${(c.platforms || []).map((p) => (p === 'meta' ? 'Facebook / Instagram' : 'Google')).join(' + ')} ad`,
      status: c.status,
      startDate: c.startDate || c.launchedAt || null,
      endDate: c.endDate || null,
      paid: c.mode === 'own_account' ? null : (c.pricing?.adBudget || 0),
      spent: Math.round(spentOf(c)),
      spentSource: 'meta_google',
      ...stats(leads)
    }));
  }

  const groups = new Map();
  for (const l of sheetLeads) {
    if (!inRange(l.leadAt, from, to)) continue;
    for (const name of new Set((l.campaigns || []).map((n) => String(n).trim()).filter(Boolean))) {
      const k = sheetKey(l.propertyId, name);
      if (!groups.has(k)) groups.set(k, { propertyId: l.propertyId, name, leads: [] });
      groups.get(k).leads.push(l);
    }
  }
  for (const [k, g] of groups) {
    const p = propOf[g.propertyId];
    const dates = g.leads.map((l) => l.leadAt).filter(Boolean).sort((a, b) => a - b);
    const typed = Number(spendSaved[k]);
    rows.push(finish({
      id: `sheet:${k}`,
      kind: 'sheet',
      builder: names[String(p?.userId || '')] || '',
      project: p?.projectName || '',
      campaign: g.name,
      status: '',
      startDate: dates[0] || null,
      endDate: dates[dates.length - 1] || null,
      paid: null,
      spent: Number.isFinite(typed) && typed > 0 ? typed : 0,
      spentSource: Number.isFinite(typed) && typed > 0 ? 'entered' : 'unknown',
      ...stats(g.leads)
    }));
  }

  // 3) HomeFeet's own campaigns for builders ("Promote HomeFeet to builders").
  //    Visits column = demos booked, Won = builders who signed up;
  //    success ratio = signed up / leads.
  for (const x of await require('./portalCampaigns').reportRows({ from, to })) {
    const c = x.campaign;
    if (!ranIn(c)) continue;
    const row = finish({
      id: `portal:${c._id}`,
      kind: 'portal',
      builder: 'HomeFeet (own)',
      project: 'HomeFeet.in for builders',
      campaign: `Facebook ad: ${c.name}`,
      status: c.status,
      startDate: c.startDate || c.launchedAt || null,
      endDate: c.endDate || null,
      paid: null,
      spent: Math.round(require('./portalCampaigns').totalSpend(c)),
      spentSource: 'meta_google',
      leads: x.leads,
      visits: x.demos,
      won: x.signedUp
    });
    row.successRatio = row.leads ? Math.round((row.won / row.leads) * 1000) / 10 : 0;
    rows.push(row);
  }

  rows.sort((a, b) => (b.startDate ? new Date(b.startDate) : 0) - (a.startDate ? new Date(a.startDate) : 0));
  const sum = (k) => rows.reduce((t, r) => t + (r[k] || 0), 0);
  const totals = finish({ spent: sum('spent'), leads: sum('leads'), visits: sum('visits'), won: sum('won') });
  // Cost per lead only over campaigns whose spend is known.
  const pricedLeads = rows.filter((r) => r.spentSource !== 'unknown').reduce((n, r) => n + r.leads, 0);
  totals.costPerLead = totals.spent && pricedLeads ? Math.round(totals.spent / pricedLeads) : null;
  return { rows, totals };
};

// The admin types what was spent on a sheet campaign (0 / empty clears it).
const setSheetSpend = async (id, amount) => {
  const m = /^sheet:(.+)$/.exec(String(id || ''));
  if (!m) throw Object.assign(new Error('Only sheet campaigns take a typed amount'), { status: 400 });
  const n = amount === '' || amount === null || amount === undefined ? 0 : Number(amount);
  if (!Number.isFinite(n) || n < 0 || n > 1e9) throw Object.assign(new Error('Enter an amount in rupees'), { status: 400 });
  const doc = await AppSetting.findOne({ key: SPEND_KEY }).lean();
  const value = { ...(doc?.value || {}) };
  if (n > 0) value[m[1]] = Math.round(n); else delete value[m[1]];
  await AppSetting.updateOne({ key: SPEND_KEY }, { $set: { value } }, { upsert: true });
  return { ok: true };
};

module.exports = { buildReport, setSheetSpend, VISIT_STAGES };
