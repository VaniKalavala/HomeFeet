// Facebook / Instagram lead ads through the Meta Marketing API.
//
// creds = { token, adAccountId, pageId, instagramId } - HomeFeet's own
// accounts (adsConfig.metaManaged) or a builder's connected account (Phase 3).
// Everything is created PAUSED first and switched on at the end, so a
// half-finished setup never spends money.
const { META_API, env, privacyUrl, SITE } = require('./adsConfig');
const { goodLocation } = require('./geo');

const TIMEOUT_MS = 30000;

// Graph API call. Objects in params are sent as JSON strings (Graph's form
// format). Throws Meta's own error text.
const call = async (method, path, params = {}, token) => {
  const url = new URL(`${META_API()}/${path.replace(/^\//, '')}`);
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const value = typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (method === 'GET') url.searchParams.set(k, value); else body.set(k, value);
  }
  if (method === 'GET') url.searchParams.set('access_token', token); else body.set('access_token', token);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { method, body: method === 'GET' ? undefined : body, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      const e = data.error || {};
      throw Object.assign(new Error(String(e.error_user_msg || e.error_user_title || e.message || `Meta error ${res.status}`).slice(0, 400)), { code: e.code });
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Meta did not answer in time');
    throw err;
  } finally {
    clearTimeout(timer);
  }
};

const pageToken = async (pageId, token) => (await call('GET', pageId, { fields: 'access_token' }, token)).access_token || token;

// Facebook's Lead Ads terms: a Page admin must accept them once per Page
// (Facebook offers no way for an app to accept them).
const leadTermsUrl = (pageId) => `https://www.facebook.com/ads/leadgen/tos?page_id=${pageId}`;
const leadTermsError = (pageId) => Object.assign(new Error(`The Facebook Page ${pageId} has not accepted Facebook's Lead Ads terms yet. A Page admin must open ${leadTermsUrl(pageId)} and click Accept, then launch again.`), { leadTerms: true });
const LEAD_TERMS = /lead\s*gen(eration)?\s*terms|leadgen[^.]*\b(tos|terms)\b/i;
// true / false, or null when Facebook does not say.
const leadTermsAccepted = async (pageId, token) => {
  try {
    const d = await call('GET', pageId, { fields: 'leadgen_tos_accepted' }, await pageToken(pageId, token));
    return typeof d.leadgen_tos_accepted === 'boolean' ? d.leadgen_tos_accepted : null;
  } catch { return null; }
};
const ensureLeadTerms = async (pageId, token) => { if (pageId && await leadTermsAccepted(pageId, token) === false) throw leadTermsError(pageId); };
const explainLeadTerms = (err, pageId) => (!err?.leadTerms && pageId && LEAD_TERMS.test(String(err?.message || '')) ? leadTermsError(pageId) : err);

const uploadImage = async (adAccountId, imageUrl, token) => {
  const res = await fetch(imageUrl);
  if (!res.ok) throw new Error('Could not load the ad image');
  const bytes = Buffer.from(await res.arrayBuffer()).toString('base64');
  const data = await call('POST', `act_${adAccountId}/adimages`, { bytes }, token);
  const first = Object.values(data.images || {})[0];
  if (!first?.hash) throw new Error('Meta did not accept the ad image');
  return first.hash;
};

// Meta downloads the video from its link, then processes it; an ad can only
// use it once it is ready (usually well under a minute).
const uploadVideo = async (adAccountId, videoUrl, token, waitMs = 180000) => {
  const { id } = await call('POST', `act_${adAccountId}/advideos`, { file_url: videoUrl, name: 'HomeFeet ad video' }, token);
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    const v = await call('GET', id, { fields: 'status' }, token);
    const st = v.status?.video_status;
    if (st === 'ready') return id;
    if (st === 'error') throw new Error('Meta could not process the video. Use an MP4 (H.264), under 50 MB.');
    await new Promise((r) => setTimeout(r, Number(process.env.META_VIDEO_POLL_MS) || 5000));
  }
  throw new Error('Meta is still processing the video. Try launching again in a few minutes.');
};

