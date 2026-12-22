// The WhatsApp templates used for marketing leads, and creating them
// in Meta automatically.
//
// They are generic: one set serves every project and every builder. Each
// message fills the {{n}} blanks with that project's own details (name,
// image, price, brochure, map, builder's phone...), so new projects never
// need a new template.
//
// HomeFeet submits any template that does not exist yet to Meta (Admin
// Panel button, or automatically when a project switches lead WhatsApp on)
// and only sends a message once Meta has APPROVED its template.
const {
  getToken,
  WABA_ID,
  PHONE_NUMBER_ID,
  API_VERSION
} = require('./whatsappCampaign');

const LEAD_TEMPLATE_BODY = [
  '🏠 Hi {{1}}, thank you for your interest!',
  '',
  '📍 Checkout *{{2}}* in *{{3}}* - an amazing project worth exploring!',
  '',
  '📝 {{4}}',
  '',
  '*Key details -*',
  '💰 Price: {{5}}',
  '🛏️ Type: *{{6}}*',
  '📐 Size: {{7}}',
  '',
  '*Additional info -*',
  '📅 Possession: {{8}}',
  '🎯 Top Amenities: {{9}}',
  '',
  '📄 Brochure: {{10}}',
  '🗺️ Location: {{11}}',
  '🚀 Floor plans, photos & more details: {{12}}',
  '',
  '📞 For a site visit or any questions, call {{13}} at {{14}}.'
].join('\n');

const REMINDER_TEMPLATE_BODY = [
  'Hi {{1}}, a friendly reminder from *{{2}}* 🏠',
  '',
  '{{3}}',
  '',
  '📍 Location: {{4}}',
  '🚀 Project details: {{5}}',
  '',
  '📞 Call {{6}} at {{7}}, or simply reply to this message.'
].join('\n');

const REPLY_ALERT_TEMPLATE_BODY = [
  '🔔 A marketing lead for *{{1}}* replied on WhatsApp.',
  '',
  '👤 Name: {{2}}',
  '📞 Phone: {{3}}',
  '💬 Message: {{4}}',
  '',
  'Follow up in HomeFeet Marketing Leads: {{5}}',
  '',
  '- Team HomeFeet'
].join('\n');

const NEW_LEAD_ALERT_TEMPLATE_BODY = [
  '🔔 New lead for *{{1}}*',
  '',
  '👤 Name: {{2}}',
  '📞 Phone: {{3}}',
  '📣 From: {{4}}',
  '',
  'Call them soon. All lead details in HomeFeet Marketing Leads: {{5}}',
  '',
  '- Team HomeFeet'
].join('\n');

const SAMPLE_MAP = 'https://www.google.com/maps/search/?api=1&query=17.29,78.60';
const SAMPLE_PAGE = 'https://www.homefeet.in/share/property/6a82a5d130f820acee09729c';
const SAMPLE_IMAGE = 'https://www.homefeet.in/HomeFeet_logo.png';

