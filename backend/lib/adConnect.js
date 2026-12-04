// Phase 3: builders connect their own Facebook (Meta) and Google Ads accounts.
//
// Flow: dashboard asks for a sign-in URL -> builder signs in at Facebook /
// Google -> the platform redirects to our callback with a code -> we
// exchange it for a long-lived token (Meta) / refresh token (Google), store
// it encrypted, list their ad accounts and pages, and the builder picks one.
const jwt = require('jsonwebtoken');
const AdConnection = require('../models/AdConnection');
const { encrypt, decrypt } = require('./adCrypto');
const { env, API_ORIGIN, META_API, googleManaged } = require('./adsConfig');
const metaAds = require('./metaAds');
const googleAds = require('./googleAds');

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const secret = () => process.env.JWT_SECRET || 'secret';
const callbackUrl = (platform) => `${API_ORIGIN()}/api/ads/connect/${platform}/callback`;

const META_SCOPES = ['ads_management', 'ads_read', 'leads_retrieval', 'pages_show_list', 'pages_manage_ads', 'pages_read_engagement', 'pages_manage_metadata', 'business_management'];

// Signed, short-lived state so a callback can only complete the right user's sign-in.
const makeState = (userId, platform) => jwt.sign({ uid: String(userId), p: platform }, secret(), { expiresIn: '20m' });
const readState = (state, platform) => {
  const data = jwt.verify(String(state || ''), secret());
  if (data.p !== platform) throw httpError('Sign-in link mismatch');
  return data.uid;
};

const connectUrl = (userId, platform) => {
  if (platform === 'meta') {
    if (!env('META_APP_ID') || !env('META_APP_SECRET')) throw httpError('Facebook sign-in is not set up on the server (META_APP_ID, META_APP_SECRET).', 503);
    const u = new URL(`https://www.facebook.com/${env('META_GRAPH_VERSION', 'v20.0')}/dialog/oauth`);
    u.searchParams.set('client_id', env('META_APP_ID'));
    u.searchParams.set('redirect_uri', callbackUrl('meta'));
    u.searchParams.set('state', makeState(userId, 'meta'));
    // Business apps: Facebook Login for Business configuration (its id sets
    // the permissions). Without one, ask for the permissions directly.
    if (env('META_LOGIN_CONFIG_ID')) {
      u.searchParams.set('config_id', env('META_LOGIN_CONFIG_ID'));
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('override_default_response_type', 'true');
    } else {
      u.searchParams.set('scope', META_SCOPES.join(','));
    }
    return u.toString();
  }
  const g = googleManaged();
  if (!g.clientId || !g.clientSecret || !g.developerToken) throw httpError('Google sign-in is not set up on the server (GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_DEVELOPER_TOKEN).', 503);
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', g.clientId);
  u.searchParams.set('redirect_uri', callbackUrl('google'));
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'https://www.googleapis.com/auth/adwords openid email');
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('state', makeState(userId, 'google'));
  return u.toString();
};

const getJson = async (url, opts) => {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw httpError(String(data.error?.message || data.error_description || data.error || `HTTP ${res.status}`).slice(0, 300), 502);
  return data;
};

// ---------- Meta ----------
const finishMeta = async (code, state) => {
  const userId = readState(state, 'meta');
  const base = META_API();
  // Each step names itself in the error, so the builder/admin sees what failed.
  const step = (label, p) => p.catch((err) => { throw httpError(`${label}: ${err.message}`, err.status || 502); });
  if (!code) throw httpError('Facebook did not send a sign-in code. Try Connect Facebook again.');
  const short = await step('Facebook sign-in code', getJson(`${base}/oauth/access_token?${new URLSearchParams({
    client_id: env('META_APP_ID'), client_secret: env('META_APP_SECRET'), redirect_uri: callbackUrl('meta'), code
  })}`));
  // Long-lived token (about 60 days); business-login tokens may already be long-lived.
  const long = await getJson(`${base}/oauth/access_token?${new URLSearchParams({
    grant_type: 'fb_exchange_token', client_id: env('META_APP_ID'), client_secret: env('META_APP_SECRET'), fb_exchange_token: short.access_token
  })}`).catch(() => short);
  const token = long.access_token || short.access_token;
  const me = await metaAds.call('GET', 'me', { fields: 'name' }, token).catch(() => ({}));
  // On a permission error, say which permissions Facebook actually granted.
  const grantedNote = async () => {
    try {
      const d = (await metaAds.call('GET', 'debug_token', { input_token: token }, `${env('META_APP_ID')}|${env('META_APP_SECRET')}`)).data || {};
      const missing = META_SCOPES.filter((s) => !(d.scopes || []).includes(s));
      return ` Facebook granted: ${(d.scopes || []).join(', ') || 'nothing'}. Missing: ${missing.join(', ') || 'none'}. Configuration used: ${env('META_LOGIN_CONFIG_ID') || 'none (META_LOGIN_CONFIG_ID not set)'}. Add the missing permissions to that configuration in the HF app, or create a new configuration and put its ID in META_LOGIN_CONFIG_ID.`;
    } catch { return ''; }
  };
  const accounts = (await step('Reading your ad accounts', metaAds.call('GET', 'me/adaccounts', { fields: 'name,account_id,account_status,currency', limit: 100 }, token)
    .catch(async (err) => { throw Object.assign(new Error(`${err.message}.${/permission/i.test(err.message) ? await grantedNote() : ''}`), { status: err.status }); }))).data || [];
  const pages = (await step('Reading your Facebook Pages', metaAds.call('GET', 'me/accounts', { fields: 'name,id,instagram_business_account', limit: 100 }, token))).data || [];
  const AD_STATUS = { 1: '', 2: ' (disabled)', 3: ' (payment due)', 7: ' (in review)', 9: ' (grace period)', 101: ' (closed)' };
  const options = {
    adAccounts: accounts.map((a) => ({ id: a.account_id, name: `${a.name}${AD_STATUS[a.account_status] ?? ''}`, currency: a.currency, status: a.account_status })),
    pages: pages.map((p) => ({ id: p.id, name: p.name, instagramId: p.instagram_business_account?.id || '' }))
  };
  const conn = await AdConnection.findOneAndUpdate(
    { userId, platform: 'meta' },
    { $set: {
      accountName: me.name || '', tokenEnc: encrypt(token),
      tokenExpiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null,
      options, status: 'needs_setup', error: '', adAccountId: '', pageId: '', pageTokenEnc: ''
    } },
    { upsert: true, new: true }
  );
  // One ad account and one page: pick them straight away.
  if (options.adAccounts.length === 1 && options.pages.length === 1) {
    await chooseMeta(userId, { adAccountId: options.adAccounts[0].id, pageId: options.pages[0].id }).catch((err) => {
      conn.error = err.message;
      return conn.save();
    });
  }
  return userId;
};