// Instant form: name, phone, email + qualifying questions tuned to the project
// (configuration from its floor plans, its location, and visit timing).
const leadFormQuestions = (property, campaign = {}) => {
  const bhks = [...new Set((property.floorPlanUnits || []).map((u) => String(u.bedrooms || '').trim()).filter(Boolean))];
  const configs = (bhks.length ? bhks : ['2 BHK', '3 BHK']).slice(0, 6).map((b, i) => ({ key: `c${i}`, value: /bhk/i.test(b) ? b : `${b} BHK` }));
  const place = String(property.locality || property.city || String(campaign.location?.label || '').split(',')[0] || '').trim();
  const questions = [
    { type: 'FULL_NAME' },
    { type: 'PHONE' },
    { type: 'EMAIL' },
    { type: 'CUSTOM', key: 'configuration', label: 'Which configuration are you interested in?', options: [...configs, { key: 'other', value: 'Other' }] }
  ];
  if (place) questions.push({ type: 'CUSTOM', key: 'location_ok', label: `Are you comfortable with the project location at ${place}?`.slice(0, 120), options: [
    { key: 'yes', value: "Yes, I'm comfortable" }, { key: 'know_more', value: "I'd like to know more" }
  ] });
  questions.push({ type: 'CUSTOM', key: 'visit', label: 'When would you like to visit the site?', options: [
    { key: 'this_week', value: 'This week' }, { key: 'next_week', value: 'Next week' }, { key: 'later', value: 'Later' }
  ] });
  return questions;
};

const createLeadForm = async (pageId, token, campaign, property) => {
  const pToken = await pageToken(pageId, token);
  const project = campaign.projectName || property.projectName || 'this project';
  const params = {
    // Form names must be unique per Page; a retried launch gets a new one.
    name: `HomeFeet - ${campaign.projectName} - ${String(campaign._id).slice(-6)} - ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    // Headline above the contact fields (replaces Meta's generic default text).
    question_page_custom_headline: `Share your details and we'll send you the latest ${project} pricing, floor plans and site-visit slots.`.slice(0, 120),
    questions: leadFormQuestions(property, campaign),
    context_card: {
      title: `Enquire about ${project}`.slice(0, 60),
      style: 'LIST_STYLE',
      content: ['Latest pricing & availability', 'Floor plans and brochure', 'Arrange your site visit']
    },
    privacy_policy: { url: privacyUrl(), link_text: 'Privacy policy' },
    thank_you_page: {
      title: 'Thank you! Your enquiry has been received.',
      body: 'Our property expert will contact you shortly with the latest availability, pricing and project details.',
      button_type: 'VIEW_WEBSITE',
      button_text: 'Visit HomeFeet.in',
      website_url: campaign.landingUrl || SITE()
    },
    follow_up_action_url: campaign.landingUrl || SITE(),
    // "Higher intent": adds a review step so people confirm their details - fewer
    // junk leads than the default "More volume" form.
    is_optimized_for_quality: true,
    // Require leads to verify their phone with a one-time passcode (Graph v27+;
    // needs a PHONE question, which leadFormQuestions always adds). Dropped
    // automatically below if this account/version rejects it.
    phone_otp_verification_type: 'OTP_REQUIRED',
    locale: 'en_US'
  };
  let form;
  try {
    form = await call('POST', `${pageId}/leadgen_forms`, params, pToken);
  } catch (err) {
    // Phone verification isn't available on every account / Graph version - keep
    // the form (and Higher intent); just drop the OTP requirement.
    if (/otp|verif|sms/i.test(err.message)) {
      delete params.phone_otp_verification_type;
      form = await call('POST', `${pageId}/leadgen_forms`, params, pToken);
    } else {
      throw err;
    }
  }
  return form.id;
};

