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
      startDate: ymd(start), endDate: ymd(end),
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
  await setGoogleStatus(creds, ids.campaignId, true);
  return ids;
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
    update: { resourceName: `customers/${creds.customerId}/campaigns/${campaignId}`, endDate: ymd(endDate), status: 'ENABLED' },
    updateMask: 'endDate,status'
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

module.exports = { launchOnGoogle, setGoogleStatus, extendGoogleCampaign, googleResults, listAccessibleCustomers, adText, accessToken };