const chooseMeta = async (userId, { adAccountId, pageId }) => {
  const conn = await AdConnection.findOne({ userId: String(userId), platform: 'meta' });
  if (!conn) throw httpError('Connect Facebook first.', 404);
  const account = (conn.options?.adAccounts || []).find((a) => a.id === String(adAccountId).replace(/^act_/, ''));
  const page = (conn.options?.pages || []).find((p) => p.id === String(pageId));
  if (!account || !page) throw httpError('Pick an ad account and a Facebook Page from your list.');
  // Let HomeFeet receive this Page's lead form submissions.
  const pageToken = await metaAds.subscribePageToLeads(page.id, decrypt(conn.tokenEnc));
  Object.assign(conn, {
    adAccountId: account.id, adAccountName: account.name, pageId: page.id, pageName: page.name,
    pageTokenEnc: encrypt(pageToken), instagramId: page.instagramId || '', status: 'connected', error: ''
  });
  await conn.save();
  return conn;
};

// ---------- Google ----------
const finishGoogle = async (code, state) => {
  const userId = readState(state, 'google');
  const g = googleManaged();
  const tokens = await getJson('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: g.clientId, client_secret: g.clientSecret, redirect_uri: callbackUrl('google'), grant_type: 'authorization_code' })
  });
  if (!tokens.refresh_token) throw httpError('Google did not grant offline access. Remove HomeFeet from your Google account permissions and connect again.', 502);
  let email = '';
  try { email = JSON.parse(Buffer.from(String(tokens.id_token || '').split('.')[1] || '', 'base64').toString()).email || ''; } catch { /* no id token */ }
  const customers = await googleAds.listAccessibleCustomers({ ...g, refreshToken: tokens.refresh_token, loginCustomerId: '' });
  const conn = await AdConnection.findOneAndUpdate(
    { userId, platform: 'google' },
    { $set: { accountName: email, tokenEnc: encrypt(tokens.refresh_token), options: { customers: customers.map((id) => ({ id, name: id.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3') })) }, status: 'needs_setup', error: '', adAccountId: '' } },
    { upsert: true, new: true }
  );
  if (customers.length === 1) {
    Object.assign(conn, { adAccountId: customers[0], adAccountName: conn.options.customers[0].name, status: 'connected' });
    await conn.save();
  }
  return userId;
};

const chooseGoogle = async (userId, { adAccountId }) => {
  const conn = await AdConnection.findOne({ userId: String(userId), platform: 'google' });
  if (!conn) throw httpError('Connect Google first.', 404);
  const c = (conn.options?.customers || []).find((x) => x.id === String(adAccountId).replace(/\D/g, ''));
  if (!c) throw httpError('Pick a Google Ads account from your list.');
  Object.assign(conn, { adAccountId: c.id, adAccountName: c.name, status: 'connected', error: '' });
  await conn.save();
  return conn;
};

const disconnect = (userId, platform) => AdConnection.deleteOne({ userId: String(userId), platform });

// Safe for the browser: no tokens.
const publicConnection = (c) => c && ({
  platform: c.platform, status: c.status, accountName: c.accountName, error: c.error,
  adAccountId: c.adAccountId, adAccountName: c.adAccountName, pageId: c.pageId, pageName: c.pageName,
  options: c.options || null, tokenExpiresAt: c.tokenExpiresAt
});

// Remember a failed sign-in on the builder's card (so the reason stays visible).
const recordConnectError = async (state, platform, message) => {
  let userId;
  try { userId = readState(state, platform); } catch { return; }
  await AdConnection.findOneAndUpdate(
    { userId, platform },
    { $set: { status: 'error', error: String(message).slice(0, 700) }, $setOnInsert: { userId, platform } },
    { upsert: true }
  ).catch(() => {});
};

module.exports = { recordConnectError, connectUrl, finishMeta, finishGoogle, chooseMeta, chooseGoogle, disconnect, publicConnection, callbackUrl };