// An existing instant form can be reused if it belongs to this Page and is active.
const checkLeadForm = async (formId, pageId, token) => {
  let form;
  try {
    form = await call('GET', String(formId).trim(), { fields: 'id,name,status,page{id}' }, await pageToken(pageId, token));
  } catch (err) {
    throw new Error(`Lead form ${formId} cannot be used (${err.message}). Check the form ID in Instant forms, or leave it empty to create a new form.`);
  }
  if (form.page?.id && String(form.page.id) !== String(pageId)) throw new Error(`Lead form ${formId} belongs to another Facebook Page. Use a form of the Page the ad runs on.`);
  if (form.status && form.status !== 'ACTIVE') throw new Error(`Lead form "${form.name || formId}" is ${String(form.status).toLowerCase()}. Restore it in Instant forms, or use another form.`);
  return form.id || String(formId).trim();
};

// Where the ad is shown: around the listing's map position; without a valid
// one, around its locality or city by name (Facebook's city list); else India.
const geoTargets = async (campaign, property, housing, token) => {
  const radius = Math.max(housing ? 25 : 1, campaign.radiusKm || 15);
  const loc = goodLocation(campaign, property);
  if (loc) return { custom_locations: [{ latitude: Number(loc.lat), longitude: Number(loc.lng), radius, distance_unit: 'kilometer' }] };
  const names = [property?.locality, property?.city, ...String(campaign.location?.label || '').split(',')]
    .map((v) => String(v || '').trim()).filter((v, i, a) => v && a.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i);
  for (const q of names) {
    const data = await call('GET', 'search', { type: 'adgeolocation', location_types: ['city'], q, country_code: 'IN', limit: 10 }, token).catch(() => ({}));
    const hit = (data.data || []).find((d) => d.type === 'city' && String(d.name).toLowerCase() === q.toLowerCase());
    if (hit) return { cities: [{ key: String(hit.key), radius: Math.min(80, Math.max(25, radius)), distance_unit: 'kilometer' }] };
  }
  return { countries: ['IN'] };
};

