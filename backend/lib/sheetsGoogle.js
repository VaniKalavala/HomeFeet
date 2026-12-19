// Google sign-in for sheet write-back - no Apps Script, no service-account key.
//
// Admin signs in once with a Google account that can edit the leads sheets
// (the DEFAULT, used by every project). Any project can sign in with its own
// account instead; changing the default never touches those projects.
//
// Uses the Google OAuth client already set up for Google Ads
// (GOOGLE_ADS_CLIENT_ID / GOOGLE_ADS_CLIENT_SECRET), or
// GOOGLE_SHEETS_CLIENT_ID / GOOGLE_SHEETS_CLIENT_SECRET when those are set.
// The client needs the redirect URI below and the Google Sheets API enabled.
// Refresh tokens are stored encrypted (adCrypto).
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const AppSetting = require('../models/AppSetting');
const { encrypt, decrypt } = require('./adCrypto');
const { env, API_ORIGIN } = require('./adsConfig');

const DEFAULT_KEY = 'sheetsGoogleDefault';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets openid email';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const secret = () => process.env.JWT_SECRET || 'secret';
const client = () => ({
  id: env('GOOGLE_SHEETS_CLIENT_ID') || env('GOOGLE_ADS_CLIENT_ID'),
  secret: env('GOOGLE_SHEETS_CLIENT_SECRET') || env('GOOGLE_ADS_CLIENT_SECRET')
});
const isReady = () => Boolean(client().id && client().secret);
const callbackUrl = () => `${API_ORIGIN()}/api/admin/sheets-google/callback`;

// propertyId '' = the default account for all projects.
const connectUrl = (adminId, propertyId = '') => {
  if (!isReady()) throw httpError('Google sign-in is not set up on the server (GOOGLE_ADS_CLIENT_ID and GOOGLE_ADS_CLIENT_SECRET).', 503);
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', client().id);
  u.searchParams.set('redirect_uri', callbackUrl());
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', SCOPE);
  u.searchParams.set('access_type', 'offline');
  // Always show the account chooser + consent, so a refresh token comes back
  // and admin can pick a different account for a project.
  u.searchParams.set('prompt', 'select_account consent');
  u.searchParams.set('state', jwt.sign({ p: 'sheets', uid: String(adminId), pid: String(propertyId || '') }, secret(), { expiresIn: '20m' }));
  return u.toString();
};

const readState = (state) => {
  const data = jwt.verify(String(state || ''), secret());
  if (data.p !== 'sheets') throw httpError('Sign-in link mismatch');
  return { propertyId: data.pid || '' };
};

// Google redirected back with ?code: swap it for a refresh token.
const finishConnect = async (code, state) => {
  const { propertyId } = readState(state);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: String(code || ''), client_id: client().id, client_secret: client().secret, redirect_uri: callbackUrl(), grant_type: 'authorization_code' })
  });
  const tokens = await res.json().catch(() => ({}));
  if (!res.ok || !tokens.refresh_token) {
    throw httpError(tokens.error_description || tokens.error || 'Google did not give offline access. Remove HomeFeet from the Google account\'s permissions and connect again.', 502);
  }
  if (!String(tokens.scope || SCOPE).includes('auth/spreadsheets')) {
    throw httpError('Tick the "See, edit, create and delete your Google Sheets" box on the Google screen and connect again.', 400);
  }
  let email = '';
  try { email = JSON.parse(Buffer.from(String(tokens.id_token || '').split('.')[1] || '', 'base64').toString()).email || ''; } catch { /* no id token */ }
  return { propertyId, email: email || 'Google account', refreshToken: tokens.refresh_token };
};

// ---------- the default account ----------
const getDefault = async () => {
  const doc = await AppSetting.findOne({ key: DEFAULT_KEY }).lean();
  const v = doc && doc.value;
  return v && v.tokenEnc ? v : null;
};
const setDefault = ({ email, refreshToken }) => AppSetting.updateOne(
  { key: DEFAULT_KEY },
  { $set: { value: { email, tokenEnc: encrypt(refreshToken), connectedAt: new Date() } } },
  { upsert: true }
);
const clearDefault = () => AppSetting.deleteOne({ key: DEFAULT_KEY });

// ---------- one project's own account ----------
const setProjectAccount = (property, { email, refreshToken }) => {
  property.marketingSheetGoogleEmail = email;
  property.marketingSheetGoogleTokenEnc = encrypt(refreshToken);
  property.marketingSheetGoogleConnectedAt = new Date();
};
const clearProjectAccount = (property) => {
  property.marketingSheetGoogleEmail = '';
  property.marketingSheetGoogleTokenEnc = '';
  property.marketingSheetGoogleConnectedAt = null;
};

// ---------- access tokens ----------
class ReconnectError extends Error {}
const tokenCache = new Map(); // sha256(refresh token) -> { value, expiresAt }
const accessToken = async (refreshToken, email) => {
  const k = crypto.createHash('sha256').update(refreshToken).digest('hex');
  const hit = tokenCache.get(k);
  if (hit && Date.now() < hit.expiresAt - 60000) return hit.value;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client().id, client_secret: client().secret, refresh_token: refreshToken, grant_type: 'refresh_token' })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    if (data.error === 'invalid_grant' || data.error === 'unauthorized_client') {
      throw new ReconnectError(`Google sign-in for ${email} expired or was removed - connect the Google account again in the Admin Panel`);
    }
    throw new Error(`Google login failed: ${data.error_description || data.error || res.status}`);
  }
  tokenCache.set(k, { value: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 });
  return data.access_token;
};

// Which Google account writes this project's sheet: its own, else the
// default. null when neither is connected (or the server has no client).
const authFor = async (property) => {
  if (!isReady()) return null;
  let tokenEnc = property && property.marketingSheetGoogleTokenEnc;
  // The token is not loaded with the property by default (select: false).
  if (tokenEnc === undefined && property?.marketingSheetGoogleEmail && property._id) {
    const Property = require('../models/Property');
    const full = await Property.findById(property._id).select('+marketingSheetGoogleTokenEnc').lean();
    tokenEnc = full && full.marketingSheetGoogleTokenEnc;
  }
  const own = tokenEnc ? decrypt(tokenEnc) : '';
  if (own) {
    const email = property.marketingSheetGoogleEmail || 'the project\'s Google account';
    return { email, own: true, getToken: () => accessToken(own, email) };
  }
  const d = await getDefault();
  const rt = d ? decrypt(d.tokenEnc) : '';
  if (!rt) return null;
  return { email: d.email, own: false, getToken: () => accessToken(rt, d.email) };
};

// For the Admin Panel (no tokens).
const publicConfig = async () => {
  const d = isReady() ? await getDefault() : null;
  return {
    ready: isReady(),
    redirectUri: callbackUrl(),
    default: d ? { email: d.email, connectedAt: d.connectedAt } : null
  };
};

module.exports = {
  isReady, connectUrl, finishConnect, readState, callbackUrl,
  getDefault, setDefault, clearDefault, setProjectAccount, clearProjectAccount,
  authFor, publicConfig, ReconnectError, _tokenCache: tokenCache
};
