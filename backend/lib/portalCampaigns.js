// "Promote HomeFeet to builders": HomeFeet's own Facebook / Instagram lead
// campaign, launched by the admin on HomeFeet's Page and ad account (no
// payment, no review). Every lead becomes a Builder contact tagged
// "Facebook ad: <campaign name>", the admin gets a WhatsApp alert, and the
// lead can be queued for the AI intro call.
const PortalCampaign = require('../models/PortalCampaign');
const BuilderContact = require('../models/BuilderContact');
const metaAds = require('./metaAds');
const { portalManaged, privacyUrl, SITE } = require('./adsConfig');

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const DAY = 86400000;
const MIN_DAILY = 100;  // INR per day (Meta's floor for lead ads in India is lower; keep it sensible)
const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const phoneRegex = (d10) => `${d10.split('').join('\\D*')}\\D*$`;

const PROJECT_OPTIONS = ['1 project', '2-3 projects', '4 or more', 'Planning a new project'];
const NEED_OPTIONS = ['More buyer leads', 'Free CRM for my sales team', 'AI calling for my leads', 'A free project listing'];

const leadFormQuestions = () => [
  { type: 'FULL_NAME' },
  { type: 'PHONE' },
  { type: 'COMPANY_NAME' },
  { type: 'CITY' },
  { type: 'CUSTOM', key: 'projects', label: 'How many projects are ongoing?', options: PROJECT_OPTIONS.map((value, i) => ({ key: `p${i}`, value })) },
  { type: 'CUSTOM', key: 'need', label: 'What do you need?', options: NEED_OPTIONS.map((value, i) => ({ key: `n${i}`, value })) }
];

const cleanCities = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(','))
  .map((c) => String(c).trim()).filter(Boolean).map((c) => c.replace(/\b\w/g, (x) => x.toUpperCase())))].slice(0, 20);