// HomeFeet's built-in targeting set (the "curated" preset, broad: any of these =
// a match). Interests, behaviours, job titles (work_positions), employers
// (work_employers), fields of study (education_majors) and industries. Resolved
// to live Meta ids by name at launch, so no ids are hard-coded (they change).
// Each entry: [flexible_spec field, Meta /search type, optional search class].
const CURATED = {
  interests: [
    'House', 'Commercial property', 'Apartment', 'Lead generation', 'Property development',
    'Construction', 'Business', 'Property investing', 'Home construction', 'Property',
    'Property listings and web portals', 'Property developers', 'Investment',
    'Small and medium enterprises', 'Entrepreneurship', 'Investor', 'IT Manager',
    'Real property', 'Home business', 'Start-up company', 'Sole proprietorship', 'Sales'
  ],
  behaviors: ['Small business owners'],
  work_positions: [
    'Commercial Property Manager', 'Building Construction Contractor', 'Builder',
    'Building Contractor', 'Construction Project Manager', 'Portfolio manager', 'Doctor',
    'Orthopaedic Doctor', 'Orthopedic Surgeon', 'Plastic Surgeon', 'Cardiothoracic Surgeon',
    'Medical Doctor (MD)', 'Doctor (Dr)', 'Politician', 'Medical Doctor MD/Medical Director',
    'Pediatric Cardiologist', 'Cardiology', 'Dermatologist', 'Neurosurgery', 'Dentist',
    'Pediatrics', 'Dentist/Orthodontist', 'Revenue Officer', 'Consultant',
    'Information Technology Manager (IT Manager)', 'Business Owner', 'Head of IT Department',
    'Owner and CEO', 'Owner/Manager/CEO', 'Founder', 'Director', 'CEO', 'Owner/Managing Director',
    'Director general', 'Dental Surgery Doctor (DDS)', 'Owner and Founder', 'Managing Director'
  ],
  work_employers: ['Real Estate Developer', 'Dentist'],
  education_majors: [
    'Dentistry', 'Dentist', 'Cosmetic dentistry', 'Doctor of dental surgery (DDS)',
    'Doctor of Dental Surgery.', 'Dentistry/Medicine', 'Bachelor of Dental Surgery (BDS)',
    'BDS Dentistry', 'Bachelor of dental surgery', 'B.D.S (bachelor of dental surgery)',
    'DDS', 'B.D.S in Dentistry'
  ],
  industries: [
    'Business and finance', 'Architecture and engineering', 'Construction and extraction',
    'IT and technical services', 'Sales', 'Healthcare and medical services', 'Legal service'
  ]
};
// The Meta /search type (and class, where the generic adTargetingCategory is used)
// for each flexible_spec field above.
const SEARCH_TYPE = {
  interests: { type: 'adinterest' },
  behaviors: { type: 'adTargetingCategory', cls: 'behaviors' },
  work_positions: { type: 'adworkposition' },
  work_employers: { type: 'adworkemployer' },
  education_majors: { type: 'adeducationmajor' },
  industries: { type: 'adTargetingCategory', cls: 'industries' }
};
const targetCache = new Map(); // `${type}:${cls}:${name}` -> { id, name } | null
// Resolve one targeting term to a live Meta id for the given field. A term Meta
// can't match is skipped (null); a transient error is not cached, so it retries
// on the next launch rather than being dropped for the life of the process.
const searchTargeting = async (field, name, token) => {
  const { type, cls } = SEARCH_TYPE[field];
  const key = `${type}:${cls || ''}:${name}`;
  if (targetCache.has(key)) return targetCache.get(key);
  try {
    const params = { type, q: name, limit: 1 };
    if (cls) params.class = cls;
    const data = await call('GET', 'search', params, token);
    const hit = (data.data || [])[0];
    const val = hit && hit.id ? { id: String(hit.id), name: hit.name || name } : null;
    targetCache.set(key, val); // cache a found or genuinely-not-found term
    return val;
  } catch {
    return null; // transient (rate limit / network): leave uncached to retry later
  }
};
// Resolve a list with limited concurrency so a big curated set doesn't fire dozens
// of Meta search calls at once (which can rate-limit).
const resolveField = async (field, names, token) => {
  const out = [];
  for (let i = 0; i < names.length; i += 6) {
    out.push(...await Promise.all(names.slice(i, i + 6).map((n) => searchTargeting(field, n, token))));
  }
  return out.filter(Boolean);
};
// The ad set's detailed targeting, or null for broad. Never applied under the
// HOUSING special ad category (Meta forbids interest/demographic targeting there).
const interestSpec = async (campaign, housing, token) => {
  if (housing) return null;
  const dt = campaign.detailedTargeting || {};
  if (dt.mode === 'custom') {
    const ints = (dt.interests || []).filter((i) => i && i.id).slice(0, 25).map((i) => ({ id: String(i.id), name: String(i.name || '') }));
    return ints.length ? [{ interests: ints }] : null;
  }
  if (dt.mode === 'curated') {
    // One flexible_spec group: every field inside it is OR'd (any match = a match).
    const group = {};
    for (const field of Object.keys(CURATED)) {
      const resolved = await resolveField(field, CURATED[field], token);
      if (resolved.length) group[field] = resolved;
    }
    return Object.keys(group).length ? [group] : null;
  }
  return null;
};

