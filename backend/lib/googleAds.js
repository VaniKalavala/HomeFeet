// Google Search lead ads through the Google Ads API (REST).
//
// creds = { developerToken, clientId, clientSecret, refreshToken, customerId,
// loginCustomerId } - HomeFeet's manager account (adsConfig.googleManaged)
// or a builder's connected account (Phase 3).
//
// A campaign = budget + Search campaign around the project + keywords + a
// responsive search ad + a lead form whose submissions Google posts to
// HomeFeet's webhook (/api/ads/google/leads). Created paused, then enabled.
const { GOOGLE_ADS_API, API_ORIGIN, env, privacyUrl, SITE } = require('./adsConfig');
const { goodLocation } = require('./geo');

const tokenCache = new Map();
const accessToken = async (creds) => {
  const cached = tokenCache.get(creds.refreshToken);
  if (cached && cached.expiresAt > Date.now() + 60000) return cached.token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: creds.refreshToken, grant_type: 'refresh_token' })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`Google login failed: ${data.error_description || data.error || res.status}`);
  tokenCache.set(creds.refreshToken, { token: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 });
  return data.access_token;
};

const googleError = (data, status) => {
  const detail = data?.error?.details?.flatMap((d) => d.errors || []) || [];
  return (detail[0]?.message || data?.error?.message || `Google Ads error ${status}`).slice(0, 400);
};

const gads = async (creds, path, body, method = 'POST') => {
  const headers = {
    Authorization: `Bearer ${await accessToken(creds)}`,
    'developer-token': creds.developerToken,
    'Content-Type': 'application/json'
  };
  if (creds.loginCustomerId) headers['login-customer-id'] = creds.loginCustomerId;
  const url = path.startsWith('customers:') ? `${GOOGLE_ADS_API()}/${path}` : `${GOOGLE_ADS_API()}/customers/${creds.customerId}/${path}`;
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(googleError(data, res.status));
  return data;
};