const ist = (v, end) => {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return new Date(`${v}T${end ? '23:59:00' : '00:00:00'}+05:30`);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

// Checks the admin's form; returns the fields to save.
const readInput = (input = {}) => {
  const name = String(input.name || '').trim().slice(0, 120);
  if (!name) throw httpError('Give the campaign a name.');
  const cities = cleanCities(input.cities);
  if (!cities.length) throw httpError('Choose at least one city.');
  const dailyBudget = Math.round(Number(input.dailyBudget) || 0);
  if (dailyBudget < MIN_DAILY) throw httpError(`The daily budget must be at least ₹${MIN_DAILY}.`);
  const startDate = ist(input.startDate) || new Date();
  const endDate = ist(input.endDate, true);
  if (!endDate) throw httpError('Choose the end date.');
  if (endDate.getTime() - startDate.getTime() < DAY - 60000) throw httpError('The campaign must run for at least one day.');
  if (endDate < new Date()) throw httpError('The end date is in the past.');
  const primaryText = String(input.primaryText || '').trim().slice(0, 2000);
  if (!primaryText) throw httpError('Write the ad text.');
  const mediaType = input.mediaType === 'video' ? 'video' : 'image';
  const imageUrl = String(input.imageUrl || '').trim();
  const videoUrl = mediaType === 'video' ? String(input.videoUrl || '').trim() : '';
  if (!/^https?:\/\//.test(imageUrl)) throw httpError(mediaType === 'video' ? 'Upload a cover image for the video.' : 'Upload the banner image.');
  if (mediaType === 'video' && !/^https?:\/\//.test(videoUrl)) throw httpError('Upload the video.');
  const source = String(input.videoSourceUrl || '').trim();
  const videoSourceUrl = mediaType === 'video' ? (/^https?:\/\//.test(source) ? source : videoUrl) : '';
  return {
    name, cities, dailyBudget, startDate, endDate, primaryText, mediaType, imageUrl, videoUrl, videoSourceUrl,
    headline: String(input.headline || '').trim().slice(0, 120) || 'Get more buyer leads for your projects',
    description: String(input.description || '').trim().slice(0, 200) || 'HomeFeet.in - leads, CRM and AI calling for builders',
    autoAiCall: Boolean(input.autoAiCall)
  };
};

const createPortalCampaign = async (input, by = 'Admin') => PortalCampaign.create({ ...readInput(input), createdBy: by });

const updatePortalCampaign = async (id, input) => {
  const c = await PortalCampaign.findById(id);
  if (!c) throw httpError('Campaign not found.', 404);
  // A live ad cannot change its text / media here; only the AI-call switch.
  if (['live', 'paused'].includes(c.status)) {
    if (input.autoAiCall !== undefined) c.autoAiCall = Boolean(input.autoAiCall);
  } else {
    c.set(readInput({ ...c.toObject(), ...input }));
    if (c.status === 'ended') c.status = 'draft';
  }
  await c.save();
  return c;
};

// Facebook's key for each city (ad targeting by city, 25 km around it).
const cityTargets = async (cities, token) => {
  const out = [];
  for (const city of cities) {
    const data = await metaAds.call('GET', 'search', { type: 'adgeolocation', location_types: ['city'], q: city, country_code: 'IN', limit: 10 }, token);
    const list = (data.data || []).filter((d) => d.type === 'city');
    const hit = list.find((d) => String(d.name).toLowerCase() === city.toLowerCase()) || list[0];
    if (!hit) throw httpError(`Facebook does not know the city "${city}". Check the spelling.`);
    out.push({ key: String(hit.key), radius: 25, distance_unit: 'kilometer' });
  }
  return out;
};

const createLeadForm = async (pageId, token, campaign) => {
  const pToken = await metaAds.pageToken(pageId, token);
  const base = {
    name: `HomeFeet for builders - ${campaign.name.slice(0, 60)} - ${String(campaign._id).slice(-6)} - ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    questions: leadFormQuestions(),
    privacy_policy: { url: privacyUrl(), link_text: 'Privacy policy' },
    follow_up_action_url: SITE(),
    locale: 'en_US'
  };
  const extras = {
    context_card: { title: 'Grow your project sales with HomeFeet', style: 'LIST_STYLE', content: ['Buyer leads from Facebook & Instagram', 'Free CRM for your sales team', 'AI calls every lead within minutes'] },
    thank_you_page: { title: 'Thank you!', body: 'Our team will call you shortly to show how HomeFeet works for your projects.', button_type: 'VIEW_WEBSITE', button_text: 'Visit HomeFeet.in', website_url: SITE() }
  };
  try {
    return (await metaAds.call('POST', `${pageId}/leadgen_forms`, { ...base, ...extras }, pToken)).id;
  } catch (err) {
    // Some Pages / API versions refuse the intro card or thank-you screen: the plain form still works.
    console.warn('[portal campaign] form with intro card refused, using plain form:', err.message);
    return (await metaAds.call('POST', `${pageId}/leadgen_forms`, base, pToken)).id;
  }
};

const launchOnMeta = async (creds, campaign, made) => {
  const { token, adAccountId, pageId } = creds;
  const act = `act_${adAccountId}`;
  const name = `HomeFeet for builders | ${campaign.name} | ${String(campaign._id).slice(-6)}`;
  const ids = {};
  await metaAds.ensureLeadTerms(pageId, token);
  const cities = await cityTargets(campaign.cities, token);
  ids.imageHash = await metaAds.uploadImage(adAccountId, campaign.imageUrl, token);
  ids.formId = await createLeadForm(pageId, token, campaign);
  await metaAds.subscribePageToLeads(pageId, token).catch((err) => console.error('[portal campaign] page leads subscribe:', err.message));
  ids.campaignId = (await metaAds.call('POST', `${act}/campaigns`, {
    name,
    objective: 'OUTCOME_LEADS',
    status: 'PAUSED',
    buying_type: 'AUCTION',
    special_ad_categories: [],   // a business service for builders, not a housing ad
    is_adset_budget_sharing_enabled: false
  }, token)).id;
  made.campaignId = ids.campaignId;
  const start = new Date(Math.max(Date.now(), new Date(campaign.startDate).getTime()));
  ids.adSetId = (await metaAds.call('POST', `${act}/adsets`, {
    name,
    campaign_id: ids.campaignId,
    daily_budget: Math.round(campaign.dailyBudget * 100), // paise
    billing_event: 'IMPRESSIONS',
    optimization_goal: 'LEAD_GENERATION',
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    destination_type: 'ON_AD',
    promoted_object: { page_id: pageId },
    // Meta requires advantage_audience to be set explicitly. 0 = keep our exact targeting.
    targeting: { geo_locations: { cities }, age_min: 23, publisher_platforms: ['facebook', 'instagram'], targeting_automation: { advantage_audience: 0 } },
    start_time: start.toISOString(),
    end_time: new Date(campaign.endDate).toISOString(),
    status: 'PAUSED'
  }, token)).id;
  const creative = await metaAds.createCreative(creds, campaign, ids.formId, ids.imageHash, name);
  if (creative.videoId) ids.videoId = creative.videoId;
  ids.adId = (await metaAds.call('POST', `${act}/ads`, { name, adset_id: ids.adSetId, creative: { creative_id: creative.id }, status: 'PAUSED' }, token)).id;
  for (const id of [ids.adId, ids.adSetId, ids.campaignId]) await metaAds.call('POST', id, { status: 'ACTIVE' }, token);
  return ids;
};

const creds = (campaign) => {
  // META_PORTAL_* on Render if set, else the same account as project ads (META_ADS_*).
  // A Page picked on the campaign card wins over the default Page.
  const base = portalManaged();
  const page = campaign?.metaPage;
  const c = page?.id ? { ...base, pageId: page.id, instagramId: page.instagramId || '' } : base;
  if (!c.token || !c.adAccountId || !c.pageId) throw httpError('HomeFeet\'s Facebook ad account is not set up on the server (META_PORTAL_ADS_ACCOUNT_ID / META_PORTAL_PAGE_ID, or META_ADS_ACCOUNT_ID, META_ADS_PAGE_ID, META_ADS_ACCESS_TOKEN).', 422);
  return c;
};

// Admin clicked Launch: goes live straight away on HomeFeet's ad account.
const launchPortalCampaign = async (id) => {
  const campaign = await PortalCampaign.findById(id);
  if (!campaign) throw httpError('Campaign not found.', 404);
  if (['live', 'paused'].includes(campaign.status) || campaign.meta?.campaignId) throw httpError('This campaign is already launched. Use "Launch again (new campaign)".');
  readInput(campaign.toObject()); // the end date may have passed since it was saved
  const c = creds(campaign);
  const made = {};
  try {
    const ids = await launchOnMeta(c, campaign, made);
    campaign.set({ status: 'live', statusNote: '', launchedAt: new Date(), meta: { ...campaign.meta?.toObject?.() || {}, ...ids, pageId: c.pageId } });
    await campaign.save();
    return campaign;
  } catch (e) {
    const err = metaAds.explainLeadTerms(e, c.pageId);
    if (made.campaignId) await metaAds.call('DELETE', made.campaignId, {}, c.token).catch(() => {});
    campaign.set({ status: 'failed', statusNote: String(err.message || err).slice(0, 400) });
    await campaign.save();
    throw httpError(`Facebook did not start the campaign: ${err.message}`, 422);
  }
};

// Same Facebook campaign, ad and form, running again (after the Facebook
// balance ran out, or it ended / was ended): new end date, switched back on.
// Facebook refuses changes to a campaign archived / deleted in Ads Manager:
// it can never run again, so mark it ended and say what to do.
const GONE_ON_FB = /archiv|deleted|does not exist|nonexisting/i;
const goneOnFacebook = async (campaign, err) => {
  if (!GONE_ON_FB.test(String(err?.message || ''))) return null;
  campaign.set({ status: 'ended', statusNote: 'Archived or deleted on Facebook' });
  await campaign.save();
  return httpError('This Facebook campaign was archived or deleted in Ads Manager, so it cannot run again. It is now marked Ended here. Use "Launch again (new campaign)" to run it again, or Delete if it never spent.', 422);
};

// Facebook Page for this campaign, from a Page link or ID (like project ads'
// "Add builder's Page"). HomeFeet's token must be able to use the Page.
// Takes effect on the next launch: a running Facebook campaign keeps its Page.
const setPortalPage = async (id, input) => {
  const campaign = await PortalCampaign.findById(id);
  if (!campaign) throw httpError('Campaign not found.', 404);
  if (!String(input || '').trim()) {
    campaign.metaPage = { id: '', name: '', instagramId: '' };
    await campaign.save();
    return campaign;
  }
  const { parsePageInput } = require('./builderPage');
  const want = parsePageInput(input);
  if (!want.id && !want.username) throw httpError('Paste the Facebook Page link or Page ID, for example https://www.facebook.com/HomeFeet.in or 1235544666302575.');
  const { token } = portalManaged();
  if (!token) throw httpError('No Facebook token on the server (META_PORTAL_ACCESS_TOKEN or META_ADS_ACCESS_TOKEN).', 422);
  // Pages the token can run ads for (assigned to the system user).
  const usable = [];
  let after = '';
  for (let i = 0; i < 5; i += 1) {
    const d = await metaAds.call('GET', 'me/accounts', { fields: 'id,name,username,instagram_business_account', limit: 100, ...(after ? { after } : {}) }, token)
      .catch((err) => { throw httpError(`Facebook did not list the Pages: ${err.message}`, 422); });
    usable.push(...(d.data || []));
    after = d.paging?.cursors?.after;
    if (!d.paging?.next || !after) break;
  }
  let found = usable.find((p) => (want.id && String(p.id) === want.id) || (want.username && String(p.username || '').toLowerCase() === want.username));
  if (!found && !want.id && want.username) {
    // Link with a name: ask Facebook for its id, then match.
    const p = await metaAds.call('GET', want.username, { fields: 'id,name' }, token).catch(() => null);
    if (p?.id) found = usable.find((x) => String(x.id) === String(p.id));
  }
  if (!found) {
    const names = usable.map((p) => `${p.name} (${p.id})`).slice(0, 8).join(', ');
    throw httpError(`HomeFeet's Facebook token cannot run ads for this Page. Assign the Page to the system user (Full control) in Business settings${names ? `. Pages it can use now: ${names}` : ''}.`);
  }
  campaign.metaPage = { id: String(found.id), name: found.name || '', instagramId: found.instagram_business_account?.id || '' };
  await campaign.save();
  return campaign;
};

const continuePortalCampaign = async (id, days) => {
  const campaign = await PortalCampaign.findById(id);
  if (!campaign) throw httpError('Campaign not found.', 404);
  if (!campaign.meta?.campaignId) throw httpError('This campaign is not launched.');
  const n = Math.round(Number(days) || 0);
  if (n < 1 || n > 365) throw httpError('Enter 1 to 365 days.');
  const from = Math.max(Date.now(), new Date(campaign.endDate).getTime());
  const endDate = new Date(from + n * DAY);
  try {
    await metaAds.extendMetaCampaign(creds(), campaign.meta, endDate);
  } catch (err) {
    throw (await goneOnFacebook(campaign, err)) || httpError(`Facebook did not continue the campaign: ${err.message}`, 422);
  }
  campaign.set({ endDate, status: 'live', statusNote: '' });
  await campaign.save();
  return campaign;
};

// A new Facebook campaign (new ad and form) for the same HomeFeet campaign:
// for an ad that was deleted, rejected or never ran. The old one is switched
// off and kept in history (its spend stays in the report).
const relaunchPortalCampaign = async (id, { reason = '', days } = {}) => {
  const campaign = await PortalCampaign.findById(id);
  if (!campaign) throw httpError('Campaign not found.', 404);
  const c = creds();
  if (campaign.meta?.campaignId) {
    await metaAds.setMetaStatus(c, campaign.meta.campaignId, false).catch(() => {});
    // Final numbers of the old Facebook campaign before it moves to history.
    const r = await metaAds.metaResults(c, campaign.meta.campaignId).catch(() => null);
    if (r) campaign.set({ 'meta.spend': r.spend, 'meta.impressions': r.impressions, 'meta.clicks': r.clicks, 'meta.leads': r.leads });
    const old = campaign.meta.toObject ? campaign.meta.toObject() : campaign.meta;
    campaign.history = [{ at: new Date(), reason: String(reason || 'Launched again').slice(0, 300), meta: old }, ...(campaign.history || [])].slice(0, 20);
  }
  const n = Math.round(Number(days) || 0);
  const start = new Date();
  const runDays = n >= 1 ? n : Math.max(1, Math.ceil((new Date(campaign.endDate).getTime() - Date.now()) / DAY));
  campaign.set({ meta: {}, status: 'draft', statusNote: '', startDate: start, endDate: new Date(start.getTime() + runDays * DAY) });
  await campaign.save();
  return launchPortalCampaign(campaign._id);
};

const setPortalStatus = async (id, action) => {
  const campaign = await PortalCampaign.findById(id);
  if (!campaign) throw httpError('Campaign not found.', 404);
  if (!campaign.meta?.campaignId) throw httpError('This campaign is not launched.');
  const c = creds();
  if (action === 'pause' || action === 'resume') {
    try {
      if (action === 'resume' && new Date(campaign.endDate) < new Date()) throw httpError('The end date has passed. Make a new campaign.');
      await metaAds.setMetaStatus(c, campaign.meta.campaignId, action === 'resume');
    } catch (err) {
      throw (await goneOnFacebook(campaign, err)) || err;
    }
    campaign.status = action === 'resume' ? 'live' : 'paused';
  } else if (action === 'end') {
    await metaAds.setMetaStatus(c, campaign.meta.campaignId, false).catch(() => {});
    campaign.status = 'ended';
  } else throw httpError('Unknown action.');
  campaign.statusNote = '';
  await campaign.save();
  return campaign;
};

// Spend, impressions, clicks and leads from Facebook (at most every 15 minutes).
const syncPortalResults = async (campaign, { force = false } = {}) => {
  if (!campaign.meta?.campaignId) return campaign;
  if (!force && campaign.meta.syncedAt && Date.now() - new Date(campaign.meta.syncedAt).getTime() < 15 * 60000) return campaign;
  const r = await metaAds.metaResults(creds(), campaign.meta.campaignId);
  const set = { 'meta.spend': r.spend, 'meta.impressions': r.impressions, 'meta.clicks': r.clicks, 'meta.leads': r.leads, 'meta.syncedAt': new Date() };
  if (campaign.status === 'live' && new Date(campaign.endDate) < new Date()) set.status = 'ended';
  await PortalCampaign.updateOne({ _id: campaign._id }, { $set: set });
  return PortalCampaign.findById(campaign._id);
};

// Contacts, demos and sign-ups per campaign (for the list and the report).
const funnel = async (campaignIds, { from, to } = {}) => {
  const match = { portalCampaignId: { $in: campaignIds.map(String) } };
  if (from || to) match.adLeadAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  const rows = await BuilderContact.aggregate([
    { $match: match },
    { $group: {
      _id: '$portalCampaignId',
      leads: { $sum: 1 },
      demos: { $sum: { $cond: [{ $ifNull: ['$aiIntro.demoAt', false] }, 1, 0] } },
      interested: { $sum: { $cond: [{ $eq: ['$aiIntro.outcome', 'interested'] }, 1, 0] } },
      people: { $push: { mobile: '$mobile', login: '$loginUserId' } }
    } }
  ]);
  // Builders who registered themselves on HomeFeet with the same mobile also count as signed up.
  const User = require('../models/User');
  const out = {};
  for (const r of rows) {
    const tens = [...new Set(r.people.map((x) => last10(x.mobile)).filter((m) => m.length === 10))];
    const registered = new Set();
    if (tens.length) {
      const users = await User.find({ phone: { $regex: `(${tens.join('|')})$` } }).select('phone').lean();
      users.forEach((u) => registered.add(last10(u.phone)));
    }
    const signedUp = r.people.filter((x) => x.login || registered.has(last10(x.mobile))).length;
    out[r._id] = { leads: r.leads, demos: r.demos, interested: r.interested, signedUp };
  }
  return out;
};

const listPortalCampaigns = async () => {
  let list = await PortalCampaign.find().sort({ createdAt: -1 }).limit(100);
  // Refresh spend of running campaigns (quietly; Facebook may be slow).
  await Promise.all(list.filter((c) => ['live', 'paused'].includes(c.status)).map((c) =>
    syncPortalResults(c).catch((err) => console.error('[portal campaign sync]', err.message))));
  list = await PortalCampaign.find().sort({ createdAt: -1 }).limit(100).lean();
  const f = await funnel(list.map((c) => c._id));
  const act = String(portalManaged().adAccountId || '').replace(/^act_/, '');
  return list.map((c) => {
    // Facebook pages for the admin (same as the project ad cards).
    const links = {};
    if (c.meta?.campaignId) {
      links.meta = `https://adsmanager.facebook.com/adsmanager/manage/campaigns?${new URLSearchParams({ ...(act ? { act } : {}), selected_campaign_ids: c.meta.campaignId })}`;
      if (c.meta.adId) links.metaAd = `https://adsmanager.facebook.com/adsmanager/manage/ads?${new URLSearchParams({ ...(act ? { act } : {}), selected_ad_ids: c.meta.adId })}`;
    }
    if (act) links.metaBilling = `https://business.facebook.com/billing_hub/payment_settings/?asset_id=${act}`;
    return { ...c, links, defaultPageId: portalManaged().pageId || '', totalSpend: totalSpend(c), funnel: f[String(c._id)] || { leads: 0, demos: 0, interested: 0, signedUp: 0 } };
  });
};

// Current Facebook campaign + earlier ones (Launch again).
const totalSpend = (c) => (c.meta?.spend || 0) + (c.history || []).reduce((t, h) => t + (h.meta?.spend || 0), 0);

const deletePortalCampaign = async (id) => {
  const c = await PortalCampaign.findById(id);
  if (!c) throw httpError('Campaign not found.', 404);
  if (['live', 'paused'].includes(c.status)) throw httpError('End the campaign first.');
  const fbIds = [c.meta?.campaignId, ...(c.history || []).map((h) => h.meta?.campaignId)].filter(Boolean);
  if (fbIds.length) {
    // A launched campaign can go only if it never spent and never got a lead
    // (fresh numbers from Facebook first), so the report loses nothing.
    const cr = creds();
    if (c.meta?.campaignId) {
      const r = await metaAds.metaResults(cr, c.meta.campaignId).catch(() => null);
      if (r) c.set({ 'meta.spend': r.spend, 'meta.leads': r.leads });
    }
    const leads = (c.leadCount || 0) + (c.meta?.leads || 0) + (c.history || []).reduce((t, h) => t + (h.meta?.leads || 0), 0);
    if (totalSpend(c) > 0 || leads > 0) {
      if (c.isModified()) await c.save();
      throw httpError(`This campaign spent Rs ${Math.round(totalSpend(c))} and got ${leads} lead(s), so it stays in the Campaign Report. It cannot be deleted.`);
    }
    // Remove it on Facebook too (archived / deleted there already is fine).
    for (const fbId of fbIds) await metaAds.call('DELETE', fbId, {}, cr.token).catch(() => {});
  }
  await c.deleteOne();
};

// ---------- Leads ----------
const findPortalCampaign = async ({ formId, adId, campaignId } = {}) => {
  const or = [];
  if (formId) or.push({ 'meta.formId': String(formId) }, { 'history.meta.formId': String(formId) });
  if (adId) or.push({ 'meta.adId': String(adId) }, { 'history.meta.adId': String(adId) });
  if (campaignId) or.push({ 'meta.campaignId': String(campaignId) }, { 'history.meta.campaignId': String(campaignId) });
  return or.length ? PortalCampaign.findOne({ $or: or }) : null;
};

const answerLabel = { projects: 'Ongoing projects', need: 'Needs' };

// One Facebook lead (Graph lead object) → Builder contact. Merged by mobile.
const savePortalLead = async (campaign, lead, leadgenId) => {
  const fields = Object.fromEntries((lead.field_data || []).map((f) => [String(f.name).toLowerCase(), (f.values || []).join(', ').trim()]));
  const person = fields.full_name || [fields.first_name, fields.last_name].filter(Boolean).join(' ');
  const mobile = last10(fields.phone_number || fields.phone);
  const company = fields.company_name || fields.company || '';
  const city = (fields.city || '').replace(/\b\w/g, (x) => x.toUpperCase()) || campaign.cities[0] || 'India';
  const known = new Set(['full_name', 'first_name', 'last_name', 'phone_number', 'phone', 'company_name', 'company', 'city', 'email']);
  const answers = [
    ...(company ? [{ label: 'Company', value: company }] : []),
    ...(fields.city ? [{ label: 'City', value: city }] : []),
    ...Object.entries(fields).filter(([k, v]) => !known.has(k) && v)
      .map(([k, v]) => ({ label: answerLabel[k] || k.replace(/[_?]+/g, ' ').trim().replace(/^\w/, (c) => c.toUpperCase()), value: v }))
  ];
  const tag = `Facebook ad: ${campaign.name}`;
  const leadAt = lead.created_time ? new Date(lead.created_time) : new Date();
  const adFields = { portalCampaignId: String(campaign._id), portalCampaignName: campaign.name, adLeadAt: leadAt, adAnswers: answers, sourceNote: tag, isGenuineContact: true };

  // Same webhook delivered twice: nothing new.
  if (leadgenId && await BuilderContact.exists({ adLeadIds: String(leadgenId) })) return { contact: null, isNew: false, duplicateDelivery: true };

  let contact = mobile.length === 10 ? await BuilderContact.findOne({ mobile: { $regex: phoneRegex(mobile) } }).sort({ updatedAt: -1 }) : null;
  const isNew = !contact;
  if (contact) {
    contact.set(adFields);
    if (!contact.contactPersonName && person) contact.contactPersonName = person;
    if (!contact.email && fields.email) contact.email = fields.email;
  } else {
    const base = (company || person || `Builder ${mobile.slice(-4) || 'lead'}`).slice(0, 120);
    contact = new BuilderContact({ city, companyName: base, contactPersonName: person, mobile, email: fields.email || '', ...adFields });
    // {city, companyName} is unique: another builder with the same name gets the mobile's last digits.
    if (await BuilderContact.exists({ city, companyName: base })) contact.companyName = `${base} (${mobile.slice(-4) || String(leadgenId || Date.now()).slice(-4)})`;
  }
  if (leadgenId) contact.adLeadIds = [...new Set([...(contact.adLeadIds || []), String(leadgenId)])].slice(-20);
  try {
    await contact.save();
  } catch (err) {
    if (err.code !== 11000) throw err;
    contact.companyName = `${contact.companyName} ${Date.now().toString().slice(-5)}`;
    await contact.save();
  }
  await PortalCampaign.updateOne({ _id: campaign._id }, { $inc: { leadCount: 1 }, $set: { lastLeadAt: new Date() } });

  // WhatsApp alert to the admin.
  const summary = [
    person, company && company !== person ? company : '', city,
    ...answers.filter((a) => !['Company', 'City'].includes(a.label)).map((a) => `${a.label}: ${a.value}`),
    isNew ? 'New contact' : 'Already in Builder contacts (merged)'
  ].filter(Boolean).join(' | ');
  require('./builderCampaign').alertAdmin(contact, `${tag}. ${summary}`, 'New builder lead (Facebook ad)')
    .catch((err) => console.error('[portal lead alert]', err.message));
  // Optional AI intro call.
  if (campaign.autoAiCall) {
    await require('./aiOutreach').queueContacts([contact._id], tag).catch((err) => console.error('[portal lead AI call]', err.message));
  }
  return { contact, isNew };
};

// Report rows (lib/campaignReport.js).
const reportRows = async ({ from, to } = {}) => {
  const list = await PortalCampaign.find({ $or: [{ 'meta.campaignId': { $nin: ['', null] } }, { 'history.0': { $exists: true } }] }).lean();
  if (!list.length) return [];
  const f = await funnel(list.map((c) => c._id), { from, to });
  return list.map((c) => {
    const x = f[String(c._id)] || { leads: 0, demos: 0, interested: 0, signedUp: 0 };
    return { campaign: c, ...x };
  });
};

module.exports = {
  createPortalCampaign, updatePortalCampaign, launchPortalCampaign, setPortalPage, continuePortalCampaign, relaunchPortalCampaign, setPortalStatus, syncPortalResults, totalSpend,
  listPortalCampaigns, deletePortalCampaign, findPortalCampaign, savePortalLead, reportRows, leadFormQuestions,
  PROJECT_OPTIONS, NEED_OPTIONS
};