// key -> spec. `env` lets a different template name be used if ever needed.
const LEAD_TEMPLATES = {
  welcome: {
    env: 'WHATSAPP_LEAD_WELCOME_TEMPLATE',
    name: 'lead_welcome',
    category: 'MARKETING',
    headerImage: true,
    purpose: 'New lead → customer: project image, details, brochure & location',
    body: LEAD_TEMPLATE_BODY,
    examples: ['Venkat', 'Vaarahi Heights', 'Turkayamjal, Hyderabad', 'Premium standalone apartments close to the Outer Ring Road',
      'Rs. 68,20,000 - Rs. 95,00,000', '2 BHK, 3 BHK Standalone', '1268 sq.ft.', '2026-12-31', 'Swimming Pool, Gym, Kids Play Area',
      'https://homefeet.onrender.com/uploads/brochure.pdf', SAMPLE_MAP, SAMPLE_PAGE, 'Vaarahi Builders', '7093093131']
  },
  reminder: {
    env: 'WHATSAPP_LEAD_REMINDER_TEMPLATE',
    name: 'lead_followup_reminder',
    category: 'UTILITY',
    headerImage: false,
    purpose: 'Follow-up date → customer: reminder (9 AM IST)',
    body: REMINDER_TEMPLATE_BODY,
    examples: ['Venkat', 'Vaarahi Heights', 'Your site visit is planned for today (30 Nov). We look forward to welcoming you at the site!',
      SAMPLE_MAP, SAMPLE_PAGE, 'Vaarahi Builders', '7093093131']
  },
  replyAlert: {
    env: 'WHATSAPP_LEAD_REPLY_ALERT_TEMPLATE',
    name: 'lead_reply_alert',
    category: 'UTILITY',
    headerImage: false,
    purpose: 'Customer replies → builder/owner: alert with the reply',
    body: REPLY_ALERT_TEMPLATE_BODY,
    examples: ['Vaarahi Heights', 'Venkat Vijay', '+918810566557', 'Yes, coming at 11 am with family', 'https://www.homefeet.in/dashboard']
  },
  newLeadAlert: {
    env: 'WHATSAPP_NEW_LEAD_ALERT_TEMPLATE',
    name: 'lead_new_alert',
    category: 'UTILITY',
    headerImage: false,
    purpose: 'New lead → builder/owner: alert with the customer\'s name and number',
    body: NEW_LEAD_ALERT_TEMPLATE_BODY,
    examples: ['Vaarahi Heights', 'Venkat Vijay', '+918810566557', 'Facebook ad', 'https://www.homefeet.in/dashboard']
  }
};

const templateName = (key) => process.env[LEAD_TEMPLATES[key].env] || LEAD_TEMPLATES[key].name;
const hasToken = () => Boolean(process.env.WHATSAPP_ACCESS_TOKEN);

// ---------- Status (cached, so sending never waits on Meta every time) ----------

const graph = async (url, opts = {}) => {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    throw new Error(String(e.error_user_msg || e.error_data?.details || e.message || `Meta error ${res.status}`).slice(0, 300));
  }
  return data;
};
const graphGet = (path) => graph(`https://graph.facebook.com/${API_VERSION}/${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });

// ---------- Which WhatsApp Business Account (WABA) to use ----------
//
// Templates live in a WABA. WHATSAPP_WABA_ID is easy to get wrong (the phone
// number id, app id or system user id look alike), so HomeFeet checks it and
// otherwise takes the WABA the access token itself was granted.

const isWaba = async (id) => {
  if (!/^\d{6,}$/.test(String(id || ''))) return false;
  try {
    await graphGet(`${id}/message_templates?limit=1&fields=name`);
    return true;
  } catch {
    return false;
  }
};

// WABAs (and their phone numbers) the token was granted, from Meta's token info.
const tokenInfo = async () => {
  try {
    const t = getToken();
    const d = await graph(`https://graph.facebook.com/${API_VERSION}/debug_token?input_token=${encodeURIComponent(t)}`, {
      headers: { Authorization: `Bearer ${t}` }
    });
    const data = d.data || {};
    const ids = new Set();
    (data.granular_scopes || [])
      .filter((s) => /^whatsapp_business_(management|messaging)$/.test(s.scope))
      .forEach((s) => (s.target_ids || []).forEach((id) => ids.add(String(id))));
    return {
      valid: data.is_valid !== false,
      scopes: data.scopes || [],
      expiresAt: data.expires_at ? new Date(data.expires_at * 1000) : null,
      targetIds: [...ids]
    };
  } catch (err) {
    return { valid: null, scopes: [], expiresAt: null, targetIds: [], error: err.message };
  }
};

let wabaCache = { at: 0, id: '', source: '' };
const resolveWabaId = async ({ fresh = false } = {}) => {
  if (!fresh && wabaCache.id && Date.now() - wabaCache.at < 30 * 60 * 1000) return wabaCache;
  let id = '';
  let source = '';
  if (await isWaba(WABA_ID)) {
    id = WABA_ID;
    source = process.env.WHATSAPP_WABA_ID ? 'WHATSAPP_WABA_ID' : 'built-in default';
  } else {
    for (const candidate of (await tokenInfo()).targetIds) {
      if (await isWaba(candidate)) { id = candidate; source = 'found from the access token'; break; }
    }
  }
  wabaCache = { at: Date.now(), id, source };
  return wabaCache;
};

