// AI calling with a Sarvam voice agent.
//
// New Marketing Leads of builders with AI calling switched on (and minutes
// left) get a phone call from the AI within minutes, only between the
// builder's calling hours (IST). Not answered -> tried again (max 3). The
// result comes back on our webhook and updates the lead:
//   site_visit      -> stage Site Visit + visit date; a telecaller calls to
//                      confirm the timing the evening before (or early that day)
//   interested /
//   callback        -> stage Contacted + follow-up date
//   not_interested  -> stage Not Interested
//   wants_human /
//   unknown / not reached -> "Telecaller to call": follow-up today, telecaller
//
// The Sarvam agent (built in Sarvam's dashboard) receives these variables:
//   customer_name, project_name, project_location, project_facts, builder_name, language
// and must set these at the end of the call:
//   outcome (site_visit | interested | callback | not_interested | wants_human),
//   visit_date (YYYY-MM-DD), callback_date (YYYY-MM-DD), bhk, budget, summary
const { placeName } = require('./placeName');
const AiCall = require('../models/AiCall');
const AiCallSettings = require('../models/AiCallSettings');
const MarketingLead = require('../models/MarketingLead');
const Property = require('../models/Property');
const User = require('../models/User');

// Trimmed, and without quotes pasted around the value by mistake.
const env = (key, fallback = '') => String(process.env[key] ?? fallback).trim().replace(/^["'`]+|["'`]+$/g, '').trim();
const IST_MS = 5.5 * 3600 * 1000;
const LANGUAGES = ['Telugu', 'English', 'Hindi'];
const OUTCOMES = ['site_visit', 'interested', 'callback', 'not_interested', 'wants_human'];

const sarvam = () => ({
  apiKey: env('SARVAM_API_KEY'),
  orgId: env('SARVAM_ORG_ID'),
  workspaceId: env('SARVAM_WORKSPACE_ID'),
  appId: env('SARVAM_APP_ID'),
  appVersion: Number(env('SARVAM_APP_VERSION', '1')) || 1,
  connectionId: env('SARVAM_CONNECTION_ID'),
  agentPhone: env('SARVAM_AGENT_PHONE'),
  concurrency: Math.max(1, Number(env('SARVAM_CONCURRENCY', '4')) || 4)
});
const API_ORIGIN = () => env('API_PUBLIC_ORIGIN', 'https://homefeet.onrender.com').replace(/\/$/, '');
const webhookKey = () => env('AI_CALLS_WEBHOOK_KEY');
const webhookUrl = () => `${API_ORIGIN()}/api/ai-calls/webhook?key=${encodeURIComponent(webhookKey())}`;

// What is still missing on the server for AI calls.
const missingConfig = () => {
  const s = sarvam();
  return [
    ['SARVAM_API_KEY', s.apiKey], ['SARVAM_ORG_ID', s.orgId], ['SARVAM_WORKSPACE_ID', s.workspaceId],
    ['SARVAM_APP_ID', s.appId], ['SARVAM_CONNECTION_ID', s.connectionId], ['SARVAM_AGENT_PHONE', s.agentPhone],
    ['AI_CALLS_WEBHOOK_KEY', webhookKey()]
  ].filter(([, v]) => !v).map(([k]) => k);
};
const isReady = () => missingConfig().length === 0;

// "+91 98666 77191", "919866677191", "9866677191" -> "+919866677191"
const toE164 = (phone) => {
  const d = String(phone || '').replace(/\D/g, '');
  const last10 = d.slice(-10);
  return /^[6-9]\d{9}$/.test(last10) ? `+91${last10}` : '';
};

const istHour = (t) => new Date(t.getTime() + IST_MS).getUTCHours();
const inHours = (t, s) => { const h = istHour(t); return h >= s.startHour && h < s.endHour; };
// IST hour:minute on the IST day of t, as a Date.
const atIst = (t, hour, minute = 0) => {
  const d = new Date(t.getTime() + IST_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, minute) - IST_MS);
};
// Earliest calling time at or after t.
const nextCallingTime = (t, s) => {
  if (inHours(t, s)) return t;
  const startToday = atIst(t, s.startHour, 15);
  return t < startToday ? startToday : new Date(startToday.getTime() + 24 * 3600 * 1000);
};
// Retry plan (up to 5 tries), at different times of day:
//   try 1 at once -> try 2 two hours later -> try 3 next morning (day 2)
//   -> try 4 next evening (day 3) -> try 5 two days later, morning (day 5).
const DAY_MS = 24 * 3600 * 1000;
const eveningHour = (s) => Math.max(s.startHour, Math.min(18, s.endHour - 1));
const retryTime = (attempts, now, s) => {
  let t;
  if (attempts <= 1) t = new Date(now.getTime() + 2 * 3600 * 1000);
  else if (attempts === 2) t = new Date(atIst(now, s.startHour, 30).getTime() + DAY_MS);
  else if (attempts === 3) t = new Date(atIst(now, eveningHour(s), 30).getTime() + DAY_MS);
  else t = new Date(atIst(now, attempts % 2 === 0 ? s.startHour : eveningHour(s), 30).getTime() + 2 * DAY_MS);
  return nextCallingTime(t, s);
};

// Facts the AI may tell the customer (from the listing).
// What the homes are, for "4 BHK villas" (not just "4 BHK homes").
const HOME_KIND = {
  villa: 'villas', apartment: 'apartments', 'high-rise': 'apartments (high-rise)', 'gated-community': 'homes in a gated community',
  standalone: 'apartments (standalone building)', 'group-house': 'group houses', 'residential-house': 'independent houses',
  'farm-house': 'farm houses', plotted: 'plots'
};
// Say units in words so the voice reads them right.
const spokenUnit = (u) => {
  const s = String(u || '').toLowerCase();
  if (/yard|yd/.test(s)) return 'square yards';
  if (/acre/.test(s)) return 'acres';
  if (/guntha|gunta/.test(s)) return 'guntas';
  if (/met/.test(s)) return 'square metres';
  if (/ft|feet|sft/.test(s)) return 'square feet';
  return s;
};
// Nearby areas callers know, for "where is it exactly?" (matched on locality / city).
const NEARBY_AREAS = [
  [/tur?ka?y?am?jal/i, 'Turkayamjal is close to BN Reddy Nagar, in the Hastinapuram direction. If the customer asks where it is, say it is near BN Reddy Nagar, towards Hastinapuram']
];
// Exact spot for projects whose listing has no specific Landmark / Street yet
// (the listing's own landmark wins once it is filled in).
const PROJECT_SPOTS = [
  [/vaarahi\s*heights/i, /tur?ka?y?am?jal/i, 'Near Tulip Garden, West Suraj Nagar, Raghavendra Colony - 200 metres from Sagar Main Road, straight road from the main road']
];
const projectFacts = (p) => {
  if (!p) return '';
  const parts = [];
  const kind = HOME_KIND[p.developmentType] || '';
  if (p.bedrooms || kind) parts.push(`${[p.bedrooms, kind || 'homes'].filter(Boolean).join(' ')}`);
  // "Where is it exactly?" -> well-known nearby areas for the locality.
  const near = NEARBY_AREAS.find(([re]) => re.test(`${p.locality || ''} ${p.city || ''}`));
  if (near) parts.push(`where it is: ${near[1]}`);
  // Exact spot from the listing's "Landmark / Street" and address (skip if it only repeats the area).
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const spot = [p.landmark, p.address].map((x) => String(x || '').trim())
    .filter((x, i, arr) => x && !same(x, p.locality) && !same(x, p.city) && arr.findIndex((y) => same(y, x)) === i);
  if (!spot.length) {
    const known = PROJECT_SPOTS.find(([name, area]) => name.test(p.projectName || '') && area.test(p.locality || ''));
    if (known) spot.push(known[2]);
  }
  if (spot.length) parts.push(`exact location (tell the customer when they ask for directions or the exact place): ${spot.join(', ').slice(0, 300)}`);
  // "Is it standalone, high-rise or gated community?" -> one clear answer.
  if (p.developmentType === 'standalone') {
    parts.push('project type: standalone apartment building. If the customer asks whether it is a standalone, high-rise or gated community project, answer: "It is a standalone apartment with good amenities" and then name a few of the amenities below');
  }
  // Home size (flat / villa built-up) is always in square feet. areaUnit is
  // the unit of the LAND area (totalArea), never of the home size.
  const size = p.flatSizeMin && p.flatSizeMax ? `${p.flatSizeMin} to ${p.flatSizeMax}` : p.flatSize;
  if (size) parts.push(`home size ${size} square feet built-up area (square FEET, not square yards)`);
  if (p.totalArea && p.areaUnit) parts.push(`${p.developmentType === 'plotted' ? 'plot / land' : 'total project land'} ${p.totalArea} ${Number(p.totalArea) === 1 ? spokenUnit(p.areaUnit).replace(/s$/, '') : spokenUnit(p.areaUnit)}`);
  if (p.totalBudget) parts.push(`price ${spokenPrice(p.totalBudget)}${p.totalBudgetOnwards ? ' onwards' : ''}`);
  else if (p.priceRange) parts.push(`price ${p.priceRange}`);
  if (p.squareFeetPrice) parts.push(`Rs ${p.squareFeetPrice} per square foot`);
  // Building: floors and units ("how many floors?").
  const building = [p.totalFloors && `${p.totalFloors} floors`, p.projectTotalUnits && `${p.projectTotalUnits} units in total`].filter(Boolean);
  if (building.length) parts.push(`building: ${building.join(', ')}`);
  // Every flat type with size, price and facing ("what units are available?").
  const types = unitTypes(p.floorPlanUnits, FLAT_TYPES.includes(p.developmentType));
  if (types) parts.push(`unit types available: ${types}`);
  if (p.flatFacing || p.facing) parts.push(`facing: ${p.flatFacing || p.facing}`);
  const baths = Object.entries(p.bhkBathrooms || {}).filter(([, v]) => v).map(([k, v]) => `${k} has ${v} bathrooms`);
  if (baths.length) parts.push(baths.join(', '));
  if (p.floorToFloorHeight) parts.push(`ceiling height ${p.floorToFloorHeight} feet`);
  if (p.possessionStatus) parts.push(`possession: ${p.possessionStatus}${p.possessionDate ? ` (${p.possessionDate})` : ''}`);
  if (p.reraId) parts.push(`RERA ${p.reraId}`);
  const amen = (p.selectedAmenities || []).slice(0, 10);
  if (amen.length) parts.push(`amenities: ${amen.join(', ')}`);
  if (p.projectHighlights) parts.push(`highlights: ${String(p.projectHighlights).slice(0, 400)}`);
  if (p.localityHighlights) parts.push(`location: ${String(p.localityHighlights).slice(0, 250)}`);
  return parts.join('; ').slice(0, 2500);
};

// "2BHK: 1150 or 1220 square feet, East or West facing, Rs 65 L to 70 L | 3BHK: ..."
// One line per BHK type from the floor plans, in a stable order (2, 2.5, 3 ...).
const FLAT_TYPES = ['apartment', 'standalone', 'high-rise', 'gated-community', 'group-house', 'newly-launched'];
// 8500000 -> "85 lakh", 12500000 -> "1.25 crore"; text like "85 L" stays as is.
const spokenPrice = (v) => {
  const s = String(v || '').trim();
  if (!/^\d+(\.\d+)?$/.test(s.replace(/,/g, ''))) return s;
  const n = Number(s.replace(/,/g, ''));
  if (n >= 1e7) return `${+(n / 1e7).toFixed(2)} crore`;
  if (n >= 1e5) return `${+(n / 1e5).toFixed(2)} lakh`;
  return `Rs ${n.toLocaleString('en-IN')}`;
};
function unitTypes(units, isFlat = false) {
  const byBhk = new Map();
  for (const u of units || []) {
    const bhk = String(u.bedrooms || '').trim();
    if (!bhk) continue;
    const g = byBhk.get(bhk) || { sizes: new Set(), facings: new Set(), prices: [], plots: new Set() };
    if (u.size) g.sizes.add(String(u.size).replace(/\s*(sq\.?\s*ft\.?|sft|square feet)\s*$/i, '').trim());
    for (const f of String(u.unitFacing || '').split(/[,/]| and /i).map((x) => x.trim()).filter(Boolean)) g.facings.add(f);
    if (u.price) g.prices.push({ text: spokenPrice(u.price), n: Number(String(u.price).replace(/,/g, '')) || 0 });
    if (u.plotSizeSqYd) g.plots.add(String(u.plotSizeSqYd).trim());
    byBhk.set(bhk, g);
  }
  const num = (s) => parseFloat(String(s).replace(/[^\d.]/g, '')) || 0;
  return [...byBhk.entries()].sort((a, b) => num(a[0]) - num(b[0])).map(([bhk, g]) => {
    const sizes = [...g.sizes].sort((a, b) => num(a) - num(b));
    const bits = [
      sizes.length && `${sizes.join(' or ')} square feet`,
      // Flats: UDS (undivided share of land); villas / houses: plot area.
      g.plots.size && (isFlat ? `UDS (undivided share of land) ${[...g.plots].join(' or ')} square yards` : `on ${[...g.plots].join(' or ')} square yards plot`),
      g.facings.size && `${[...g.facings].join(' or ')} facing`,
      g.prices.length && (() => {
        const ps = [...g.prices].sort((a, b) => a.n - b.n);
        return `price ${ps[0].text === ps[ps.length - 1].text ? ps[0].text : `${ps[0].text} to ${ps[ps.length - 1].text}`}`;
      })()
    ].filter(Boolean);
    return `${bhk}${bits.length ? `: ${bits.join(', ')}` : ''}`;
  }).join(' | ');
}

const builderNameOf = async (userId) => {
  const u = await User.findById(userId).select('firstName lastName builderCompanyName').lean().catch(() => null);
  return u?.builderCompanyName || [u?.firstName, u?.lastName].filter(Boolean).join(' ') || '';
};

const pushActivity = (text) => ({ $push: { activity: { $each: [{ at: new Date(), by: 'AI call', text }], $slice: -50 } } });

// Text the AI reads out: no links. "https://www.homefeet.in/..." -> "HomeFeet dot in";
// other web links / emails-like URLs are dropped (the AI would read "h t t p s").
const speakable = (text) => String(text ?? '')
  .replace(/\b(?:https?\s*(?::\/\/|\.)\s*)?(?:www\s*\.\s*)?homefeet\.in\b(?:\/[^\s,;)]*)?/gi, 'HomeFeet dot in')
  .replace(/\bhttps?:\/\/[^\s,;)]+/gi, '')
  .replace(/\bwww\.[^\s,;)]+/gi, '')
  // The voice reads "/" as "over" (Sir/Madam -> "Sir over Madam"): say "or".
  .replace(/([A-Za-z\u0900-\u0D7F])\s*\/\s*(?=[A-Za-z0-9\u0900-\u0D7F])/g, '$1 or ')
  .replace(/\s+\/\s+/g, ' or ')
  .replace(/[ \t]{2,}/g, ' ');