// Create and start the whole campaign. budgetShare: INR per day for Meta.
const launchOnMeta = async (creds, campaign, property, budgetShare, made = {}) => {
  const { token, adAccountId, pageId } = creds;
  const act = `act_${adAccountId}`;
  const housing = env('META_ADS_HOUSING_CATEGORY') === 'true';
  const name = `HomeFeet | ${campaign.projectName} | ${String(campaign._id).slice(-6)}`;
  const ids = {};
  await ensureLeadTerms(pageId, token);
  const geo = await geoTargets(campaign, property, housing, token);
  ids.imageHash = await uploadImage(adAccountId, campaign.imageUrl, token);
  // Launched again with an existing form: use it; otherwise make a new one.
  // A form of another Page (launched again under the builder's own Page) cannot
  // be used: make a new form on this Page.
  ids.formId = campaign.meta?.formId
    ? await checkLeadForm(campaign.meta.formId, pageId, token).catch((err) => {
      if (/belongs to another Facebook Page/.test(err.message)) return createLeadForm(pageId, token, campaign, property);
      throw err;
    })
    : await createLeadForm(pageId, token, campaign, property);
  // Make sure this Page sends its form entries to HomeFeet (instant leads).
  await subscribePageToLeads(pageId, token).catch((err) => console.error('[meta] page leads subscribe:', err.message));
  ids.campaignId = (await call('POST', `${act}/campaigns`, {
    name,
    objective: 'OUTCOME_LEADS',
    status: 'PAUSED',
    buying_type: 'AUCTION',
    special_ad_categories: housing ? ['HOUSING'] : [],
    special_ad_category_country: housing ? ['IN'] : undefined,
    // Budget is set on the ad set (not the campaign); Meta now requires this flag.
    is_adset_budget_sharing_enabled: false
  }, token)).id;
  made.campaignId = ids.campaignId;

  const start = campaign.startDate ? new Date(campaign.startDate) : new Date();
  const end = campaign.endDate ? new Date(campaign.endDate) : new Date(start.getTime() + campaign.days * 86400000);
  const flex = await interestSpec(campaign, housing, token); // interest targeting (null = broad; never under HOUSING)
  ids.adSetId = (await call('POST', `${act}/adsets`, {
    name,
    campaign_id: ids.campaignId,
    daily_budget: Math.round(budgetShare * 100), // paise
    billing_event: 'IMPRESSIONS',
    optimization_goal: 'LEAD_GENERATION',
    bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    destination_type: 'ON_AD',
    promoted_object: { page_id: pageId },
    // Meta now requires advantage_audience to be set explicitly. 0 = keep our exact
    // geo / age / interest targeting (no Advantage+ audience expansion beyond it).
    targeting: { geo_locations: geo, age_min: housing ? 18 : 23, ...(flex ? { flexible_spec: flex } : {}), publisher_platforms: ['facebook', 'instagram'], targeting_automation: { advantage_audience: 0 } },
    start_time: start.toISOString(),
    end_time: end.toISOString(),
    status: 'PAUSED'
  }, token)).id;

  const creative = await createCreative(creds, campaign, ids.formId, ids.imageHash, name);
  if (creative.videoId) ids.videoId = creative.videoId;
  ids.adId = (await call('POST', `${act}/ads`, { name, adset_id: ids.adSetId, creative: { creative_id: creative.id }, status: 'PAUSED' }, token)).id;

  // All set up: switch on.
  for (const id of [ids.adId, ids.adSetId, ids.campaignId]) await call('POST', id, { status: 'ACTIVE' }, token);
  return ids;
};

// Launch, and if a step after creating the campaign fails, delete the
// half-made campaign so a retry does not leave empty campaigns behind.
const launchOnMetaClean = async (creds, campaign, property, budgetShare) => {
  const made = {};
  try {
    return await launchOnMeta(creds, campaign, property, budgetShare, made);
  } catch (err) {
    if (made.campaignId) await call('DELETE', made.campaignId, {}, creds.token).catch(() => {});
    throw explainLeadTerms(err, creds.pageId);
  }
};

