// HomeFeet intro calls to builders (admin): a second Sarvam voice agent calls
// contacts from Admin -> Builder contacts and explains what HomeFeet does for
// builders and how it differs from other property portals.
//
// - An admin queues contacts (one, or all not yet called in a city).
// - Calls go out only between the calling hours (IST), a few at a time,
//   from the same scheduler as the builders' lead calls (lib/aiCalls.js).
// - Contacts who opted out (replied STOP) or have no valid mobile are skipped.
// - Calls go one at a time by default (atATime), so builders are called one by one.
// - Not answered / busy -> tried again at other times of day (up to maxAttempts,
//   default 5; same plan as lead calls: 2 hours later, next morning, next evening...).
// - The result (outcome, summary, transcript, recording) is saved on the
//   AiCall (kind 'outreach') and on the contact; interested / call back /
//   wants a person -> admin alerted on WhatsApp.
//
// Sarvam agent: env SARVAM_OUTREACH_APP_ID (+ SARVAM_OUTREACH_APP_VERSION);
// API key, org, workspace, connection and agent phone are shared with the
// lead-calling agent. It receives:
//   contact_name, company_name, city, homefeet_pitch (starting language via app_overrides)
// and must set at the end of the call:
//   outcome (interested | callback | not_interested | wants_human),
//   callback_date (YYYY-MM-DD), email, call_summary (or summary), Marketing_Budget
const AiCall = require('../models/AiCall');
const AppSetting = require('../models/AppSetting');
const BuilderContact = require('../models/BuilderContact');
const ai = require('./aiCalls');