// The number to send from: WHATSAPP_PHONE_NUMBER_ID when it is in the WABA,
// else the WABA's only real (non +1 555 test) number.
let phoneCache = { at: 0, id: '' };
const isTestNumber = (n) => /^\+?1[\s-]?555/.test(String(n || '').trim());
const resolvePhoneNumberId = async () => {
  if (phoneCache.id && Date.now() - phoneCache.at < 30 * 60 * 1000) return phoneCache.id;
  let id = PHONE_NUMBER_ID;
  try {
    const waba = await resolveWabaId();
    if (waba.id) {
      const numbers = (await graphGet(`${waba.id}/phone_numbers?fields=id,display_phone_number`)).data || [];
      if (!numbers.some((n) => n.id === PHONE_NUMBER_ID)) {
        const real = numbers.filter((n) => !isTestNumber(n.display_phone_number));
        if (real.length === 1) id = real[0].id;
      }
    }
  } catch { /* keep the configured id */ }
  phoneCache = { at: Date.now(), id };
  return id;
};

const NO_WABA = 'Could not find the WhatsApp Business Account: WHATSAPP_WABA_ID on Render is not a WhatsApp Business Account ID, and the access token does not name one. Set WHATSAPP_WABA_ID to the "WhatsApp Business Account ID" shown on the HF app\'s API Setup page.';

const STATUS_TTL_MS = 5 * 60 * 1000;
let statusCache = { at: 0, value: null };

// { welcome: { name, status: 'APPROVED'|'PENDING'|'REJECTED'|'MISSING'|..., reason }, ... }
const getLeadTemplateStatuses = async ({ fresh = false } = {}) => {
  if (!fresh && statusCache.value && Date.now() - statusCache.at < STATUS_TTL_MS) return statusCache.value;
  const value = {};
  const waba = hasToken() ? await resolveWabaId({ fresh }) : { id: '' };
  for (const key of Object.keys(LEAD_TEMPLATES)) {
    const name = templateName(key);
    if (!hasToken()) {
      value[key] = { name, status: 'NO_TOKEN', reason: 'WHATSAPP_ACCESS_TOKEN is not set on the server' };
      continue;
    }
    if (!waba.id) {
      value[key] = { name, status: 'NO_WABA', reason: NO_WABA };
      continue;
    }
    try {
      const data = await graphGet(`${waba.id}/message_templates?name=${encodeURIComponent(name)}&fields=name,status,rejected_reason`);
      const t = (data.data || []).find((x) => x.name === name);
      value[key] = t
        ? { name, status: t.status, reason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : '' }
        : { name, status: 'MISSING', reason: '' };
    } catch (err) {
      value[key] = { name, status: 'ERROR', reason: err.message };
    }
  }
  statusCache = { at: Date.now(), value };
  return value;
};

const isTemplateApproved = async (key) => (await getLeadTemplateStatuses())[key]?.status === 'APPROVED';

