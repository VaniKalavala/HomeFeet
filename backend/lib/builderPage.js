// Option 2: HomeFeet-run Facebook/Instagram ads under the builder's own Page.
//
// The builder shares their Page with HomeFeet's business portfolio (Business
// settings > Pages > Assign partner > HomeFeet's Business ID, with Ads and
// Leads access). HomeFeet then assigns it to the system user behind
// META_ADS_ACCESS_TOKEN. From then on new campaigns of that builder run from
// HomeFeet's ad account (HomeFeet bills as usual) but show the builder's
// Page name and logo on the ad and the lead form.
const BuilderFbPage = require('../models/BuilderFbPage');
const { metaManaged, env } = require('./adsConfig');
const metaAds = require('./metaAds');

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });

// "https://www.facebook.com/GoldenLeafHomes/", "facebook.com/profile.php?id=123",
// "https://facebook.com/people/Name/6155.../", "123456789", "GoldenLeafHomes"
// -> { id, username }
const parsePageInput = (raw) => {
  const text = String(raw || '').trim();
  if (!text) return { id: '', username: '' };
  if (/^\d{5,}$/.test(text)) return { id: text, username: '' };
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { url = null; }
  if (url && /(^|\.)(facebook|fb)\.com$/i.test(url.hostname)) {
    const qid = url.searchParams.get('id');
    if (qid && /^\d+$/.test(qid)) return { id: qid, username: '' };
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'people' && /^\d{5,}$/.test(parts[2] || '')) return { id: parts[2], username: '' };
    if (parts[0] === 'pages' && /^\d{5,}$/.test(parts[parts.length - 1] || '')) return { id: parts[parts.length - 1], username: '' };
    const first = parts[0] || '';
    if (/^\d{5,}$/.test(first)) return { id: first, username: '' };
    if (first && !['profile.php', 'pages', 'people', 'groups', 'share'].includes(first)) {
      const m = first.match(/-(\d{5,})$/); // "Golden-Leaf-Homes-1234567890"
      return m ? { id: m[1], username: '' } : { id: '', username: first.toLowerCase() };
    }
    return { id: '', username: '' };
  }
  return /^[A-Za-z0-9.]{3,}$/.test(text) ? { id: '', username: text.toLowerCase() } : { id: '', username: '' };
};

const ADS_TASKS = ['ADVERTISE', 'MANAGE'];

// HomeFeet's business portfolio id: META_BUSINESS_ID, else the business that
// owns HomeFeet's ad account (read once a day with the ads token).
let bizCache = { id: '', name: '', at: 0 };
const homefeetBusiness = async () => {
  if (env('META_BUSINESS_ID')) return { id: env('META_BUSINESS_ID'), name: '' };
  if (bizCache.id && Date.now() - bizCache.at < 24 * 3600 * 1000) return bizCache;
  const { token, adAccountId, pageId } = metaManaged();
  if (!token) return { id: '', name: '' };
  const tryRead = async (path) => {
    const d = await metaAds.call('GET', path, { fields: 'business{id,name}' }, token).catch(() => null);
    return d?.business?.id ? { id: String(d.business.id), name: d.business.name || '' } : null;
  };
  const found = (adAccountId && await tryRead(`act_${adAccountId}`)) || (pageId && await tryRead(pageId));
  if (found) bizCache = { ...found, at: Date.now() };
  return found || { id: '', name: '' };
};

// Pages HomeFeet's token can use (assigned to the system user), and Pages
// other businesses shared with HomeFeet's portfolio (META_BUSINESS_ID).
const homefeetPages = async (token) => {
  const fields = 'id,name,username,link,tasks,picture{url}';
  const usable = ((await metaAds.call('GET', 'me/accounts', { fields, limit: 200 }, token)).data) || [];
  let shared = [];
  const biz = (await homefeetBusiness()).id;
  if (biz) {
    shared = ((await metaAds.call('GET', `${biz}/client_pages`, { fields: 'id,name,username,link,picture{url}', limit: 200 }, token).catch(() => ({}))).data) || [];
  }
  return { usable, shared };
};

const matches = (page, want) => (want.id && String(page.id) === want.id)
  || (want.username && String(page.username || '').toLowerCase() === want.username)
  || (want.username && String(page.link || '').toLowerCase().replace(/\/+$/, '').endsWith(`/${want.username}`));