// The ad's look: banner (link_data) or video (video_data, banner as cover),
// both opening the instant form.
async function createCreative(creds, campaign, formId, imageHash, name) {
  const { token, adAccountId, pageId, instagramId } = creds;
  // "Learn more" button (admin-chosen) - still opens the lead form.
  const cta = { type: 'LEARN_MORE', value: { lead_gen_form_id: formId, link: campaign.landingUrl || SITE() } };
  let story;
  let videoId = '';
  if (campaign.mediaType === 'video' && campaign.videoUrl) {
    videoId = await uploadVideo(adAccountId, campaign.videoUrl, token);
    story = { video_data: {
      video_id: videoId,
      image_hash: imageHash,
      message: campaign.primaryText,
      title: campaign.headline,
      link_description: campaign.description,
      call_to_action: cta
    } };
  } else {
    story = { link_data: {
      image_hash: imageHash,
      link: campaign.landingUrl || SITE(),
      message: campaign.primaryText,
      name: campaign.headline,
      description: campaign.description,
      call_to_action: { type: 'LEARN_MORE', value: { lead_gen_form_id: formId } }
    } };
  }
  const id = (await call('POST', `act_${adAccountId}/adcreatives`, {
    name,
    object_story_spec: { page_id: pageId, ...(instagramId ? { instagram_user_id: instagramId } : {}), ...story }
  }, token)).id;
  return { id, videoId };
}

// New banner/video for a running ad: same campaign, ad set and lead form;
// the ad switches to a new creative (Meta reviews the ad again).
const replaceMetaCreative = async (creds, campaign) => {
  const { adId, formId } = campaign.meta || {};
  if (!adId || !formId) throw new Error('This Facebook ad has no ad / form id yet.');
  const imageHash = await uploadImage(creds.adAccountId, campaign.imageUrl, creds.token);
  const name = `HomeFeet | ${campaign.projectName} | ${String(campaign._id).slice(-6)} | ${new Date().toISOString().slice(0, 10)}`;
  const creative = await createCreative(creds, campaign, formId, imageHash, name);
  await call('POST', adId, { creative: { creative_id: creative.id } }, creds.token);
  return { creativeId: creative.id, videoId: creative.videoId, imageHash };
};

const setMetaStatus = (creds, campaignId, active) => call('POST', campaignId, { status: active ? 'ACTIVE' : 'PAUSED' }, creds.token);

// Continue the SAME campaign to a new end date (after it stopped for lack of
// funds, ended, or was paid to run longer): move the ad set's end date and
// switch the ad, ad set and campaign back on. Same ad, form and history.
const extendMetaCampaign = async (creds, { campaignId, adSetId, adId }, endDate) => {
  let adSets = adSetId ? [adSetId] : [];
  if (!adSets.length) adSets = ((await call('GET', `${campaignId}/adsets`, { fields: 'id', limit: 50 }, creds.token)).data || []).map((a) => a.id);
  if (!adSets.length) throw new Error('This Facebook campaign has no ad set any more. Use "Launch again" instead.');
  for (const id of adSets) await call('POST', id, { end_time: new Date(endDate).toISOString(), status: 'ACTIVE' }, creds.token);
  if (adId) await call('POST', adId, { status: 'ACTIVE' }, creds.token);
  await call('POST', campaignId, { status: 'ACTIVE' }, creds.token);
};

const metaResults = async (creds, campaignId) => {
  const data = await call('GET', `${campaignId}/insights`, { fields: 'spend,impressions,clicks,actions', date_preset: 'maximum' }, creds.token);
  const row = (data.data || [])[0] || {};
  const leads = (row.actions || []).filter((a) => /lead/.test(a.action_type)).reduce((m, a) => Math.max(m, Number(a.value) || 0), 0);
  return { spend: Number(row.spend) || 0, impressions: Number(row.impressions) || 0, clicks: Number(row.clicks) || 0, leads };
};

// One lead's answers (webhook gives only its id).
const fetchMetaLead = (leadgenId, token) =>
  call('GET', leadgenId, { fields: 'created_time,field_data,ad_id,form_id,campaign_id,platform' }, token);

// Phase 3: let HomeFeet receive the leads of a builder's own Page.
const subscribePageToLeads = async (pageId, token) => {
  const pToken = await pageToken(pageId, token);
  await call('POST', `${pageId}/subscribed_apps`, { subscribed_fields: 'leadgen' }, pToken);
  return pToken;
};