// Everything an admin needs to see whether WhatsApp is set up right.
const getWhatsAppDiagnostics = async () => {
  if (!hasToken()) return { ok: false, problems: ['WHATSAPP_ACCESS_TOKEN is not set on Render.'] };
  const problems = [];
  const info = await tokenInfo();
  if (info.valid === false) problems.push('The access token is not valid (expired or revoked). Generate a new one from System users.');
  const missingScopes = ['whatsapp_business_management', 'whatsapp_business_messaging'].filter((s) => info.scopes.length && !info.scopes.includes(s));
  if (missingScopes.length) problems.push(`The access token is missing permission ${missingScopes.join(' and ')}. Generate it again with both ticked.`);
  if (info.expiresAt && info.expiresAt.getTime() > 0 && info.expiresAt < new Date(Date.now() + 7 * 24 * 3600 * 1000)) {
    problems.push(`The access token expires on ${info.expiresAt.toDateString()}. Use a System user token with expiry "Never".`);
  }
  const waba = await resolveWabaId({ fresh: true });
  if (!waba.id) problems.push(NO_WABA);
  else if (process.env.WHATSAPP_WABA_ID && waba.id !== process.env.WHATSAPP_WABA_ID) {
    problems.push(`WHATSAPP_WABA_ID on Render (${process.env.WHATSAPP_WABA_ID}) is not a WhatsApp Business Account ID. HomeFeet is using ${waba.id} (from the token) instead; set WHATSAPP_WABA_ID=${waba.id} on Render.`);
  }
  let account = null;
  let numbers = [];
  if (waba.id) {
    account = await graphGet(`${waba.id}?fields=id,name`).catch(() => ({ id: waba.id }));
    numbers = ((await graphGet(`${waba.id}/phone_numbers?fields=id,display_phone_number,verified_name,status,name_status,quality_rating`).catch(() => ({}))).data || [])
      .map((n) => ({ id: n.id, number: n.display_phone_number, name: n.verified_name, status: n.status, nameStatus: n.name_status, quality: n.quality_rating }));
  }
  const usingId = await resolvePhoneNumberId();
  const sending = numbers.find((n) => n.id === usingId);
  if (sending && usingId !== PHONE_NUMBER_ID) {
    problems.push(`WHATSAPP_PHONE_NUMBER_ID (${PHONE_NUMBER_ID}) is not a number in this WhatsApp account. HomeFeet is sending from ${sending.number} (${usingId}) instead; set WHATSAPP_PHONE_NUMBER_ID=${usingId} on Render.`);
  }
  if (waba.id && !sending) {
    const real = numbers.filter((n) => !isTestNumber(n.number));
    problems.push(`WHATSAPP_PHONE_NUMBER_ID (${PHONE_NUMBER_ID}) is not a number in this WhatsApp account.${real.length ? ` Set it to ${real.map((n) => `${n.id} for ${n.number}`).join(' or ')}.` : ''}`);
  } else if (sending && !['CONNECTED', 'VERIFIED'].includes(String(sending.status || '').toUpperCase())) {
    problems.push(`${sending.number} is "${sending.status}" in Meta, so messages may be refused until it is Connected.`);
  }
  return {
    ok: problems.length === 0,
    problems,
    account: account ? { id: account.id, name: account.name || '', source: waba.source } : null,
    sendingFrom: sending || null,
    numbers
  };
};

// ---------- Creating templates in Meta ----------

// The app behind the access token (needed for the image upload below).
const getAppId = async () => {
  if (process.env.META_APP_ID) return process.env.META_APP_ID;
  const data = await graph(`https://graph.facebook.com/${API_VERSION}/app`, { headers: { Authorization: `Bearer ${getToken()}` } });
  return data.id;
};

// An image template needs a sample image uploaded through Meta's Resumable
// Upload API; the handle it returns goes in the template's example.
const uploadSampleImageHandle = async (imageUrl = SAMPLE_IMAGE) => {
  const img = await fetch(imageUrl);
  if (!img.ok) throw new Error('Could not load the sample image for the template');
  const type = /jpe?g/i.test(img.headers.get('content-type') || imageUrl) ? 'image/jpeg' : 'image/png';
  const bytes = Buffer.from(await img.arrayBuffer());
  const appId = await getAppId();
  const session = await graph(
    `https://graph.facebook.com/${API_VERSION}/${appId}/uploads?file_name=homefeet-sample.${type === 'image/jpeg' ? 'jpg' : 'png'}&file_length=${bytes.length}&file_type=${type}`,
    { method: 'POST', headers: { Authorization: `Bearer ${getToken()}` } }
  );
  const uploaded = await graph(`https://graph.facebook.com/${API_VERSION}/${session.id}`, {
    method: 'POST',
    headers: { Authorization: `OAuth ${getToken()}`, file_offset: '0' },
    body: bytes
  });
  if (!uploaded.h) throw new Error('Meta did not return an image handle');
  return uploaded.h;
};

