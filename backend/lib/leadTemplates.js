// The three WhatsApp templates used for marketing leads, and creating them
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
  getTemplateStatus,
  getToken,
  WABA_ID,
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
  }
};

const templateName = (key) => process.env[LEAD_TEMPLATES[key].env] || LEAD_TEMPLATES[key].name;
const hasToken = () => Boolean(process.env.WHATSAPP_ACCESS_TOKEN);

// ---------- Status (cached, so sending never waits on Meta every time) ----------

const STATUS_TTL_MS = 5 * 60 * 1000;
let statusCache = { at: 0, value: null };

// { welcome: { name, status: 'APPROVED'|'PENDING'|'REJECTED'|'MISSING'|..., reason }, ... }
const getLeadTemplateStatuses = async ({ fresh = false } = {}) => {
  if (!fresh && statusCache.value && Date.now() - statusCache.at < STATUS_TTL_MS) return statusCache.value;
  const value = {};
  for (const key of Object.keys(LEAD_TEMPLATES)) {
    const name = templateName(key);
    if (!hasToken()) {
      value[key] = { name, status: 'NO_TOKEN', reason: 'WHATSAPP_ACCESS_TOKEN is not set on the server' };
      continue;
    }
    try {
      const t = await getTemplateStatus(name);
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

// ---------- Creating templates in Meta ----------

const graph = async (url, opts = {}) => {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    throw new Error(String(e.error_user_msg || e.error_data?.details || e.message || `Meta error ${res.status}`).slice(0, 300));
  }
  return data;
};

// The app behind the access token (needed for the image upload below).
const getAppId = async () => {
  if (process.env.META_APP_ID) return process.env.META_APP_ID;
  const data = await graph(`https://graph.facebook.com/${API_VERSION}/app`, { headers: { Authorization: `Bearer ${getToken()}` } });
  return data.id;
};

// An image template needs a sample image uploaded through Meta's Resumable
// Upload API; the handle it returns goes in the template's example.
const uploadSampleImageHandle = async () => {
  const img = await fetch(SAMPLE_IMAGE);
  if (!img.ok) throw new Error('Could not load the sample image for the welcome template');
  const bytes = Buffer.from(await img.arrayBuffer());
  const appId = await getAppId();
  const session = await graph(
    `https://graph.facebook.com/${API_VERSION}/${appId}/uploads?file_name=homefeet-sample.png&file_length=${bytes.length}&file_type=image/png`,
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

const createTemplate = async (key) => {
  const spec = LEAD_TEMPLATES[key];
  const components = [];
  if (spec.headerImage) {
    components.push({ type: 'HEADER', format: 'IMAGE', example: { header_handle: [await uploadSampleImageHandle()] } });
  }
  components.push({ type: 'BODY', text: spec.body, example: { body_text: [spec.examples] } });
  return graph(`https://graph.facebook.com/${API_VERSION}/${WABA_ID}/message_templates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: templateName(key),
      language: 'en',
      category: spec.category,
      // Let Meta move a Utility template to Marketing instead of rejecting it.
      allow_category_change: true,
      components
    })
  });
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
  LEAD_TEMPLATE_BODY,
  REMINDER_TEMPLATE_BODY,
  REPLY_ALERT_TEMPLATE_BODY,
  templateName,
  getLeadTemplateStatuses,
  isTemplateApproved,
  ensureLeadTemplates
};
