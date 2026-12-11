// AI calling (Sarvam): webhook, the builder's AI Calling tab, and per-lead
// call history / "Call with AI" / recordings.
const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const AiCall = require('../models/AiCall');
const AiCallSettings = require('../models/AiCallSettings');
const MarketingLead = require('../models/MarketingLead');
const team = require('../lib/team');
const aiCalls = require('../lib/aiCalls');
const aiMinutes = require('../lib/aiMinutes');

const router = express.Router();
const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const handle = (fn) => async (req, res) => {
  try {
    const { status, ws } = await team.workspaceFromReq(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Please log in' : 'User not found' });
    await fn(req, res, ws);
  } catch (err) {
    if (!err.status) console.error('[ai calls]', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong' });
  }
};

// POST /api/ai-calls/webhook?key=AI_CALLS_WEBHOOK_KEY - Sarvam, after each call attempt.
router.post('/ai-calls/webhook', async (req, res) => {
  const key = process.env.AI_CALLS_WEBHOOK_KEY || '';
  const given = String(req.query.key || req.headers['x-webhook-key'] || '');
  if (!key || given.length !== key.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key))) return res.sendStatus(401);
  res.json({ received: true }); // answer at once; process after
  aiCalls.handleWebhook(req.body || {}).catch((err) => console.error('[ai calls webhook]', err.message));
});

// GET|POST /api/ai-calls/run?key=CRON_SECRET - optional external timer.
const runFromCron = (req, res) => {
  const secret = process.env.CRON_SECRET;
  const given = req.headers['x-cron-secret'] || req.query.key;
  if (!secret || given !== secret) return res.status(401).json({ error: secret ? 'Wrong key' : 'CRON_SECRET is not set on the server' });
  aiCalls.runAiCallCycle().catch(() => {});
  res.json({ started: true });
};
router.get('/ai-calls/run', runFromCron);
router.post('/ai-calls/run', runFromCron);

const callJson = (c) => ({
  id: String(c._id), leadId: c.leadId, attemptNo: c.attemptNo, requestedBy: c.requestedBy, language: c.language,
  status: c.status, failureReason: c.failureReason, duration: c.duration, minutes: c.minutes, outcome: c.outcome,
  summary: c.summary, variables: c.variables, transcript: c.transcript, hasRecording: Boolean(c.interactionId),
  startedAt: c.startedAt, endedAt: c.endedAt
});

// GET /api/my-ai-calling - the builder's AI calling status, usage, recent calls.
router.get('/my-ai-calling', handle(async (_req, res, ws) => {
  if (!team.seesAll(ws)) throw httpError('Only the builder, admin or sales manager can see AI calling', 403);
  const builderUserId = String(ws.builder._id);
  await aiMinutes.reconcile(builderUserId).catch(() => 0);
  const settings = await AiCallSettings.findOne({ builderUserId });
  const mine = await aiCalls.callsFilterFor(builderUserId);
  const calls = await AiCall.find(mine).sort({ startedAt: -1 }).limit(100).lean();
  const leads = await MarketingLead.find({ _id: { $in: calls.map((c) => c.leadId) } }).select('name phone propertyId').lean();
  const leadOf = Object.fromEntries(leads.map((l) => [String(l._id), l]));
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const month = await AiCall.aggregate([
    { $match: { ...mine, startedAt: { $gte: since } } },
    { $group: { _id: '$status', n: { $sum: 1 }, minutes: { $sum: '$minutes' } } }
  ]);
  const outcomes = await AiCall.aggregate([
    { $match: { ...mine, startedAt: { $gte: since }, status: 'connected' } },
    { $group: { _id: '$outcome', n: { $sum: 1 } } }
  ]);
  res.json({
    serverReady: aiCalls.isReady(),
    canChange: team.canManageTeam(ws),
    canBuy: team.canManageTeam(ws),
    pricing: aiMinutes.PRICING,
    languages: aiCalls.LANGUAGES,
    settings: aiCalls.publicSettings(settings),
    last30Days: {
      byStatus: Object.fromEntries(month.map((m) => [m._id, m.n])),
      minutes: month.reduce((t, m) => t + (m.minutes || 0), 0),
      byOutcome: Object.fromEntries(outcomes.map((o) => [o._id || 'unknown', o.n]))
    },
    calls: calls.map((c) => ({ ...callJson(c), leadName: leadOf[c.leadId]?.name || '', leadPhone: leadOf[c.leadId]?.phone || '' }))
  });
}));

// POST /api/my-ai-calling/buy { units } - Razorpay order for AI calling minutes.
router.post('/my-ai-calling/buy', handle(async (req, res, ws) => {
  if (!team.canManageTeam(ws)) throw httpError('Only the builder or a team admin can buy AI calling minutes', 403);
  res.json(await aiMinutes.createOrder(ws.builder._id, ws.user._id, req.body?.units));
}));