// Submit one template to Meta. spec: { name, category, body, examples,
// headerImageUrl?, footer?, buttons?: [{ type: 'URL', text, url } |
// { type: 'QUICK_REPLY', text }] }
const createTemplateFromSpec = async (spec) => {
  const components = [];
  if (spec.headerImageUrl) {
    components.push({ type: 'HEADER', format: 'IMAGE', example: { header_handle: [await uploadSampleImageHandle(spec.headerImageUrl)] } });
  }
  components.push({ type: 'BODY', text: spec.body, example: { body_text: [spec.examples] } });
  if (spec.footer) components.push({ type: 'FOOTER', text: spec.footer });
  if (spec.buttons?.length) components.push({ type: 'BUTTONS', buttons: spec.buttons });
  const waba = await resolveWabaId();
  if (!waba.id) throw new Error(NO_WABA);
  return graph(`https://graph.facebook.com/${API_VERSION}/${waba.id}/message_templates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: spec.name,
      language: 'en',
      category: spec.category,
      // Let Meta move a Utility template to Marketing instead of rejecting it.
      allow_category_change: true,
      components
    })
  });
};

const createTemplate = async (key) => {
  const spec = LEAD_TEMPLATES[key];
  return createTemplateFromSpec({ ...spec, name: templateName(key), headerImageUrl: spec.headerImage ? SAMPLE_IMAGE : '' });
};

// Live status of any one template by name: { name, status, reason }.
const getTemplateStatusByName = async (name) => {
  if (!hasToken()) return { name, status: 'NO_TOKEN', reason: 'WHATSAPP_ACCESS_TOKEN is not set on the server' };
  const waba = await resolveWabaId();
  if (!waba.id) return { name, status: 'NO_WABA', reason: NO_WABA };
  try {
    const data = await graphGet(`${waba.id}/message_templates?name=${encodeURIComponent(name)}&fields=name,status,rejected_reason`);
    const t = (data.data || []).find((x) => x.name === name);
    return t
      ? { name, status: t.status, reason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : '' }
      : { name, status: 'MISSING', reason: '' };
  } catch (err) {
    return { name, status: 'ERROR', reason: err.message };
  }
};

// Submit every template that does not exist in Meta yet. Existing ones
// (approved, in review or rejected) are left alone. Returns the statuses
// plus what was created or failed.
let lastAutoAttempt = 0;
const ensureLeadTemplates = async ({ auto = false } = {}) => {
  if (!hasToken()) return { statuses: await getLeadTemplateStatuses({ fresh: true }), created: [], errors: ['WHATSAPP_ACCESS_TOKEN is not set on the server'] };
  // Automatic attempts (scheduler, switching a project on) at most once an hour.
  if (auto && Date.now() - lastAutoAttempt < 60 * 60 * 1000) return { statuses: await getLeadTemplateStatuses(), created: [], errors: [] };
  if (auto) lastAutoAttempt = Date.now();

  const before = await getLeadTemplateStatuses({ fresh: true });
  const created = [];
  const errors = [];
  const blocked = Object.values(before).find((s) => ['NO_WABA', 'ERROR', 'NO_TOKEN'].includes(s.status));
  if (blocked) return { statuses: before, created, errors: [blocked.reason] };
  for (const key of Object.keys(LEAD_TEMPLATES)) {
    if (before[key]?.status !== 'MISSING') continue;
    try {
      await createTemplate(key);
      created.push(templateName(key));
    } catch (err) {
      errors.push(`${templateName(key)}: ${err.message}`);
    }
  }
  const statuses = created.length ? await getLeadTemplateStatuses({ fresh: true }) : before;
  if (created.length || errors.length) console.log('[lead templates]', JSON.stringify({ created, errors }));
  return { statuses, created, errors };
};

module.exports = {
  LEAD_TEMPLATES,
  createTemplateFromSpec,
  getTemplateStatusByName,
  LEAD_TEMPLATE_BODY,
  REMINDER_TEMPLATE_BODY,
  REPLY_ALERT_TEMPLATE_BODY,
  NEW_LEAD_ALERT_TEMPLATE_BODY,
  templateName,
  getLeadTemplateStatuses,
  isTemplateApproved,
  ensureLeadTemplates,
  getWhatsAppDiagnostics,
  resolvePhoneNumberId
};