const speakableVars = (vars) => Object.fromEntries(Object.entries(vars || {}).map(([k, v]) => [k, typeof v === 'string' ? speakable(v) : v]));

// Sarvam's reason for refusing a request, readable.
const sarvamError = (data, raw) => {
  const d = data?.detail ?? data?.error ?? data?.message ?? data?.errors;
  if (Array.isArray(d)) {
    return d.map((e) => (typeof e === 'string' ? e : `${(e.loc || []).filter((x) => x !== 'body').join('.')}${e.loc ? ': ' : ''}${e.msg || e.message || JSON.stringify(e)}`)).join('; ');
  }
  if (d && typeof d === 'object') return d.message || d.msg || JSON.stringify(d);
  if (d) return String(d);
  return String(raw || 'no details').replace(/\s+/g, ' ').slice(0, 300);
};

const outboundsUrl = (s) => `https://apps.sarvam.ai/api/outbounds/v1/orgs/${encodeURIComponent(s.orgId)}/workspaces/${encodeURIComponent(s.workspaceId)}/outbounds`;

// Admin "Test setup": call the admin's own number with simpler and simpler
// requests until Sarvam accepts one, to find which part it refuses.
// opts (intro agent): { appId, appVersion, versionEnv, appIdEnv, vars, metadata, missing }
const testSetup = async (toPhone, language = 'Telugu', opts = {}) => {
  const s = { ...sarvam(), ...(opts.appId ? { appId: opts.appId, appVersion: opts.appVersion } : {}) };
  const missing = opts.missing || missingConfig();
  if (missing.length) return { ok: false, results: [], message: `Missing on Render: ${missing.join(', ')}` };
  const phone = toE164(toPhone);
  if (!phone) return { ok: false, results: [], message: 'Enter a valid 10-digit Indian mobile number' };
  const vars = speakableVars(opts.vars || {
    customer_name: 'Test', project_name: 'Test Project', project_location: 'Hyderabad',
    project_facts: '3 BHK homes; price 1 Cr onwards', builder_name: 'HomeFeet', language
  });
  const app = (extra = {}, agentPhone = s.agentPhone) => ({
    app_id: s.appId, app_version: s.appVersion,
    connection_config: { connection_id: s.connectionId, agent_phone_number: agentPhone }, ...extra
  });
  const noPlus = (p) => String(p).replace(/^\+/, '');
  const variants = [
    ['Full request (as used for real calls)', { app_config: app({ agent_variables: vars, app_overrides: { initial_language_name: language } }), user_config: { user_phone_number: phone }, webhook_config: { url: webhookUrl(), metadata: opts.metadata || { test: true } } }],
    ['Without the language setting', { app_config: app({ agent_variables: vars }), user_config: { user_phone_number: phone }, webhook_config: { url: webhookUrl(), metadata: { test: true } } }],
    ['Without the agent variables', { app_config: app(), user_config: { user_phone_number: phone }, webhook_config: { url: webhookUrl(), metadata: { test: true } } }],
    ['Without the webhook', { app_config: app(), user_config: { user_phone_number: phone } }],
    ['Phone numbers without +', { app_config: app({}, noPlus(s.agentPhone)), user_config: { user_phone_number: noPlus(phone) } }],
    ['Customer number as 10 digits', { app_config: app(), user_config: { user_phone_number: phone.slice(-10) } }]
  ];
  const versionEnv = opts.versionEnv || 'SARVAM_APP_VERSION';
  const rawVersion = env(versionEnv, '1');
  const using = {
    SARVAM_ORG_ID: s.orgId, SARVAM_WORKSPACE_ID: s.workspaceId, [opts.appIdEnv || 'SARVAM_APP_ID']: s.appId,
    [versionEnv]: `${s.appVersion}${String(s.appVersion) !== rawVersion ? ` (Render has "${rawVersion}" - must be a plain number)` : ''}`,
    SARVAM_CONNECTION_ID: s.connectionId, SARVAM_AGENT_PHONE: s.agentPhone,
    SARVAM_API_KEY: s.apiKey ? `${s.apiKey.slice(0, 4)}…${s.apiKey.slice(-3)} (${s.apiKey.length} characters)` : ''
  };
  const results = [];
  for (const [label, body] of variants) {
    try {
      const res = await fetch(outboundsUrl(s), { method: 'POST', headers: { 'X-API-Key': s.apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const raw = await res.text().catch(() => '');
      let data = {};
      try { data = JSON.parse(raw); } catch { /* not JSON */ }
      if (res.ok && data.attempt_id) {
        results.push({ label, ok: true, detail: `Accepted - your phone should ring (attempt ${data.attempt_id})` });
        return { ok: true, attemptId: String(data.attempt_id), fullRequest: label === variants[0][0], using, results, message: label === variants[0][0] ? 'Setup is correct.' : `Sarvam accepted only: "${label}". The step before it shows what Sarvam refuses.` };
      }
      results.push({ label, ok: false, detail: `HTTP ${res.status}: ${sarvamError(data, raw)}`.slice(0, 400) });
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        return { ok: false, using, results, message: res.status === 404 ? 'Org ID, Workspace ID or App ID is wrong (not found).' : 'The API key is wrong or has no access to this workspace.' };
      }
    } catch (err) {
      results.push({ label, ok: false, detail: err.message });
    }
  }
  return { ok: false, using, results, message: `Sarvam refused every version. Check the App ID, the App version (is that version published in Sarvam?), and that the agent phone number / connection is attached to this agent.` };
};

// Ask Sarvam to call. Returns the AiCall document.
const placeCall = async ({ lead, settings, property, requestedBy = 'Auto', now = new Date() }) => {
  const s = sarvam();
  const phone = toE164(lead.phone);
  const language = settings.defaultLanguage || 'Telugu';
  const call = await AiCall.create({
    leadId: String(lead._id), propertyId: lead.propertyId, builderUserId: settings.builderUserId,
    attemptNo: lead.aiCall?.attempts || 1, requestedBy, language, phone, startedAt: now
  });
  const body = {
    app_config: {
      app_id: s.appId,
      app_version: s.appVersion,
      connection_config: { connection_id: s.connectionId, agent_phone_number: s.agentPhone },
      agent_variables: speakableVars({
        customer_name: lead.name || '',
        project_name: property?.projectName || '',
        project_location: placeName(property?.locality, property?.city),
        project_facts: projectFacts(property),
        builder_name: await builderNameOf(settings.builderUserId),
        language
      }),
      app_overrides: { initial_language_name: language }
    },
    user_config: { user_phone_number: phone },
    webhook_config: { url: webhookUrl(), metadata: { callId: String(call._id), leadId: String(lead._id) } }
  };
  try {
    const res = await fetch(outboundsUrl(s), {
      method: 'POST',
      headers: { 'X-API-Key': s.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const raw = await res.text().catch(() => '');
    let data = {};
    try { data = JSON.parse(raw); } catch { /* not JSON */ }
    if (!res.ok || !data.attempt_id) throw new Error(`HTTP ${res.status}: ${sarvamError(data, raw)}`.slice(0, 500));
    call.attemptId = String(data.attempt_id);
    await call.save();
  } catch (err) {
    call.status = 'failed';
    call.failureReason = `Could not start the call: ${err.message}`.slice(0, 500);
    call.endedAt = new Date();
    await call.save();
    await AiCallSettings.updateOne({ builderUserId: settings.builderUserId }, { $set: { lastError: call.failureReason } });
    await afterNotConnected(lead._id, call, settings, now);
  }
  return call;
};

// Not answered / busy / failed: try again later, or hand to a telecaller.
const afterNotConnected = async (leadId, call, settings, now = new Date()) => {
  const lead = await MarketingLead.findById(leadId);
  if (!lead) return;
  const attempts = lead.aiCall?.attempts || call.attemptNo;
  const dnd = /NDNC|DND/i.test(call.failureReason || '');
  const label = { no_answer: 'not answered', busy: 'busy', failed: 'failed' }[call.status] || call.status;
  if (!dnd && attempts < (settings.maxAttempts || 5)) {
    const next = retryTime(attempts, now, settings);
    lead.set({ 'aiCall.state': 'retry', 'aiCall.lastStatus': call.status, 'aiCall.nextAttemptAt': next });
    await lead.save();
    const when = next.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
    await MarketingLead.updateOne({ _id: lead._id }, pushActivity(`AI call ${attempts} ${label}; will try again on ${when}`));
    return;
  }
  await handToHuman(lead, dnd ? 'Number is on DND, AI cannot call it' : `AI could not reach the customer (${attempts} tries)`);
};

// "Telecaller to call": follow-up today, telecaller (round-robin if nobody yet).
const handToHuman = async (lead, reason) => {
  const fresh = (await MarketingLead.findById(lead._id)) || lead;
  fresh.set({ 'aiCall.state': 'done', 'aiCall.needsHuman': true, 'aiCall.reason': reason, 'aiCall.nextAttemptAt': null });
  if (!fresh.nextFollowUpAt || fresh.nextFollowUpAt > new Date()) fresh.nextFollowUpAt = new Date();
  fresh.activity = [...(fresh.activity || []), { at: new Date(), by: 'AI call', text: `Telecaller to call: ${reason}` }].slice(-50);
  await fresh.save();
  if (!fresh.assignedTo) await require('./teamFlow').assignToTelecaller(fresh._id, fresh.propertyId, 'after AI call').catch(() => '');
};

const validDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? new Date(`${v}T11:00:00+05:30`) : null);
const fmtDur = (sec) => { const t = Math.round(Number(sec) || 0); return `${Math.floor(t / 60)}m ${String(t % 60).padStart(2, '0')}s`; };

// Sarvam's webhook after a call attempt.
const handleWebhook = async (payload) => {
  const attemptId = String(payload?.attempt_id || '');
  const callId = payload?.webhook_config?.metadata?.callId;
  const call = (attemptId && await AiCall.findOne({ attemptId })) || (callId && await AiCall.findById(callId).catch(() => null));
  if (!call) return { ok: false, reason: 'unknown call' };
  if (call.status !== 'calling') return { ok: true, duplicate: true };
  const settings = call.kind === 'outreach' ? null : await AiCallSettings.findOne({ builderUserId: call.builderUserId });
  const status = ['connected', 'no_answer', 'busy', 'failed'].includes(payload.status) ? payload.status : 'failed';
  call.status = status;
  call.attemptId = call.attemptId || attemptId;
  call.endedAt = new Date();
  call.failureReason = String(payload.failure_reason || '').slice(0, 300);
  call.interactionId = String(payload.interaction_id || '');
  call.duration = Number(payload.duration) || 0;
  call.variables = payload.final_agent_variables || null;
  call.transcript = (payload.interaction_transcript || []).map((t) => ({ role: t.role, text: t.en_text || t.text || '' })).slice(0, 300);
  if (call.kind === 'outreach') return require('./aiOutreach').finishCall(call, status);

  if (status !== 'connected') {
    await call.save();
    if (settings) await afterNotConnected(call.leadId, call, settings);
    return { ok: true };
  }

  // Connected: bill minutes, read the agent's answers, update the lead.
  call.minutes = Math.max(1, Math.ceil(call.duration / 60));
  const v = call.variables || {};
  const outcome = String(v.outcome || v.disposition || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  call.outcome = OUTCOMES.includes(outcome) ? outcome : 'unknown';
  call.summary = String(v.summary || v.call_summary || '').slice(0, 600);
  await call.save();
  if (settings) {
    await AiCallSettings.updateOne({ _id: settings._id }, { $inc: { minutesBalance: -call.minutes, minutesUsed: call.minutes }, $set: { lastError: '' } });
  }

  const lead = await MarketingLead.findById(call.leadId);
  if (!lead) return { ok: true };
  const extras = [v.bhk && `BHK: ${v.bhk}`, v.budget && `Budget: ${v.budget}`].filter(Boolean).join(', ');
  const noteText = `🤖 AI call (${call.language}, ${fmtDur(call.duration)}): ${call.summary || 'no summary'}${extras ? ` · ${extras}` : ''}`;
  lead.notes.push({ text: noteText.slice(0, 1000), createdBy: 'AI call' });
  lead.set({ 'aiCall.state': 'done', 'aiCall.lastStatus': 'connected', 'aiCall.outcome': call.outcome, 'aiCall.summary': call.summary, 'aiCall.nextAttemptAt': null, 'aiCall.needsHuman': false, 'aiCall.reason': '' });
  const log = (text) => { lead.activity = [...(lead.activity || []), { at: new Date(), by: 'AI call', text }].slice(-50); };

  if (call.outcome === 'site_visit') {
    // A telecaller (not the AI) calls to confirm the timing and clear doubts:
    // the evening before the visit, or early on the visit day.
    const { confirmCallTime, fmtWhen } = require('./visitConfirm');
    const visit = validDate(v.visit_date);
    lead.crmStage = 'site_visit';
    lead.visitAt = visit;
    lead.nextFollowUpAt = visit ? confirmCallTime(visit) : new Date();
    log(`Site visit booked${v.visit_date ? ` for ${v.visit_date}` : ''}`);
    log(visit ? `Telecaller to call on ${fmtWhen(lead.nextFollowUpAt)} to confirm the visit timing` : 'Visit date not fixed: telecaller to call and fix the date');
    await lead.save();
    if (!lead.assignedTo) await require('./teamFlow').assignToTelecaller(lead._id, lead.propertyId, 'confirm site visit').catch(() => '');
  } else if (call.outcome === 'interested' || call.outcome === 'callback') {
    lead.crmStage = 'contacted';
    lead.nextFollowUpAt = validDate(v.callback_date) || validDate(v.visit_date) || new Date(Date.now() + 24 * 3600 * 1000);
    log(call.outcome === 'callback' ? 'Asked for a call back' : 'Interested');
    await lead.save();
    if (!lead.assignedTo) await require('./teamFlow').assignToTelecaller(lead._id, lead.propertyId, 'after AI call').catch(() => '');
  } else if (call.outcome === 'not_interested') {
    lead.crmStage = 'lost';
    log('Not interested');
    await lead.save();
  } else {
    await lead.save();
    await handToHuman(lead, call.outcome === 'wants_human' ? 'Customer wants to talk to a person' : 'AI call result unclear, please call');
  }
  // Mirror stage + notes into the project's Google Sheet.
  const property = await Property.findById(lead.propertyId).select('+marketingSheetScriptUrl').catch(() => null);
  if (property) await require('./sheetWriteBack').writeBackLead(await MarketingLead.findById(lead._id), property).catch(() => {});
  return { ok: true };
};

// Builder's projects.
const projectIdsOf = async (builderUserId) => {
  const u = await User.findById(builderUserId).select('phone').lean().catch(() => null);
  const match = [{ userId: String(builderUserId) }];
  if (u?.phone) match.push({ phone: u.phone });
  return (await Property.find({ $or: match }).select('_id').lean()).map((p) => String(p._id));
};

// Which calls an account sees: the ones it made, plus every call on the
// projects it owns now (a project may have been moved from another account).
const callsFilterFor = async (builderUserId) => {
  const projectIds = await projectIdsOf(builderUserId);
  return { $or: [{ builderUserId: String(builderUserId) }, ...(projectIds.length ? [{ propertyId: { $in: projectIds } }] : [])] };
};

// Projects moved from one account to another: AI calling (settings, minutes,
// history, online purchases) follows, once the old account owns no project.
// If the new account already has AI calling, minutes and top-ups are added.
const moveAiCalling = async (fromUserId, toUserId) => {
  const from = String(fromUserId || ''), to = String(toUserId || '');
  if (!from || !to || from === to) return '';
  const src = await AiCallSettings.findOne({ builderUserId: from }).lean();
  if (!src) return '';
  // Owned by account id only: during a mobile takeover both accounts briefly share the number.
  if (await Property.exists({ userId: from })) return 'AI calling stays with the old account (it still has other projects).';
  const AiMinutePurchase = require('../models/AiMinutePurchase');
  const dst = await AiCallSettings.findOne({ builderUserId: to }).lean();
  if (!dst) {
    await AiCallSettings.updateOne({ _id: src._id }, { $set: { builderUserId: to } });
  } else {
    await AiCallSettings.updateOne({ _id: dst._id }, {
      $inc: { minutesBalance: src.minutesBalance || 0, minutesUsed: src.minutesUsed || 0 },
      $push: { topUps: { $each: src.topUps || [] } },
      $set: { enabled: Boolean(dst.enabled || src.enabled), enabledAt: dst.enabledAt || src.enabledAt || null, pricePerMinute: dst.pricePerMinute || src.pricePerMinute || 0 }
    });
    await AiCallSettings.deleteOne({ _id: src._id });
  }
  await AiCall.updateMany({ builderUserId: from }, { $set: { builderUserId: to } });
  await AiMinutePurchase.updateMany({ builderUserId: from }, { $set: { builderUserId: to } });
  return `AI calling (${src.minutesBalance || 0} minutes left, call history) moved too.`;
};

const activeSettings = (s) => s && s.enabled && !s.paused && s.minutesBalance > 0;

// Call one lead now (button), if allowed.
const callLeadNow = async (lead, requestedBy) => {
  if (!isReady()) throw Object.assign(new Error('AI calling is not set up on the server yet'), { status: 503 });
  const { builderIdOfProperty } = require('./teamFlow');
  const builderUserId = await builderIdOfProperty(lead.propertyId);
  const settings = await AiCallSettings.findOne({ builderUserId });
  if (!settings?.enabled) throw Object.assign(new Error('AI calling is not active for this builder. Contact HomeFeet to activate it.'), { status: 403 });
  if (settings.paused) throw Object.assign(new Error('AI calling is paused'), { status: 409 });
  if (settings.minutesBalance <= 0) throw Object.assign(new Error('No AI calling minutes left. Contact HomeFeet to add minutes.'), { status: 402 });
  if (!inHours(new Date(), settings)) throw Object.assign(new Error(`AI calls only between ${settings.startHour}:00 and ${settings.endHour}:00`), { status: 409 });
  if (!toE164(lead.phone)) throw Object.assign(new Error('This lead has no valid Indian mobile number'), { status: 400 });
  const claimed = await MarketingLead.findOneAndUpdate(
    { _id: lead._id, 'aiCall.state': { $ne: 'calling' } },
    { $set: { 'aiCall.state': 'calling', 'aiCall.lastAttemptAt': new Date(), 'aiCall.needsHuman': false }, $inc: { 'aiCall.attempts': 1 } },
    { new: true }
  );
  if (!claimed) throw Object.assign(new Error('An AI call to this lead is already going on'), { status: 409 });
  const property = await Property.findById(lead.propertyId).lean();
  await MarketingLead.updateOne({ _id: lead._id }, pushActivity(`AI call started by ${requestedBy}`));
  return placeCall({ lead: claimed, settings, property, requestedBy });
};

// Every few minutes: call new leads of builders with AI calling on.
let running = false;
const runAiCallCycle = async (now = new Date()) => {
  if (running || !isReady()) return { skipped: true };
  running = true;
  const summary = { calls: 0 };
  try {
    // Calls with no answer from Sarvam for 90 minutes: treat as failed.
    const stale = await AiCall.find({ status: 'calling', startedAt: { $lt: new Date(now - 90 * 60 * 1000) } }).limit(50);
    for (const c of stale) {
      c.status = 'failed'; c.failureReason = 'No result from Sarvam'; c.endedAt = now; await c.save();
      if (c.kind === 'outreach') { await require('./aiOutreach').afterNotConnected(c, now); continue; }
      const st = await AiCallSettings.findOne({ builderUserId: c.builderUserId });
      if (st) await afterNotConnected(c.leadId, c, st, now);
    }
    let free = sarvam().concurrency - await AiCall.countDocuments({ status: 'calling' });
    if (free <= 0) return summary;
    // HomeFeet's own intro calls to builder contacts (admin queue) go first:
    // they are few and started by an admin on purpose.
    const intro = await require('./aiOutreach').runOutreachCycle(now, free).catch((err) => { console.error('[ai outreach]', err.message); return 0; });
    summary.introCalls = intro;
    free -= intro;
    if (free <= 0) return summary;
    const all = await AiCallSettings.find({ enabled: true, paused: false, minutesBalance: { $gt: 0 } });
    for (const settings of all) {
      if (free <= 0) break;
      if (!inHours(now, settings)) continue;
      const projectIds = await projectIdsOf(settings.builderUserId);
      if (!projectIds.length) continue;
      const leads = await MarketingLead.find({
        propertyId: { $in: projectIds },
        crmStage: 'new',
        skipAutoAiCall: { $ne: true },
        createdAt: { $gte: settings.enabledAt || now },
        'aiCall.state': { $in: ['', null, 'retry'] },
        $or: [{ 'aiCall.nextAttemptAt': null }, { 'aiCall.nextAttemptAt': { $lte: now } }]
      }).sort({ createdAt: 1 }).limit(free);
      const properties = Object.fromEntries((await Property.find({ _id: { $in: [...new Set(leads.map((l) => l.propertyId))] } }).lean()).map((p) => [String(p._id), p]));
      for (const lead of leads) {
        if (!toE164(lead.phone)) {
          await handToHuman(lead, 'No valid mobile number for the AI to call');
          continue;
        }
        const claimed = await MarketingLead.findOneAndUpdate(
          { _id: lead._id, 'aiCall.state': { $in: ['', null, 'retry'] } },
          { $set: { 'aiCall.state': 'calling', 'aiCall.lastAttemptAt': now }, $inc: { 'aiCall.attempts': 1 } },
          { new: true }
        );
        if (!claimed) continue;
        await placeCall({ lead: claimed, settings, property: properties[lead.propertyId], now });
        summary.calls += 1;
        free -= 1;
      }
    }
  } catch (err) {
    console.error('[ai calls]', err.message);
  } finally {
    running = false;
  }
  if (summary.calls) console.log('[ai calls]', JSON.stringify(summary));
  return summary;
};

// A finished call (connected) moves the lead on; a lead that is "calling"
// after its call ended is released by the webhook / stale check above.
// One time: builders still on the old 3-try plan move to 5 tries, and their
// leads that used up 3 tries without anyone reaching the customer (still
// 'New') get tries 4 and 5. Settings already on plan 2 are never touched,
// so an admin's own choice of tries stays.
const moveToFiveTryPlan = async (now = new Date()) => {
  const old = await AiCallSettings.find({ retryPlan: { $ne: 2 } });
  let reopened = 0;
  for (const s of old) {
    const wasDefault = !s.maxAttempts || s.maxAttempts === 3;
    await AiCallSettings.updateOne({ _id: s._id }, { $set: { retryPlan: 2, ...(wasDefault ? { maxAttempts: 5 } : {}) } });
    if (!wasDefault) continue;
    const projectIds = await projectIdsOf(s.builderUserId);
    const leads = await MarketingLead.find({
      propertyId: { $in: projectIds }, crmStage: 'new',
      'aiCall.state': 'done', 'aiCall.needsHuman': true, 'aiCall.attempts': 3,
      'aiCall.reason': /could not reach/i
    }).select('_id aiCall').lean();
    for (const l of leads) {
      const last = l.aiCall?.lastAttemptAt ? new Date(l.aiCall.lastAttemptAt) : now;
      const next = retryTime(3, last, s);
      await MarketingLead.updateOne({ _id: l._id, 'aiCall.state': 'done' }, {
        $set: { 'aiCall.state': 'retry', 'aiCall.nextAttemptAt': next < now ? nextCallingTime(now, s) : next },
        ...pushActivity('AI calling now tries up to 5 times; tries 4 and 5 planned')
      });
      reopened += 1;
    }
  }
  if (old.length) console.log('[ai calls] moved to 5-try plan:', old.length, 'builders,', reopened, 'leads get more tries');
};

const startAiCallScheduler = () => {
  if (env('AI_CALLS_DISABLED') === 'true') return;
  setTimeout(() => moveToFiveTryPlan().catch((err) => console.error('[ai calls] 5-try plan', err.message)), 60 * 1000);
  setTimeout(() => runAiCallCycle().catch(() => {}), 90 * 1000);
  setInterval(() => runAiCallCycle().catch(() => {}), 2 * 60 * 1000);
};

const publicSettings = (s) => (s ? {
  enabled: s.enabled, enabledAt: s.enabledAt, paused: s.paused, defaultLanguage: s.defaultLanguage,
  startHour: s.startHour, endHour: s.endHour, maxAttempts: s.maxAttempts,
  minutesBalance: s.minutesBalance, minutesUsed: s.minutesUsed, pricePerMinute: s.pricePerMinute, lastError: s.lastError
} : { enabled: false });

// Recording (wav) of a connected call, from Sarvam.
const fetchRecording = async (call, appId = sarvam().appId) => {
  const s = sarvam();
  if (!call.interactionId) return null;
  const res = await fetch(`https://apps.sarvam.ai/api/analytics/v1/${encodeURIComponent(s.orgId)}/${encodeURIComponent(s.workspaceId)}/${encodeURIComponent(appId)}/recordings/${call.interactionId}`, {
    headers: { 'X-API-Key': s.apiKey }
  });
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer());
};

module.exports = {
  sarvam, outboundsUrl, sarvamError, speakable, speakableVars, webhookKey, fmtDur, validDate, OUTCOMES,
  LANGUAGES, missingConfig, isReady, webhookUrl, toE164, inHours, nextCallingTime, retryTime, projectFacts,
  callsFilterFor, moveAiCalling, handleWebhook, runAiCallCycle, startAiCallScheduler, moveToFiveTryPlan, callLeadNow, publicSettings, fetchRecording, activeSettings, testSetup
};