const KEY = 'aiOutreach';
const OUTCOMES = ['interested', 'callback', 'not_interested', 'wants_human'];
const env = (key, fallback = '') => String(process.env[key] ?? fallback).trim().replace(/^["'`]+|["'`]+$/g, '').trim();
const appId = () => env('SARVAM_OUTREACH_APP_ID');
const appVersion = () => Number(env('SARVAM_OUTREACH_APP_VERSION', '1')) || 1;

// Kept short: Sarvam refuses agent variables that are too long.
const CALLBACK_LINE = '- To talk to the HomeFeet team, they can call back on 9014011885 (say: nine zero one four, zero one one, eight eight five).';

const DEFAULT_PITCH = [
  'HomeFeet (HomeFeet dot in) is a property portal and sales platform for builders.',
  '- Listing is free: every flat or villa type with size, UDS or plot area, facing, floors and price.',
  '- Buyer enquiries come straight to the builder on WhatsApp, with name and number. No middleman.',
  '- Free CRM: Facebook, Instagram, Google Sheet and portal leads in one place, with stages, notes and follow-up dates.',
  '- Every new lead gets a WhatsApp message at once, and an optional AI call within minutes in Telugu, English or Hindi that answers questions and books site visits.',
  '- Site visits are confirmed by a call before the visit.',
  '- Budget friendly: listing and CRM are free; AI calling is three rupees fifty paise per minute plus GST, only if wanted.',
  '- Different from other portals: no paid package needed to start, and every lead is followed up until the site visit.',
  CALLBACK_LINE,
  'Next step: a short demo or a free login.'
].join('\n');

const AGENT_PROMPT = [
  'You are Priya, calling on behalf of HomeFeet, a property portal and sales platform for builders.',
  'You are calling {{contact_name}} from {{company_name}} in {{city}}. Start in English; switch if the person prefers Telugu or Hindi.',
  '',
  'Goal: in about 2 minutes, introduce HomeFeet and find out if the builder wants a demo or a login.',
  '',
  'Use ONLY these facts about HomeFeet (never invent features, prices or numbers):',
  '{{homefeet_pitch}}',
  '',
  'How to talk:',
  '1. When the call connects, listen first. If you hear a recorded message (for example "this call is being recorded"), a caller tune or silence, do not speak: wait until it has fully ended and the person says hello. Then greet, say your name and HomeFeet, and ask if it is a good time for 2 minutes. If not, ask when to call back.',
  '2. Ask if they have an ongoing or upcoming project and how they get buyer enquiries now.',
  '3. Explain the 2 or 3 benefits that fit their answer, in short sentences. Do not read the whole list.',
  '4. If they compare with other portals, use the "different from other portals" points. Never name or criticise any other portal or company.',
  '5. Ask if they would like a short demo or a free login.',
  '6. Do not argue. If they are not interested, thank them politely and end the call.',
  '7. If they ask something you do not know, or want to talk to a person, say our team will call them back, or they can call 9014011885.',
  '8. Before ending every call, say: "For a demo or any questions, please call us back on nine zero one four, zero one one, eight eight five." Repeat the number once slowly if they want to note it.',
  '',
  'How to say the website and other text:',
  '- Never say "http", "https", "www", "slash", "over" (for a / sign), "dot com" or any link symbols. Read "Sir/Madam" as "Sir".',
  '- Say the website only as "HomeFeet dot in" (in Telugu and Hindi also say "HomeFeet dot in").',
  '- Do not read out symbols such as /, :, -, *, #, brackets or bullet numbers. Speak in normal sentences.',
  '- Say the phone number 9014011885 digit by digit in groups: "nine zero one four, zero one one, eight eight five". Never say it as one big number.',
  '- Say prices the way people speak, e.g. "three rupees fifty paise per minute plus GST", not "Rs 3.50".',
  '- If the builder asks for the link, say: "I will send the link on WhatsApp" or "just search HomeFeet dot in on Google".',
  '',
  'At the end of the call set these variables:',
  '- outcome: interested (wants demo / login / more details), callback (busy, call later), not_interested, or wants_human (wants a person to call)',
  '- demo_date: YYYY-MM-DD if they agreed a day for a demo, else empty',
  '- callback_date: YYYY-MM-DD if they asked to be called back on a day, else empty',
  '- email: their email if they shared it, else empty',
  '- call_summary: 1 or 2 sentences in English: their projects, how they get leads now, what they asked and what they want next',
  '- Marketing_Budget: their monthly marketing / advertising budget if they mentioned it, else empty'
].join('\n');

const DEFAULTS = { pitch: DEFAULT_PITCH, language: 'English', startHour: 10, endHour: 19, maxAttempts: 5, atATime: 1, paused: false, plan: 4 };

const getSettings = async () => {
  const doc = await AppSetting.findOne({ key: KEY }).lean();
  const saved = doc?.value || {};
  // Plan 2: 5 tries if not answered (was 2), calls one at a time.
  if (doc && (saved.plan || 0) < 2) Object.assign(saved, { maxAttempts: 5, atATime: 1, plan: 2 });
  // Plan 3: intro calls start in English (the agent still switches if the builder prefers Telugu / Hindi).
  if (doc && saved.plan < 3) Object.assign(saved, { language: 'English', plan: 3 });
  // Plan 4: the pitch tells the builder the call back number (added to a pitch the admin edited too).
  if (doc && saved.pitch && !saved.pitch.includes('9014011885')) saved.pitch = `${saved.pitch.trim()}\n${CALLBACK_LINE}`;
  if (doc && saved.plan < 4) saved.plan = 4;
  // No "evening before" promise: visits are confirmed by a call before the visit (saved pitches too).
  if (doc && saved.pitch) saved.pitch = saved.pitch.replace('Site visits are confirmed by a telecaller the evening before.', 'Site visits are confirmed by a call before the visit.');
  return { ...DEFAULTS, ...saved };
};

const saveSettings = async (input = {}) => {
  const cur = await getSettings();
  const next = { ...cur };
  if (typeof input.pitch === 'string') {
    const p = input.pitch.trim();
    if (p.length < 50) throw Object.assign(new Error('The pitch is too short'), { status: 400 });
    next.pitch = p.slice(0, 6000);
  }
  if (ai.LANGUAGES.includes(input.language)) next.language = input.language;
  const hour = (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 24 ? Number(v) : null);
  if (hour(input.startHour) !== null) next.startHour = hour(input.startHour);
  if (hour(input.endHour) !== null) next.endHour = hour(input.endHour);
  if (next.startHour >= next.endHour) throw Object.assign(new Error('Calling hours: start must be before end'), { status: 400 });
  if ([1, 2, 3, 4, 5].includes(Number(input.maxAttempts))) next.maxAttempts = Number(input.maxAttempts);
  if ([1, 2, 3, 4].includes(Number(input.atATime))) next.atATime = Number(input.atATime);
  if (typeof input.paused === 'boolean') next.paused = input.paused;
  if (input.paused === false) next.lastError = '';
  if (input.resetPitch) next.pitch = DEFAULT_PITCH;
  await AppSetting.updateOne({ key: KEY }, { $set: { value: next } }, { upsert: true });
  return next;
};

const missingConfig = () => {
  const missing = ai.missingConfig().filter((k) => k !== 'SARVAM_APP_ID');
  if (!appId()) missing.push('SARVAM_OUTREACH_APP_ID');
  return missing;
};
const isReady = () => missingConfig().length === 0;

const sendCall = async (body) => {
  const s = ai.sarvam();
  const res = await fetch(ai.outboundsUrl(s), {
    method: 'POST',
    headers: { 'X-API-Key': s.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const raw = await res.text().catch(() => '');
  let data = {};
  try { data = JSON.parse(raw); } catch { /* not JSON */ }
  if (!res.ok || !data.attempt_id) throw new Error(`HTTP ${res.status}: ${ai.sarvamError(data, raw)}`.slice(0, 500));
  return String(data.attempt_id);
};

const requestBody = ({ call, vars, phone, language }) => {
  const s = ai.sarvam();
  return {
    app_config: {
      app_id: appId(),
      app_version: appVersion(),
      connection_config: { connection_id: s.connectionId, agent_phone_number: s.agentPhone },
      // No 'language' variable: the intro agent does not have one (Sarvam
      // refuses unknown variables); the starting language is set below.
      agent_variables: vars,
      app_overrides: { initial_language_name: language }
    },
    user_config: { user_phone_number: phone },
    webhook_config: { url: ai.webhookUrl(), metadata: { callId: String(call._id), leadId: call.leadId, kind: 'outreach' } }
  };
};

const varsFor = (contact, settings) => ai.speakableVars({
  contact_name: contact.contactPersonName || 'Sir',
  company_name: contact.companyName || '',
  city: contact.city || '',
  homefeet_pitch: settings.pitch
});

// Place one call to a contact that is already claimed (state 'calling').
const placeCall = async (contact, settings, now = new Date()) => {
  const phone = ai.toE164(contact.mobile);
  const language = settings.language || 'English';
  const call = await AiCall.create({
    kind: 'outreach', leadId: String(contact._id), propertyId: '', builderUserId: '',
    attemptNo: contact.aiIntro?.attempts || 1, requestedBy: contact.aiIntro?.requestedBy || 'Admin',
    language, phone, startedAt: now
  });
  await BuilderContact.updateOne({ _id: contact._id }, { $set: { 'aiIntro.lastCallId': String(call._id) } });
  try {
    call.attemptId = await sendCall(requestBody({ call, vars: varsFor(contact, settings), phone, language }));
    await call.save();
  } catch (err) {
    call.status = 'failed';
    call.failureReason = `Could not start the call: ${err.message}`.slice(0, 500);
    call.endedAt = new Date();
    await call.save();
    {
      // Sarvam would not start the call (agent / setup problem, or Sarvam
      // down): the same would happen for every builder. Keep this builder in
      // the queue (this try does not count) and pause, so the admin fixes it.
      await BuilderContact.updateOne({ _id: contact._id }, { $set: { 'aiIntro.state': 'queued' }, $inc: { 'aiIntro.attempts': -1 } });
      await pauseForSetup(call.failureReason);
      call.setupPaused = true;
      return call;
    }
  }
  return call;
};

const pauseForSetup = async (reason) => {
  const cur = await getSettings();
  await AppSetting.updateOne({ key: KEY }, { $set: { value: { ...cur, paused: true, lastError: `Paused automatically: Sarvam did not start the call (${reason.replace(/^Could not start the call: /, '')}). Fix the agent in Sarvam, run Test call, then Resume calls.`.slice(0, 600) } } }, { upsert: true });
};

// One time: builders marked "AI call failed" only because Sarvam refused to
// start the call go back into the queue (paused until the setup is fixed).
const repairRefusedStarts = async () => {
  const cur = await getSettings();
  if (cur.repair1) return 0;
  const r = await BuilderContact.updateMany(
    { 'aiIntro.state': 'done', 'aiIntro.lastStatus': 'failed', 'aiIntro.summary': /^Could not start the call/ },
    { $set: { 'aiIntro.state': 'queued', 'aiIntro.attempts': 0, 'aiIntro.lastStatus': '', 'aiIntro.summary': '', 'aiIntro.nextAttemptAt': null } }
  );
  const n = r.modifiedCount || 0;
  await AppSetting.updateOne({ key: KEY }, { $set: { value: { ...cur, repair1: true, ...(n ? { paused: true, lastError: `Paused: ${n} builders could not be called because Sarvam refused the calls (422 Invalid Parameter). They are back in the queue. Fix the agent in Sarvam, run Test call, then Resume calls.` } : {}) } } }, { upsert: true });
  return n;
};

// Not answered / busy / failed: try again later or give up.
const afterNotConnected = async (call, now = new Date()) => {
  const contact = await BuilderContact.findById(call.leadId).catch(() => null);
  if (!contact) return;
  const settings = await getSettings();
  const attempts = contact.aiIntro?.attempts || call.attemptNo || 1;
  const dnd = /NDNC|DND/i.test(call.failureReason || '');
  const startFailed = /^Could not start/.test(call.failureReason || '');
  if (!dnd && !startFailed && attempts < settings.maxAttempts) {
    const next = ai.retryTime(attempts, now, settings);
    contact.set({ 'aiIntro.state': 'retry', 'aiIntro.lastStatus': call.status, 'aiIntro.nextAttemptAt': next });
  } else {
    contact.set({
      'aiIntro.state': 'done', 'aiIntro.nextAttemptAt': null,
      'aiIntro.lastStatus': startFailed ? 'failed' : 'not_reached',
      'aiIntro.summary': startFailed ? call.failureReason : dnd ? 'Number is on DND, AI cannot call' : `Not reached after ${attempts} tr${attempts === 1 ? 'y' : 'ies'}`
    });
  }
  await contact.save();
};

// Webhook result for an outreach call (fields already filled by aiCalls).
const finishCall = async (call, status) => {
  if (status !== 'connected') {
    await call.save();
    await afterNotConnected(call);
    return { ok: true };
  }
  call.minutes = Math.max(1, Math.ceil(call.duration / 60));
  const v = call.variables || {};
  const raw = String(v.outcome || v.disposition || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  call.outcome = OUTCOMES.includes(raw) ? raw : ['site_visit', 'demo', 'demo_booked'].includes(raw) ? 'interested' : 'unknown';
  const pick = (...keys) => { for (const k of keys) { const x = v[k]; if (x !== undefined && x !== null && String(x).trim()) return String(x).trim(); } return ''; };
  const budget = pick('Marketing_Budget', 'marketing_budget', 'budget');
  call.summary = [pick('summary', 'call_summary'), budget && `Marketing budget: ${budget}`].filter(Boolean).join(' · ').slice(0, 600);
  await call.save();

  const contact = await BuilderContact.findById(call.leadId).catch(() => null);
  if (!contact) return { ok: true };
  const demoAt = ai.validDate(v.demo_date);
  const followUp = ai.validDate(v.callback_date) || demoAt || (['interested', 'callback', 'wants_human'].includes(call.outcome) ? new Date(Date.now() + 24 * 3600 * 1000) : null);
  contact.set({
    'aiIntro.state': 'done', 'aiIntro.lastStatus': 'connected', 'aiIntro.outcome': call.outcome,
    'aiIntro.summary': call.summary, 'aiIntro.followUpAt': followUp, 'aiIntro.demoAt': demoAt, 'aiIntro.nextAttemptAt': null, 'aiIntro.calledAt': new Date()
  });
  const email = String(v.email || '').trim();
  if (!contact.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) contact.email = email.toLowerCase();
  if (call.outcome === 'interested') {
    contact.campaignInterested = true;
    contact.campaignInterestedAt = new Date();
  }
  await contact.save();
  const label = { interested: 'Interested in HomeFeet', callback: 'Asked for a call back', wants_human: 'Wants a person to call' }[call.outcome];
  if (label) {
    await require('./builderCampaign').alertAdmin(contact, `AI intro call: ${label}${v.demo_date ? ` · demo ${v.demo_date}` : ''}${v.callback_date ? ` · call back ${v.callback_date}` : ''}. ${call.summary}`).catch(() => {});
  }
  return { ok: true };
};

// Called by the AI call scheduler with the free call slots. Returns calls placed.
const runOutreachCycle = async (now = new Date(), free = 1) => {
  if (free <= 0 || !isReady()) return 0;
  await repairRefusedStarts();
  const settings = await getSettings();
  if (settings.paused || !ai.inHours(now, settings)) return 0;
  // One by one: at most atATime intro calls ringing together.
  free = Math.min(free, (settings.atATime || 1) - await AiCall.countDocuments({ kind: 'outreach', status: 'calling' }));
  if (free <= 0) return 0;
  const due = await BuilderContact.find({
    'aiIntro.state': { $in: ['queued', 'retry'] },
    campaignOptOut: { $ne: true },
    $or: [{ 'aiIntro.nextAttemptAt': null }, { 'aiIntro.nextAttemptAt': { $lte: now } }]
  }).sort({ 'aiIntro.lastAttemptAt': 1, updatedAt: 1 }).limit(free);
  let placed = 0;
  for (const c of due) {
    if (!ai.toE164(c.mobile)) {
      await BuilderContact.updateOne({ _id: c._id }, { $set: { 'aiIntro.state': 'done', 'aiIntro.lastStatus': 'failed', 'aiIntro.summary': 'No valid mobile number' } });
      continue;
    }
    const claimed = await BuilderContact.findOneAndUpdate(
      { _id: c._id, 'aiIntro.state': { $in: ['queued', 'retry'] } },
      { $set: { 'aiIntro.state': 'calling', 'aiIntro.lastAttemptAt': now }, $inc: { 'aiIntro.attempts': 1 } },
      { new: true }
    );
    if (!claimed) continue;
    const call = await placeCall(claimed, settings, now);
    if (call.setupPaused) break;
    placed += 1;
  }
  return placed;
};

// Admin: queue contacts for an intro call. Returns counts and reasons.
// Admin "AI call now" for one builder: any time, even outside calling hours,
// while paused, or with other builders waiting in the queue. Opted-out
// builders and numbers that are invalid are still never called.
const fail = (status, message) => Object.assign(new Error(message), { status });
const callNow = async (id, requestedBy = 'Admin', now = new Date()) => {
  const missing = missingConfig();
  if (missing.length) throw fail(400, `Missing on Render: ${missing.join(', ')}`);
  const contact = await BuilderContact.findById(id).catch(() => null);
  if (!contact) throw fail(404, 'Builder contact not found');
  if (contact.campaignOptOut) throw fail(400, 'This builder opted out (replied STOP) - not called');
  if (!ai.toE164(contact.mobile)) throw fail(400, 'This builder has no valid mobile number');
  if (contact.aiIntro?.state === 'calling' || await AiCall.exists({ kind: 'outreach', leadId: String(contact._id), status: 'calling' })) {
    throw fail(409, 'The AI is already on a call with this builder');
  }
  if (ai.sarvam().concurrency - await AiCall.countDocuments({ status: 'calling' }) <= 0) throw fail(409, 'All AI phone lines are busy - try again in a minute');
  const continuing = ['queued', 'retry'].includes(contact.aiIntro?.state || '');
  const claimed = await BuilderContact.findOneAndUpdate(
    { _id: contact._id, 'aiIntro.state': { $ne: 'calling' } },
    { $set: {
      'aiIntro.state': 'calling', 'aiIntro.lastAttemptAt': now, 'aiIntro.nextAttemptAt': null,
      'aiIntro.requestedBy': requestedBy, 'aiIntro.attempts': continuing ? (contact.aiIntro.attempts || 0) + 1 : 1
    } },
    { new: true }
  );
  if (!claimed) throw fail(409, 'The AI is already on a call with this builder');
  const settings = await getSettings();
  const call = await placeCall(claimed, settings, now);
  if (call.status === 'failed') throw fail(502, call.failureReason || 'Sarvam did not start the call');
  return { ok: true, message: `Calling ${contact.companyName} now (${contact.mobile}). The result shows here after the call.` };
};

// Admin "Clear failed history": delete intro calls that never rang (Sarvam
// refused to start them, or failed test calls) and the "AI call failed"
// note on those builders. Real tries (not answered, busy, connected) stay.
const clearFailedHistory = async () => {
  const failed = await AiCall.find({ kind: 'outreach', status: 'failed', interactionId: { $in: ['', null] } }).select('_id leadId').lean();
  const ids = failed.map((c) => c._id);
  const { deletedCount } = await AiCall.deleteMany({ _id: { $in: ids } });
  const r = await BuilderContact.updateMany(
    { 'aiIntro.lastStatus': 'failed', 'aiIntro.summary': /^Could not start the call/ },
    { $set: { 'aiIntro.lastStatus': '', 'aiIntro.summary': '', 'aiIntro.lastCallId': '' } }
  );
  // Builders whose only "call" was a failed start and who are not waiting in
  // the queue: back to "not called yet".
  await BuilderContact.updateMany(
    { 'aiIntro.state': 'done', 'aiIntro.lastStatus': '', 'aiIntro.outcome': { $in: ['', null] } },
    { $set: { 'aiIntro.state': '', 'aiIntro.attempts': 0 } }
  );
  const cur = await getSettings();
  if (cur.lastError) await AppSetting.updateOne({ key: KEY }, { $set: { 'value.lastError': '' } });
  return { deletedCalls: deletedCount || 0, buildersCleaned: r.modifiedCount || 0 };
};

// One time: remove the old 422 "Could not start the call" history.
const clearOldFailuresOnce = async () => {
  if ((await getSettings()).cleared1) return;
  await AppSetting.updateOne({ key: KEY }, { $set: { 'value.cleared1': true } }, { upsert: true });
  await clearFailedHistory();
};

const queueContacts = async (ids, requestedBy = 'Admin', { again = false } = {}) => {
  const contacts = await BuilderContact.find({ _id: { $in: ids } });
  const result = { queued: 0, skipped: [] };
  for (const c of contacts) {
    const state = c.aiIntro?.state || '';
    const why = c.campaignOptOut ? 'opted out (replied STOP)'
      : !ai.toE164(c.mobile) ? 'no valid mobile'
      : ['queued', 'calling', 'retry'].includes(state) ? 'already in the queue'
      : state === 'done' && !again ? 'already called'
      : '';
    if (why) { result.skipped.push({ id: String(c._id), companyName: c.companyName, why }); continue; }
    c.set({
      'aiIntro.state': 'queued', 'aiIntro.attempts': 0, 'aiIntro.requestedBy': requestedBy,
      'aiIntro.nextAttemptAt': null
    }); // the last result stays until the new call finishes
    await c.save();
    result.queued += 1;
  }
  return result;
};

// Admin: take contacts out of the queue (not calls already ringing).
const cancelQueue = async (ids = null) => {
  const filter = { 'aiIntro.state': { $in: ['queued', 'retry'] }, ...(ids ? { _id: { $in: ids } } : {}) };
  const r = await BuilderContact.updateMany(filter, { $set: { 'aiIntro.state': '', 'aiIntro.nextAttemptAt': null } });
  return r.modifiedCount || 0;
};

// Admin: start queued calls now (if within hours and lines are free).
const callQueuedNow = async (now = new Date()) => {
  const free = ai.sarvam().concurrency - await AiCall.countDocuments({ status: 'calling' });
  return runOutreachCycle(now, free);
};

// Admin test: call the admin's own phone with the real pitch. If Sarvam
// refuses, simpler and simpler requests show which part it refuses.
const testCall = async (toPhone) => {
  const missing = missingConfig();
  if (missing.length) return { ok: false, results: [], message: `Missing on Render: ${missing.join(', ')}` };
  if (!ai.toE164(toPhone)) return { ok: false, results: [], message: 'Enter a valid 10-digit Indian mobile number' };
  const settings = await getSettings();
  const call = await AiCall.create({ kind: 'outreach', leadId: 'test', requestedBy: 'Admin test', language: settings.language, phone: ai.toE164(toPhone) });
  const vars = varsFor({ contactPersonName: 'Test', companyName: 'Test Builders', city: 'Hyderabad' }, settings);
  const r = await ai.testSetup(toPhone, settings.language, {
    appId: appId(), appVersion: appVersion(), appIdEnv: 'SARVAM_OUTREACH_APP_ID', versionEnv: 'SARVAM_OUTREACH_APP_VERSION',
    vars, missing, metadata: { callId: String(call._id), leadId: 'test', kind: 'outreach' }
  });
  if (r.ok && r.fullRequest) {
    call.attemptId = r.attemptId;
    await call.save();
    return { ...r, message: 'Setup is correct - calling your phone now. The result shows in the list below after the call.' };
  }
  if (r.ok && /without the agent variables/i.test(r.message)) Object.assign(r, await findRefusedVariable(toPhone, vars));
  call.status = 'failed'; call.endedAt = new Date();
  call.failureReason = (r.ok ? `Only a simpler request worked: ${r.message}` : `${r.message} ${(r.results[0] || {}).detail || ''}`).slice(0, 500);
  await call.save();
  return r;
};

// Sarvam takes the call without our variables but not with them: find out
// which one it refuses. Each accepted try rings the admin's phone, so try
// "pitch shortened" and then "all but one" (normally only one rings).
const findRefusedVariable = async (toPhone, vars) => {
  const s = ai.sarvam();
  const phone = ai.toE164(toPhone);
  const tryVars = async (agentVariables) => {
    try {
      await sendCall({
        app_config: { app_id: appId(), app_version: appVersion(), connection_config: { connection_id: s.connectionId, agent_phone_number: s.agentPhone }, agent_variables: agentVariables },
        user_config: { user_phone_number: phone }
      });
      return { ok: true, detail: 'Accepted - your phone rings again' };
    } catch (err) { return { ok: false, detail: err.message }; }
  };
  const extra = [];
  const short = { ...vars, homefeet_pitch: String(vars.homefeet_pitch || '').slice(0, 300) };
  let t = await tryVars(short);
  extra.push({ label: 'All variables, pitch shortened to 300 characters', ...t });
  if (t.ok) return { extra, message: `Sarvam refuses the pitch because it is too long (${String(vars.homefeet_pitch || '').length} characters). Make the HomeFeet pitch shorter (or raise the variable's length limit in Sarvam), then test again.` };
  for (const name of Object.keys(vars)) {
    const rest = { ...short };
    delete rest[name];
    t = await tryVars(rest);
    extra.push({ label: `All variables except ${name}`, ...t });
    if (t.ok) return { extra, message: `Sarvam refuses the variable "${name}". In Sarvam add an Input variable named exactly ${name} (lower case), publish the agent, put the new version number in SARVAM_OUTREACH_APP_VERSION on Render, then test again.` };
  }
  return { extra, message: `Sarvam refuses more than one of these variables: ${Object.keys(vars).join(', ')}. The published agent version (SARVAM_OUTREACH_APP_VERSION = ${appVersion()}) probably has no Input variables. In Sarvam add all of them as Input variables (exact names, lower case), publish, put the new version number on Render, then test again.` };
};

// Admin overview: settings, setup status, queue and recent calls.
const overview = async () => {
  await repairRefusedStarts();
  await clearOldFailuresOnce();
  const settings = await getSettings();
  const [calls, queue, totals] = await Promise.all([
    AiCall.find({ kind: 'outreach' }).sort({ startedAt: -1 }).limit(100).lean(),
    BuilderContact.countDocuments({ 'aiIntro.state': { $in: ['queued', 'retry', 'calling'] } }),
    AiCall.aggregate([{ $match: { kind: 'outreach' } }, { $group: {
      _id: null, calls: { $sum: 1 },
      connected: { $sum: { $cond: [{ $eq: ['$status', 'connected'] }, 1, 0] } },
      interested: { $sum: { $cond: [{ $eq: ['$outcome', 'interested'] }, 1, 0] } },
      minutes: { $sum: '$minutes' }
    } }])
  ]);
  const ids = [...new Set(calls.map((c) => c.leadId).filter((id) => /^[a-f\d]{24}$/i.test(id)))];
  const contacts = Object.fromEntries((await BuilderContact.find({ _id: { $in: ids } }).select('companyName contactPersonName city mobile').lean()).map((c) => [String(c._id), c]));
  return {
    settings,
    defaultPitch: DEFAULT_PITCH,
    agentPrompt: AGENT_PROMPT,
    missing: missingConfig(),
    queue,
    totals: totals[0] ? { calls: totals[0].calls, connected: totals[0].connected, interested: totals[0].interested, minutes: totals[0].minutes } : { calls: 0, connected: 0, interested: 0, minutes: 0 },
    calls: calls.map((c) => ({
      _id: c._id, status: c.status, outcome: c.outcome, summary: c.summary, failureReason: c.failureReason,
      duration: c.duration, minutes: c.minutes, language: c.language, requestedBy: c.requestedBy, attemptNo: c.attemptNo,
      startedAt: c.startedAt, transcript: c.transcript || [], hasRecording: Boolean(c.interactionId),
      contact: contacts[c.leadId] || (c.leadId === 'test' ? { companyName: 'Test call', mobile: c.phone } : null)
    }))
  };
};

const fetchRecording = (call) => ai.fetchRecording(call, appId());

// Admin "Builder leads" board: every contact the AI has called or will call,
// with number, result, follow-up / demo date, notes and the call history.
const BOARD_FILTERS = {
  all: {},
  followups: { 'aiIntro.followUpAt': { $ne: null } },
  interested: { 'aiIntro.outcome': 'interested' },
  callback: { 'aiIntro.outcome': 'callback' },
  wants_human: { 'aiIntro.outcome': 'wants_human' },
  not_interested: { 'aiIntro.outcome': 'not_interested' },
  not_reached: { 'aiIntro.lastStatus': { $in: ['not_reached', 'failed'] } },
  queue: { 'aiIntro.state': { $in: ['queued', 'retry', 'calling'] } }
};
const board = async (filter = 'all') => {
  await clearOldFailuresOnce();
  const contacts = await BuilderContact.find({ 'aiIntro.state': { $nin: ['', null] }, ...(BOARD_FILTERS[filter] || {}) })
    .select('city companyName contactPersonName mobile email aiIntro campaignOptOut loginUserId')
    .sort({ 'aiIntro.followUpAt': 1, 'aiIntro.lastAttemptAt': -1 }).limit(500).lean();
  const ids = contacts.map((c) => String(c._id));
  const calls = await AiCall.find({ kind: 'outreach', leadId: { $in: ids } }).sort({ startedAt: -1 }).lean();
  const byContact = {};
  for (const c of calls) {
    (byContact[c.leadId] = byContact[c.leadId] || []).push({
      _id: c._id, status: c.status, outcome: c.outcome, summary: c.summary, failureReason: c.failureReason,
      duration: c.duration, language: c.language, attemptNo: c.attemptNo, startedAt: c.startedAt,
      transcript: c.transcript || [], hasRecording: Boolean(c.interactionId)
    });
  }
  const [all, due] = await Promise.all([
    BuilderContact.countDocuments({ 'aiIntro.state': { $nin: ['', null] } }),
    BuilderContact.countDocuments({ 'aiIntro.followUpAt': { $ne: null, $lte: new Date(Date.now() + 24 * 3600 * 1000) } })
  ]);
  return { total: all, followUpsDue: due, contacts: contacts.map((c) => ({ ...c, calls: byContact[String(c._id)] || [] })) };
};

// Admin edits a builder lead: follow-up / demo date, follow-up done, note.
const updateLead = async (id, input = {}, by = 'Admin') => {
  const contact = await BuilderContact.findById(id).catch(() => null);
  if (!contact) throw Object.assign(new Error('Contact not found'), { status: 404 });
  const date = (v) => (v === null || v === '' ? null : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? new Date(`${v}T11:00:00+05:30`) : undefined);
  if (input.followUpAt !== undefined && date(input.followUpAt) !== undefined) contact.set('aiIntro.followUpAt', date(input.followUpAt));
  if (input.demoAt !== undefined && date(input.demoAt) !== undefined) contact.set('aiIntro.demoAt', date(input.demoAt));
  if (input.followUpDone) contact.set('aiIntro.followUpAt', null);
  const text = String(input.note || '').trim();
  if (text) contact.set('aiIntro.notes', [...(contact.aiIntro?.notes || []), { text: text.slice(0, 1000), at: new Date(), by }].slice(-50));
  await contact.save();
  return contact.aiIntro;
};

module.exports = {
  DEFAULT_PITCH, AGENT_PROMPT, OUTCOMES, getSettings, saveSettings, missingConfig, isReady,
  runOutreachCycle, finishCall, board, updateLead, callNow, clearFailedHistory, afterNotConnected, queueContacts, cancelQueue, callQueuedNow, testCall, overview, fetchRecording
};