const publicPage = (doc) => (doc ? {
  input: doc.input, pageId: doc.pageId, name: doc.name, link: doc.link, pictureUrl: doc.pictureUrl,
  status: doc.status, message: doc.message, leadsOk: doc.leadsOk, leadsError: doc.leadsError,
  leadTerms: doc.leadTerms || 'unknown', leadTermsUrl: doc.pageId ? metaAds.leadTermsUrl(doc.pageId) : '',
  useForAds: doc.useForAds, checkedAt: doc.checkedAt
} : null);

// Check (again) whether HomeFeet can run ads on this builder's Page.
const checkPage = async (doc) => {
  const want = doc.pageId ? { id: String(doc.pageId), username: parsePageInput(doc.input).username } : parsePageInput(doc.input);
  const { token } = metaManaged();
  doc.checkedAt = new Date();
  if (!token) {
    doc.status = 'pending';
    doc.message = 'HomeFeet has not finished its Facebook setup yet. We will check your Page soon.';
    await doc.save();
    return doc;
  }
  const { usable, shared } = await homefeetPages(token);
  let page = usable.find((p) => matches(p, want));
  if (!page && !shared.some((p) => matches(p, want)) && (want.id || want.username)) {
    // New-style Pages have a profile id (in profile.php?id= links) that differs
    // from the Page id Business settings shows: ask Facebook which Page it is.
    const real = await metaAds.call('GET', want.id || want.username, { fields: 'id,name' }, token).catch(() => null);
    if (real?.id && String(real.id) !== want.id) {
      want.id = String(real.id);
      page = usable.find((p) => matches(p, want));
    }
  }
  const sharedOnly = !page && shared.find((p) => matches(p, want));
  const found = page || sharedOnly;
  if (found) {
    doc.pageId = String(found.id);
    doc.name = found.name || doc.name;
    doc.link = found.link || doc.link;
    doc.pictureUrl = found.picture?.data?.url || doc.pictureUrl;
  }
  if (page && (page.tasks || []).some((t) => ADS_TASKS.includes(t))) {
    doc.status = 'shared';
    doc.message = '';
    // Make sure this Page's form entries come to HomeFeet instantly.
    try {
      await metaAds.subscribePageToLeads(doc.pageId, token);
      doc.leadsOk = true;
      doc.leadsError = '';
    } catch (err) {
      doc.leadsOk = false;
      doc.leadsError = `Leads may not reach HomeFeet: ${err.message}. Give HomeFeet "Leads" access on the Page too.`;
    }
    const terms = await metaAds.leadTermsAccepted(doc.pageId, token);
    doc.leadTerms = terms === true ? 'accepted' : terms === false ? 'not_accepted' : 'unknown';
  } else if (page) {
    doc.status = 'missing_permission';
    doc.message = 'HomeFeet can see your Page but may not create ads on it. Share it again with "Ads" (create ads) access turned on.';
  } else if (sharedOnly) {
    doc.status = 'needs_assign';
    doc.message = 'Your Page is shared with HomeFeet. HomeFeet is finishing the setup on its side; no action needed from you.';
  } else {
    doc.status = 'not_shared';
    doc.message = (want.id || want.username)
      ? 'HomeFeet cannot see this Page yet. Follow the steps to share it with HomeFeet, then click "Check access".'
      : 'Paste your Facebook Page link (for example https://www.facebook.com/YourPage).';
  }
  await doc.save();
  return doc;
};

const getPage = (userId) => BuilderFbPage.findOne({ userId: String(userId) });

const savePage = async (userId, input) => {
  const text = String(input || '').trim().slice(0, 300);
  const want = parsePageInput(text);
  if (!want.id && !want.username) throw httpError('Paste your Facebook Page link, for example https://www.facebook.com/YourPage');
  let doc = await getPage(userId);
  if (!doc) doc = new BuilderFbPage({ userId: String(userId) });
  if (doc.input !== text) Object.assign(doc, { input: text, pageId: want.id, name: '', link: '', pictureUrl: '', leadsOk: false, leadsError: '' });
  doc.useForAds = true;
  try {
    return await checkPage(doc);
  } catch (err) {
    doc.status = 'pending';
    doc.message = `Could not check with Facebook just now (${err.message}). Try "Check access" again in a minute.`;
    await doc.save();
    return doc;
  }
};

// The Page a new campaign of this owner should run under, or null (= HomeFeet's).
const adPageFor = async (ownerUserId) => {
  const doc = await getPage(ownerUserId).catch(() => null);
  return doc && doc.status === 'shared' && doc.useForAds && doc.pageId ? { id: doc.pageId, name: doc.name } : null;
};

module.exports = { homefeetBusiness, parsePageInput, checkPage, getPage, savePage, adPageFor, publicPage };