// Admin check of HomeFeet's own ad settings: what the token can see, and
// whether the configured ad account / Page are among them.
const NEEDED_SCOPES = ['ads_management', 'ads_read', 'business_management', 'pages_show_list', 'pages_read_engagement', 'pages_manage_ads', 'leads_retrieval'];
const metaDiagnostics = async ({ token, adAccountId, pageId, instagramId }, { appId, appSecret, tokenSource }) => {
  const out = { tokenSource, configured: { adAccountId, pageId, instagramId }, problems: [] };
  if (!token) { out.problems.push('No token: set META_ADS_ACCESS_TOKEN on Render.'); return out; }
  const safe = async (fn) => { try { return { ok: true, data: await fn() }; } catch (err) { return { ok: false, error: err.message }; } };

  if (appId && appSecret) {
    const dbg = await safe(() => call('GET', 'debug_token', { input_token: token }, `${appId}|${appSecret}`));
    if (dbg.ok) {
      const d = dbg.data.data || {};
      out.token = { valid: Boolean(d.is_valid), app: d.application || '', appId: d.app_id || '', type: d.type || '', expires: d.expires_at ? new Date(d.expires_at * 1000).toISOString() : 'never', scopes: d.scopes || [] };
      if (!d.is_valid) out.problems.push('The token is not valid any more. Generate a new one.');
      if (d.app_id && String(d.app_id) !== String(appId)) out.problems.push(`The token belongs to another app (${d.app_id}), not HF (${appId}). Generate it for the HF app.`);
      const missing = NEEDED_SCOPES.filter((s) => !(d.scopes || []).includes(s));
      if (missing.length) out.problems.push(`The token is missing permissions: ${missing.join(', ')}. Tick them when generating the token.`);
    } else out.token = { error: dbg.error };
  }

  const accounts = await safe(() => call('GET', 'me/adaccounts', { fields: 'name,account_id,account_status,currency', limit: 100 }, token));
  out.adAccounts = accounts.ok ? (accounts.data.data || []).map((a) => ({ id: a.account_id, name: a.name, status: a.account_status, currency: a.currency })) : [];
  if (!accounts.ok) out.adAccountsError = accounts.error;
  const pages = await safe(() => call('GET', 'me/accounts', { fields: 'name,id,instagram_business_account', limit: 100 }, token));
  out.pages = pages.ok ? (pages.data.data || []).map((p) => ({ id: p.id, name: p.name, instagramId: p.instagram_business_account?.id || '' })) : [];
  if (!pages.ok) out.pagesError = pages.error;

  if (!adAccountId) out.problems.push('META_ADS_ACCOUNT_ID is empty.');
  else if (!out.adAccounts.some((a) => a.id === adAccountId)) {
    const isPage = out.pages.some((p) => p.id === adAccountId);
    out.problems.push(isPage
      ? `META_ADS_ACCOUNT_ID (${adAccountId}) is a Facebook Page id, not an ad account. Use one of the ad account ids listed below.`
      : `META_ADS_ACCOUNT_ID (${adAccountId}) is not an ad account this token can use. ${out.adAccounts.length ? 'Use one of the ad account ids listed below' : 'Assign the ad account to the system user (Full control), then generate a new token'}.`);
  }
  if (!pageId) out.problems.push('META_ADS_PAGE_ID is empty.');
  else if (!out.pages.some((p) => p.id === pageId)) {
    out.problems.push(`META_ADS_PAGE_ID (${pageId}) is not a Page this token can use. ${out.pages.length ? 'Use one of the Page ids listed below' : 'Assign the Page to the system user (Full control), then generate a new token'}.`);
  }
  out.ok = out.problems.length === 0;
  return out;
};

module.exports = { leadTermsUrl, leadTermsAccepted, ensureLeadTerms, explainLeadTerms, geoTargets, metaDiagnostics, call, launchOnMeta: launchOnMetaClean, replaceMetaCreative, setMetaStatus, extendMetaCampaign, metaResults, fetchMetaLead, subscribePageToLeads, leadFormQuestions, pageToken, uploadImage, createCreative };
