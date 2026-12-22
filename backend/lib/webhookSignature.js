// Checks that a WhatsApp webhook request really came from Meta.
//
// Meta signs every webhook with the app secret: the X-Hub-Signature-256
// header is "sha256=" + HMAC-SHA256(app secret, raw request body).
//
// So that a wrong or missing secret can never stop real WhatsApp messages,
// the check turns itself on: requests are accepted as before until
// CONFIRM_AFTER real requests have passed with the secret on the server
// (proof that Meta signs with it). From then on (saved in the database,
// so it stays on after restarts) a request with a missing or wrong
// signature is refused.
//
// Secrets tried: WHATSAPP_APP_SECRET (if the WhatsApp number is under a
// different Meta app), then META_APP_SECRET.
// WHATSAPP_WEBHOOK_SIGNATURE=off turns the check off; =on enforces it at once.
const crypto = require('crypto');
const AppSetting = require('../models/AppSetting');

const SETTING_KEY = 'whatsapp_webhook_signature';
const CONFIRM_AFTER = 3;

const secrets = () => [process.env.WHATSAPP_APP_SECRET, process.env.META_APP_SECRET]
  .map((s) => String(s || '').trim())
  .filter(Boolean);

const signedWith = (rawBody, header, secret) => {
  const given = String(header || '');
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody || '').digest('hex')}`;
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
};

let state = null; // { enforce, passes }
const loadState = async () => {
  if (state) return state;
  const doc = await AppSetting.findOne({ key: SETTING_KEY }).lean();
  state = { enforce: Boolean(doc?.value?.enforce), passes: Number(doc?.value?.passes) || 0 };
  return state;
};

let lastWarn = 0;
const warn = (text) => {
  if (Date.now() - lastWarn < 60 * 60 * 1000) return;
  lastWarn = Date.now();
  console.warn(`[whatsapp webhook] ${text}`);
};

// true = handle the request; false = refuse it (401).
const checkWhatsAppWebhook = async (req) => {
  const mode = String(process.env.WHATSAPP_WEBHOOK_SIGNATURE || '').trim().toLowerCase();
  if (mode === 'off') return true;
  const list = secrets();
  if (!list.length) {
    warn('META_APP_SECRET is not set, so requests are not checked');
    return true;
  }
  const ok = list.some((secret) => signedWith(req.rawBody, req.headers['x-hub-signature-256'], secret));
  if (mode === 'on') return ok;

  let s;
  try {
    s = await loadState();
  } catch (err) {
    console.error('[whatsapp webhook] could not read signature setting:', err.message);
    return true;
  }
  if (ok) {
    if (!s.enforce) {
      s.passes += 1;
      if (s.passes >= CONFIRM_AFTER) {
        s.enforce = true;
        console.log('[whatsapp webhook] Meta signature confirmed - unsigned requests are now refused');
      }
      await AppSetting.updateOne(
        { key: SETTING_KEY },
        { $set: { value: { enforce: s.enforce, passes: s.passes, at: new Date() } } },
        { upsert: true }
      ).catch((err) => console.error('[whatsapp webhook] could not save signature setting:', err.message));
    }
    return true;
  }
  if (s.enforce) {
    warn('refused a request without a valid Meta signature');
    return false;
  }
  warn('a request did not match the app secret; still accepted until Meta signatures are confirmed');
  return true;
};

// For tests.
const resetState = () => { state = null; lastWarn = 0; };

module.exports = { checkWhatsAppWebhook, resetState, CONFIRM_AFTER };