const cut = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, '');
};
const ymd = (d) => new Date(new Date(d).getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
// Campaign start_date_time / end_date_time want "yyyy-MM-dd HH:mm:ss" in the
// customer's time zone (Google Ads API v23+ replaced the old date-only fields).
const ymdTime = (d, time) => `${ymd(d)} ${time}`;

const adText = (campaign, property) => {
  const locality = property.locality || property.city || 'Hyderabad';
  const bhks = [...new Set((property.floorPlanUnits || []).map((u) => String(u.bedrooms || '').replace(/\s*bhk/i, ' BHK').trim()).filter(Boolean))];
  const headlines = [...new Set([
    cut(campaign.headline || campaign.projectName, 30),
    cut(campaign.projectName, 30),
    cut(`Homes in ${locality}`, 30),
    bhks.length ? cut(`${bhks.slice(0, 2).join(' & ')} in ${locality}`, 30) : cut(`New Project ${locality}`, 30),
    'Book a Free Site Visit',
    'Verified on HomeFeet',
    cut(campaign.offer, 30)
  ].filter((h) => h && h.length >= 3))].slice(0, 10);
  while (headlines.length < 3) headlines.push(['Enquire Today', 'Get Project Details', 'Talk to the Builder'][headlines.length]);
  const descriptions = [...new Set([
    cut(campaign.description || campaign.primaryText, 90),
    cut(`${campaign.projectName} in ${locality}. Get price, floor plans and brochure.`, 90),
    'Share your number and get the brochure, price list and a site visit slot.'
  ].filter((d) => d && d.length >= 10))].slice(0, 4);
  const keywords = [...new Set([
    campaign.projectName,
    `flats in ${locality}`,
    `apartments in ${locality}`,
    `new projects in ${locality}`,
    ...bhks.slice(0, 3).map((b) => `${b.toLowerCase()} flats in ${locality}`)
  ].map((k) => cut(k, 80).toLowerCase()).filter(Boolean))];
  return { headlines, descriptions, keywords };
};

// Create and start the whole campaign. budgetShare: INR per day for Google.
const launchOnGoogle = async (creds, campaign, property, budgetShare) => {
  const cid = creds.customerId;
  const rn = (type, tempId) => `customers/${cid}/${type}/${tempId}`;
  const budgetRN = rn('campaignBudgets', -1);
  const campRN = rn('campaigns', -2);
  const groupRN = rn('adGroups', -3);
  const assetRN = rn('assets', -4);
  const name = `HomeFeet | ${campaign.projectName} | ${String(campaign._id).slice(-6)}`;
  const { headlines, descriptions, keywords } = adText(campaign, property);
  const start = campaign.startDate ? new Date(campaign.startDate) : new Date();
  const end = campaign.endDate ? new Date(campaign.endDate) : new Date(start.getTime() + campaign.days * 86400000);
  const loc = goodLocation(campaign, property) || {};
  const landing = campaign.landingUrl || SITE();

  const ops = [
    { campaignBudgetOperation: { create: { resourceName: budgetRN, name, amountMicros: String(Math.round(budgetShare * 1e6)), deliveryMethod: 'STANDARD', explicitlyShared: false } } },
    { campaignOperation: { create: {
      resourceName: campRN, name, status: 'PAUSED', advertisingChannelType: 'SEARCH', campaignBudget: budgetRN,
      targetSpend: {},
      networkSettings: { targetGoogleSearch: true, targetSearchNetwork: true, targetContentNetwork: false, targetPartnerSearchNetwork: false },
      startDateTime: ymdTime(start, '00:00:00'), endDateTime: ymdTime(end, '23:59:59'),
      containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING'
    } } },
    loc.lat && loc.lng
      ? { campaignCriterionOperation: { create: { campaign: campRN, proximity: {
        geoPoint: { latitudeInMicroDegrees: Math.round(loc.lat * 1e6), longitudeInMicroDegrees: Math.round(loc.lng * 1e6) },
        radius: Math.max(1, campaign.radiusKm || 15), radiusUnits: 'KILOMETERS'
      } } } }
      : { campaignCriterionOperation: { create: { campaign: campRN, location: { geoTargetConstant: 'geoTargetConstants/2356' } } } }, // India
    { adGroupOperation: { create: { resourceName: groupRN, name, campaign: campRN, status: 'ENABLED', type: 'SEARCH_STANDARD', cpcBidMicros: String(30 * 1e6) } } },
    ...keywords.map((text) => ({ adGroupCriterionOperation: { create: { adGroup: groupRN, status: 'ENABLED', keyword: { text, matchType: 'PHRASE' } } } })),
    { adGroupAdOperation: { create: { adGroup: groupRN, status: 'ENABLED', ad: {
      finalUrls: [landing],
      responsiveSearchAd: { headlines: headlines.map((text) => ({ text })), descriptions: descriptions.map((text) => ({ text })) }
    } } } },
    { assetOperation: { create: { resourceName: assetRN, leadFormAsset: {
      businessName: cut(env('GOOGLE_ADS_BUSINESS_NAME', 'HomeFeet'), 25),
      callToActionType: 'GET_QUOTE',
      callToActionDescription: cut('Get price and brochure', 30),
      headline: cut(campaign.headline || campaign.projectName, 30),
      description: cut(`Share your details to get the price list, brochure and a site visit slot for ${campaign.projectName}.`, 200),
      privacyPolicyUrl: privacyUrl(),
      fields: [{ inputType: 'FULL_NAME' }, { inputType: 'PHONE_NUMBER' }, { inputType: 'EMAIL' }],
      deliveryMethods: [{ webhook: {
        advertiserWebhookUrl: `${API_ORIGIN()}/api/ads/google/leads`,
        googleSecret: env('GOOGLE_LEAD_WEBHOOK_KEY'),
        payloadSchemaVersion: '3'
      } }]
    } } } },
    { campaignAssetOperation: { create: { campaign: campRN, asset: assetRN, fieldType: 'LEAD_FORM' } } }
  ];
  const data = await gads(creds, 'googleAds:mutate', { mutateOperations: ops });
  const results = data.mutateOperationResponses || [];
  const find = (key) => results.map((r) => r[key]?.resourceName).find(Boolean) || '';
  const campaignResource = find('campaignResult');
  const ids = {
    campaignId: campaignResource.split('/').pop(),
    adSetId: find('adGroupResult').split('/').pop(),
    formId: find('assetResult').split('/').pop(),
    extra: { customerId: cid }
  };
  await addObservationAudiences(creds, ids.adSetId, campaign); // best-effort, never throws
  await setGoogleStatus(creds, ids.campaignId, true);
  return ids;
};

// Curated real-estate audiences for Google (names resolved to ids at launch).
const CURATED_GOOGLE_INTERESTS = ['Real Estate', 'Residential Properties', 'Home Financing', 'Property Investment', 'Home Improvement'];
// Best-effort: attach interest audiences to the Search ad group as OBSERVATION
// (reporting/segmentation only - on Search, keywords drive delivery). Never throws,
// so a targeting problem can never stop a campaign from launching.
const addObservationAudiences = async (creds, adGroupId, campaign) => {
  try {
    const dt = campaign.detailedTargeting || {};
    if (!dt.mode || dt.mode === 'off' || !adGroupId) return;
    const names = (dt.mode === 'custom' ? (dt.interests || []).map((i) => i.name) : CURATED_GOOGLE_INTERESTS).filter(Boolean);
    if (!names.length) return;
    const likes = names.slice(0, 8).map((n) => `user_interest.name LIKE '%${String(n).replace(/[%'\\]/g, '')}%'`).join(' OR ');
    const data = await gads(creds, 'googleAds:search', { query: `SELECT user_interest.user_interest_id, user_interest.name FROM user_interest WHERE (${likes}) LIMIT 20` });
    const ids = [...new Set((data.results || []).map((r) => r.userInterest?.userInterestId).filter(Boolean))].slice(0, 10);
    if (!ids.length) return;
    const ag = `customers/${creds.customerId}/adGroups/${adGroupId}`;
    await gads(creds, 'googleAds:mutate', { mutateOperations: [
      // target_all: true keeps audiences as OBSERVATION (does not restrict delivery).
      { adGroupOperation: { update: { resourceName: ag, targetingSetting: { targetRestrictions: [{ targetingDimension: 'AUDIENCE', targetAll: true }] } }, updateMask: 'targeting_setting.target_restrictions' } },
      ...ids.map((id) => ({ adGroupCriterionOperation: { create: { adGroup: ag, status: 'ENABLED', userInterest: { userInterestCategory: `userInterests/${id}` } } } }))
    ] });
  } catch (err) {
    console.error('[google] observation audiences skipped:', err.message);
  }
};

const setGoogleStatus = (creds, campaignId, active) => gads(creds, 'googleAds:mutate', {
  mutateOperations: [{ campaignOperation: {
    update: { resourceName: `customers/${creds.customerId}/campaigns/${campaignId}`, status: active ? 'ENABLED' : 'PAUSED' },
    updateMask: 'status'
  } }]
});

// Continue the same campaign to a new end date and switch it back on.
const extendGoogleCampaign = (creds, campaignId, endDate) => gads(creds, 'googleAds:mutate', {
  mutateOperations: [{ campaignOperation: {
    update: { resourceName: `customers/${creds.customerId}/campaigns/${campaignId}`, endDateTime: ymdTime(endDate, '23:59:59'), status: 'ENABLED' },
    updateMask: 'end_date_time,status'
  } }]
});

const googleResults = async (creds, campaignId) => {
  const data = await gads(creds, 'googleAds:search', {
    query: `SELECT metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions FROM campaign WHERE campaign.id = ${Number(campaignId)}`
  });
  const m = (data.results || [])[0]?.metrics || {};
  return {
    spend: Math.round(Number(m.costMicros || 0) / 1e6),
    impressions: Number(m.impressions || 0),
    clicks: Number(m.clicks || 0),
    leads: Math.round(Number(m.conversions || 0))
  };
};

// Phase 3: the Google Ads accounts a connected builder can use.
const listAccessibleCustomers = async (creds) => {
  const data = await gads({ ...creds, customerId: '' }, 'customers:listAccessibleCustomers', null, 'GET');
  return (data.resourceNames || []).map((r) => r.split('/').pop());
};

// "Check Google Ads settings" (admin): logs in with Render's values and checks,
// step by step, what HomeFeet needs to launch Search lead ads.
// Each step: { label, status: 'ok' | 'warn' | 'fail' | 'skip', detail, fix }.
const googleDiagnostics = async (creds, { webhookKey = '' } = {}) => {
  const steps = [];
  const add = (label, status, detail = '', fix = '') => steps.push({ label, status, detail, fix });
  const dash = (id) => String(id || '').replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3');
  const missing = [['developerToken', 'GOOGLE_ADS_DEVELOPER_TOKEN'], ['clientId', 'GOOGLE_ADS_CLIENT_ID'], ['clientSecret', 'GOOGLE_ADS_CLIENT_SECRET'], ['refreshToken', 'GOOGLE_ADS_REFRESH_TOKEN'], ['customerId', 'GOOGLE_ADS_CUSTOMER_ID']]
    .filter(([k]) => !creds[k]).map(([, n]) => n);
  add('Settings in Render', missing.length ? 'fail' : 'ok', missing.length ? `Missing: ${missing.join(', ')}` : 'All Google Ads values are filled in.',
    missing.length ? 'Render → homefeet → Environment: add the missing values, Save, wait 3 minutes and check again.' : '');
  add('Lead webhook key', webhookKey ? 'ok' : 'fail', webhookKey ? 'GOOGLE_LEAD_WEBHOOK_KEY is set.' : 'GOOGLE_LEAD_WEBHOOK_KEY is not set: Google leads would be refused.',
    webhookKey ? '' : 'Add GOOGLE_LEAD_WEBHOOK_KEY (any long secret word) in Render.');
  const result = (account = null) => ({ ok: steps.every((x) => x.status !== 'fail'), steps, account });
  if (missing.some((n) => n !== 'GOOGLE_ADS_CUSTOMER_ID')) return result();

  // 1. Google login (client id / secret / refresh token).
  try {
    await accessToken(creds);
    add('Google login (client + refresh token)', 'ok', 'Google accepted the client id, secret and refresh token.');
  } catch (err) {
    const m = err.message;
    add('Google login (client + refresh token)', 'fail', m,
      /invalid_grant|expired|revoked|bad request/i.test(m) ? 'The refresh token is wrong, expired or was made with another client. Make a new one in OAuth Playground (with your own client id/secret) and set the OAuth app to "In production".'
        : /invalid_client|unauthorized_client/.test(m) ? 'GOOGLE_ADS_CLIENT_ID / GOOGLE_ADS_CLIENT_SECRET do not match. Copy them again from Google Cloud → Credentials, and make the refresh token with the same client.'
          : 'Check the client id, secret and refresh token.');
    return result();
  }

  // 2. Which accounts this Google login can open.
  let accessible = [];
  try {
    accessible = await listAccessibleCustomers(creds);
    add('Accounts this login can open', accessible.length ? 'ok' : 'fail', accessible.length ? accessible.map(dash).join(', ') : 'None.',
      accessible.length ? '' : 'Sign in to OAuth Playground with the Google user that has access to your Google Ads manager account, and make a new refresh token.');
  } catch (err) {
    const m = err.message;
    add('Developer token', 'fail', m, /developer token/i.test(m) ? 'Copy GOOGLE_ADS_DEVELOPER_TOKEN again from the manager account: Admin → API Center.' : 'Check the developer token and that the Google Ads API is enabled in Google Cloud.');
    return result();
  }
  if (!creds.customerId) return result();

  // 3. The manager account (login-customer-id).
  if (creds.loginCustomerId) {
    add('Manager account (GOOGLE_ADS_LOGIN_CUSTOMER_ID)', accessible.includes(creds.loginCustomerId) ? 'ok' : 'fail', dash(creds.loginCustomerId),
      accessible.includes(creds.loginCustomerId) ? '' : `This Google login can't open ${dash(creds.loginCustomerId)}. Use the manager account id it can open (${accessible.map(dash).join(', ')}), or make the refresh token with the manager account's Google user.`);
  } else if (!accessible.includes(creds.customerId)) {
    add('Manager account (GOOGLE_ADS_LOGIN_CUSTOMER_ID)', 'fail', 'Not set.', `Set GOOGLE_ADS_LOGIN_CUSTOMER_ID to your manager account id (one of: ${accessible.map(dash).join(', ')}).`);
  }

  // 4. The ad account itself (developer token level shows up here too).
  let account = null;
  try {
    const data = await gads(creds, 'googleAds:search', { query: 'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager, customer.test_account, customer.status FROM customer LIMIT 1' });
    const c = data.results?.[0]?.customer || {};
    account = { id: dash(c.id), name: c.descriptiveName || '', currency: c.currencyCode || '', timeZone: c.timeZone || '', manager: Boolean(c.manager), test: Boolean(c.testAccount), status: c.status || '' };
    if (account.manager) add('Ad account (GOOGLE_ADS_CUSTOMER_ID)', 'fail', `${account.name} ${account.id} is a manager account.`, 'GOOGLE_ADS_CUSTOMER_ID must be the normal ad account under the manager (the one with Campaigns and Billing), not the manager itself.');
    else if (account.status && account.status !== 'ENABLED') add('Ad account (GOOGLE_ADS_CUSTOMER_ID)', 'fail', `${account.name} ${account.id} is ${account.status}.`, 'Open the account in Google Ads and fix its status (billing / policy).');
    else add('Ad account (GOOGLE_ADS_CUSTOMER_ID)', 'ok', `${account.name || 'Ad account'} ${account.id} · ${account.currency} · ${account.timeZone}${account.test ? ' · TEST account' : ''}`);
    add('Developer token access', account.test ? 'warn' : 'ok', account.test ? 'Works with this test account only.' : 'Approved for real accounts (Basic or Standard access).',
      account.test ? 'Use a real ad account, and make sure the token has Basic access (manager account → Admin → API Center).' : '');
  } catch (err) {
    const m = err.message;
    if (/test accounts/i.test(m)) add('Developer token access', 'fail', 'The developer token is still in test mode, so it only works with test accounts.', 'Manager account → Admin → API Center → Apply for Basic access. Google usually replies by email within a few days.');
    else if (/permission|login-customer-id|not.*access/i.test(m)) add('Ad account (GOOGLE_ADS_CUSTOMER_ID)', 'fail', m, `The manager account can't open ${dash(creds.customerId)}. Link it: manager account → Admin → Sub-account settings → + → Link existing account, then accept the request in the ad account (Admin → Access and security → Managers).`);
    else add('Ad account (GOOGLE_ADS_CUSTOMER_ID)', 'fail', m, 'Check GOOGLE_ADS_CUSTOMER_ID (10 digits, the ad account under the manager).');
    return result();
  }

  // 5. Billing on the ad account.
  try {
    const data = await gads(creds, 'googleAds:search', { query: "SELECT billing_setup.id, billing_setup.status FROM billing_setup WHERE billing_setup.status IN ('APPROVED', 'PENDING')" });
    const list = (data.results || []).map((r) => r.billingSetup?.status);
    if (list.includes('APPROVED')) add('Billing', 'ok', 'A payment method is set up and approved.');
    else if (list.includes('PENDING')) add('Billing', 'warn', 'Billing is waiting for Google\'s approval.', 'Ads start once Google approves the payment method.');
    else add('Billing', 'fail', 'No payment method on the ad account.', 'Open the ad account in Google Ads → Billing → add a payment method. Without it Google does not show the ads.');
  } catch (err) {
    add('Billing', 'warn', `Could not read billing: ${err.message}`, 'Check Billing in the ad account by hand.');
  }

  // 6. What is already in the account (shows the API can read campaigns).
  try {
    const data = await gads(creds, 'googleAds:search', { query: "SELECT campaign.id FROM campaign WHERE campaign.status != 'REMOVED'" });
    add('Read campaigns', 'ok', `${(data.results || []).length} campaign(s) in the account.`);
  } catch (err) {
    add('Read campaigns', 'fail', err.message, 'The API could not read campaigns in the ad account.');
  }
  add('Lead forms', 'skip', 'Google allows lead forms only for accounts with a good policy history (sometimes enough past spend). This is checked on the first launch.',
    'If the first launch says lead forms are not allowed, contact Google Ads support to enable lead form assets on the account.');
  return result(account);
};

module.exports = { launchOnGoogle, setGoogleStatus, extendGoogleCampaign, googleResults, listAccessibleCustomers, adText, accessToken, googleDiagnostics };