// POST /api/my-ai-calling/buy/verify { razorpay_order_id, razorpay_payment_id, razorpay_signature }
router.post('/my-ai-calling/buy/verify', handle(async (req, res, ws) => {
  if (!team.canManageTeam(ws)) throw httpError('Only the builder or a team admin can buy AI calling minutes', 403);
  const { units } = await aiMinutes.verify(ws.builder._id, req.body || {});
  const settings = await AiCallSettings.findOne({ builderUserId: String(ws.builder._id) });
  res.json({ added: units, settings: aiCalls.publicSettings(settings) });
}));

// GET /api/my-ai-calling/analytics?days=7|30|90 - charts + suggestions to improve the AI's conversation.
router.get('/my-ai-calling/analytics', handle(async (req, res, ws) => {
  if (!team.seesAll(ws)) throw httpError('Only the builder, admin or sales manager can see AI calling', 403);
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  const builderUserId = String(ws.builder._id);
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);
  const [calls, settings] = await Promise.all([
    AiCall.find({ ...(await aiCalls.callsFilterFor(builderUserId)), startedAt: { $gte: since } })
      .select('leadId attemptNo language status duration minutes outcome summary transcript startedAt')
      .sort({ startedAt: -1 }).limit(5000).lean(),
    AiCallSettings.findOne({ builderUserId }).lean()
  ]);
  const { analyze, SCRIPT_CHECKLIST } = require('../lib/aiCallAnalytics');
  res.json({
    ...analyze(calls, { days, startHour: settings?.startHour ?? 9, endHour: settings?.endHour ?? 21 }),
    checklist: SCRIPT_CHECKLIST
  });
}));

// PATCH /api/my-ai-calling { paused?, defaultLanguage?, startHour?, endHour? } - builder / team admin.
router.patch('/my-ai-calling', handle(async (req, res, ws) => {
  if (!team.canManageTeam(ws)) throw httpError('Only the builder or a team admin can change AI calling', 403);
  const settings = await AiCallSettings.findOne({ builderUserId: String(ws.builder._id) });
  if (!settings?.enabled) throw httpError('AI calling is not active yet. Contact HomeFeet to activate it.', 403);
  const b = req.body || {};
  if (b.paused !== undefined) settings.paused = Boolean(b.paused);
  if (b.defaultLanguage !== undefined) {
    if (!aiCalls.LANGUAGES.includes(b.defaultLanguage)) throw httpError('Choose Telugu, English or Hindi');
    settings.defaultLanguage = b.defaultLanguage;
  }
  for (const k of ['startHour', 'endHour']) {
    if (b[k] !== undefined) {
      const h = Number(b[k]);
      if (!Number.isInteger(h) || h < 9 || h > 21) throw httpError('Calling hours must be between 9:00 and 21:00');
      settings[k] = h;
    }
  }
  if (settings.startHour >= settings.endHour) throw httpError('Start time must be before end time');
  await settings.save();
  res.json({ settings: aiCalls.publicSettings(settings) });
}));

// A Marketing Lead this person may see (and change).
const leadFor = async (req, ws) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) throw httpError('Lead not found', 404);
  const lead = await MarketingLead.findById(req.params.id);
  const projects = (await team.workspaceProperties(ws, '_id')).map((p) => String(p._id));
  if (!lead || !projects.includes(lead.propertyId) || !team.canSeeLead(ws, lead)) throw httpError('Lead not found', 404);
  return lead;
};

// GET /api/my-marketing-leads/lead/:id/ai-calls - this lead's AI calls.
router.get('/my-marketing-leads/lead/:id/ai-calls', handle(async (req, res, ws) => {
  const lead = await leadFor(req, ws);
  const calls = await AiCall.find({ leadId: String(lead._id) }).sort({ startedAt: -1 }).lean();
  res.json({ calls: calls.map(callJson) });
}));

// POST /api/my-marketing-leads/lead/:id/ai-call - "Call with AI" now.
router.post('/my-marketing-leads/lead/:id/ai-call', handle(async (req, res, ws) => {
  const lead = await leadFor(req, ws);
  if (!team.canEditLead(ws, lead)) throw httpError('Only the person this lead is assigned to can start an AI call', 403);
  const call = await aiCalls.callLeadNow(lead, ws.actorName);
  res.json({ call: callJson(call), lead: await MarketingLead.findById(lead._id).select('-rowKey -__v').lean() });
}));

// GET /api/my-marketing-leads/lead/:id/ai-calls/:callId/recording - wav audio.
router.get('/my-marketing-leads/lead/:id/ai-calls/:callId/recording', handle(async (req, res, ws) => {
  const lead = await leadFor(req, ws);
  if (!mongoose.Types.ObjectId.isValid(req.params.callId)) throw httpError('Call not found', 404);
  const call = await AiCall.findOne({ _id: req.params.callId, leadId: String(lead._id) });
  if (!call) throw httpError('Call not found', 404);
  const audio = await aiCalls.fetchRecording(call);
  if (!audio) throw httpError('Recording not available', 404);
  res.set('Content-Type', 'audio/wav');
  res.set('Cache-Control', 'private, max-age=3600');
  res.send(audio);
}));

module.exports = router;
