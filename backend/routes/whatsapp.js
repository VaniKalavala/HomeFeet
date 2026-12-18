const express = require('express');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { createPendingPropertyFromIntake } = require('../lib/whatsappIntake');
const { handleLeadReply, handleOtherInteraction } = require('../lib/marketingLeadWhatsApp');
const { handleBuilderCampaignReply, recordCampaignDelivery, alertAdmin } = require('../lib/builderCampaign');
const MarketingLead = require('../models/MarketingLead');
const LeadMessage = require('../models/LeadMessage');
const WhatsAppIntake = require('../models/WhatsAppIntake');

// A WhatsApp text only becomes a pending property when it reads like one:
// photos/documents, or a longer message with property words (area, plot, flat,
// price, facing...). Short notes such as "Phone number: 98..." or "ok" are kept
// as messages for the admin instead of turning into empty listings.
const PROPERTY_WORDS = /\b(?:sq\.?\s*(?:ft|feet|yards?|yds?)|sft|syds?|square\s*(?:feet|yards?)|acres?|guntas?|cents?|plots?|flats?|villas?|bhk|land|layout|venture|apartments?|independent\s+house|duplex|commercial|residential|development|joint\s+venture|jv|ratio|lakhs?|lacs?|crores?|cr|per\s+(?:sq|yard|acre)|facing|road|survey|frontage|hmda|dtcp|rera|possession|for\s+sale|sale|rent|lease)\b/i;
const looksLikePropertyText = (text = '') => {
  const t = String(text || '').trim();
  if (t.length < 25) return false;
  const words = (t.match(new RegExp(PROPERTY_WORDS.source, 'gi')) || []).length;
  return words >= 2 || (words >= 1 && t.length >= 80);
};
// admin alert for such a message: at most once per number every 6 hours
const lastNoteAlert = new Map();
const { uploadWhatsAppMedia, submitTemplate, updateTemplate, getTemplates, getTemplateStatus, sendTemplateMessage, sendCampaign } = require('../lib/whatsappCampaign');

// ── Disk storage for WhatsApp template header images ─────────────────────────
const TEMPLATE_UPLOADS_DIR = path.join(__dirname, '..', 'uploads', 'whatsapp-templates');
if (!fs.existsSync(TEMPLATE_UPLOADS_DIR)) fs.mkdirSync(TEMPLATE_UPLOADS_DIR, { recursive: true });

const templateDiskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, TEMPLATE_UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.bin';
    cb(null, `template-${Date.now()}${ext}`);
  }
});
const uploadMedia = multer({ storage: templateDiskStorage, limits: { fileSize: 100 * 1024 * 1024 } });

const router = express.Router();

// ── Auth middleware (admin only) ──────────────────────────────────────────────
const ADMIN_PHONES = (process.env.ADMIN_PHONES || '9014011885,7416995503')
  .split(',').map(p => p.trim()).filter(Boolean);
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'ashokreddy@inventorheads.com')
  .split(',').map(e => e.trim().toLowerCase()).filter(Boolean);

const requireAdmin = (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
    const isAdmin = ADMIN_PHONES.includes(decoded.phone) ||
                    ADMIN_EMAILS.includes((decoded.email || '').toLowerCase()) ||
                    decoded.accountType === 'admin';
    if (!isAdmin) return res.status(403).json({ error: 'Admin access required' });
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
};

// ── POST /api/whatsapp/send-template ─────────────────────────────────────────
// Send a single template message to one recipient.
// Body: { to, templateName, languageCode?, header?, bodyVariables?, buttons? }
router.post('/send-template', requireAdmin, async (req, res) => {
  const { to, templateName, languageCode, header, bodyVariables, buttons } = req.body;

  if (!to || !templateName) {
    return res.status(400).json({ error: '`to` and `templateName` are required.' });
  }

  try {
    const result = await sendTemplateMessage({
      to,
      templateName,
      languageCode: languageCode || 'en',
      header:        header        || null,
      bodyVariables: bodyVariables || [],
      buttons:       buttons       || []
    });

    if (!result.success) {
      return res.status(502).json({ error: result.error, raw: result.raw });
    }

    res.json({ success: true, messageId: result.messageId });
  } catch (err) {
    console.error('[send-template]', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/whatsapp/send-campaign ─────────────────────────────────────────
// Bulk send a template to many recipients.
// Body: { recipients: string[], templateName, languageCode?, header?, bodyVariables?, buttons? }
router.post('/send-campaign', requireAdmin, async (req, res) => {
  const { recipients, templateName, languageCode, header, bodyVariables, buttons } = req.body;

  if (!Array.isArray(recipients) || recipients.length === 0) {
    return res.status(400).json({ error: '`recipients` must be a non-empty array.' });
  }
  if (!templateName) {
    return res.status(400).json({ error: '`templateName` is required.' });
  }
  if (recipients.length > 1000) {
    return res.status(400).json({ error: 'Max 1000 recipients per request.' });
  }

  try {
    const summary = await sendCampaign(recipients, {
      templateName,
      languageCode: languageCode || 'en',
      header:        header        || null,
      bodyVariables: bodyVariables || [],
      buttons:       buttons       || []
    });

    res.json({ success: true, ...summary });
  } catch (err) {
    console.error('[send-campaign]', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/whatsapp/upload-media ──────────────────────────────────────────
// 1. Saves the file to uploads/whatsapp-templates/ on the backend server.
// 2. Uploads the file to WhatsApp Cloud API /media to get a media ID (header_handle).
// Returns: { success, handle, localUrl }
router.post('/upload-media', requireAdmin, uploadMedia.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file provided.' });

  const apiOrigin = process.env.API_PUBLIC_ORIGIN || 'https://homefeet.onrender.com';
  const localUrl = `${apiOrigin}/uploads/whatsapp-templates/${req.file.filename}`;

  try {
    // Read saved file and upload to Meta WhatsApp media endpoint
    const fileBuffer = fs.readFileSync(req.file.path);
    const handle = await uploadWhatsAppMedia(fileBuffer, req.file.mimetype, req.file.originalname);
    console.log(`[upload-media] saved to disk: ${req.file.path} | Meta handle: ${handle}`);
    res.json({ success: true, handle, localUrl });
  } catch (err) {
    console.error('[upload-media]', err);
    // File is saved on disk — return localUrl even if Meta upload fails, so user isn't stuck
    res.status(500).json({ error: err.message, localUrl });
  }
});

// ── POST /api/whatsapp/submit-template ───────────────────────────────────────
// Submit a new template to Meta for review.
// Body: { name, category, languageCode, headerType, headerText, bodyText, footerText, buttons[] }
router.post('/submit-template', requireAdmin, async (req, res) => {
  const { name, category, languageCode, headerType, headerText, headerMediaHandle, bodyText, footerText, buttons } = req.body;

  if (!name || !bodyText) {
    return res.status(400).json({ error: '`name` and `bodyText` are required.' });
  }

  try {
    const result = await submitTemplate({
      name,
      category:         category         || 'MARKETING',
      languageCode:     languageCode     || 'en',
      headerType:       headerType       || '',
      headerText:       headerText       || '',
      headerMediaHandle: headerMediaHandle || '',
      bodyText,
      footerText:       footerText       || '',
      buttons:          buttons          || []
    });

    if (!result.success) {
      return res.status(502).json({ error: result.error, code: result.code, raw: result.raw });
    }

    res.json({ success: true, templateId: result.templateId, status: result.status, name: result.name });
  } catch (err) {
    console.error('[submit-template]', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PATCH /api/whatsapp/templates/:id ────────────────────────────────────────
// Update an existing template's components and re-submit for Meta review.
// Name / category / language cannot be changed — only the message body/buttons.
router.patch('/templates/:id', requireAdmin, async (req, res) => {
  const { headerType, headerText, headerMediaHandle, bodyText, footerText, buttons } = req.body;
  if (!bodyText) return res.status(400).json({ error: '`bodyText` is required.' });

  try {
    const result = await updateTemplate({
      templateId:      req.params.id,
      headerType:      headerType      || '',
      headerText:      headerText      || '',
      headerMediaHandle: headerMediaHandle || '',
      bodyText,
      footerText:      footerText      || '',
      buttons:         buttons         || []
    });
    if (!result.success) return res.status(502).json({ error: result.error, code: result.code, raw: result.raw });
    res.json({ success: true, templateId: result.templateId, status: result.status });
  } catch (err) {
    console.error('[update-template]', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/whatsapp/templates ──────────────────────────────────────────────
// List all templates (optionally filter by status=APPROVED|PENDING|REJECTED).
router.get('/templates', requireAdmin, async (req, res) => {
  try {
    const templates = await getTemplates(req.query.status || '');
    res.json({ success: true, templates });
  } catch (err) {
    console.error('[templates]', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/whatsapp/templates/:name/status ──────────────────────────────────
// Check status of a specific template by name.
router.get('/templates/:name/status', requireAdmin, async (req, res) => {
  try {
    const template = await getTemplateStatus(req.params.name);
    if (!template) return res.status(404).json({ error: 'Template not found.' });
    res.json({ success: true, template });
  } catch (err) {
    console.error('[template-status]', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || 'homefeet_whatsapp_verify';

  if (mode === 'subscribe' && token === verifyToken) {
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
});

router.post('/webhook', async (req, res) => {
  try {
    const entries = req.body?.entry || [];
    const created = [];

    for (const entry of entries) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        const contacts = value.contacts || [];
        const messages = value.messages || [];

        // Delivery reports for messages we sent (sent / delivered / read /
        // failed): record them on the marketing lead that got the welcome.
        for (const st of value.statuses || []) {
          if (!st.id || !st.status) continue;
          const err = (st.errors || [])[0];
          const errorText = err ? String(err.error_data?.details || err.title || err.message || err.code).slice(0, 300) : '';
          await MarketingLead.updateOne(
            { whatsappMessageId: st.id },
            { $set: {
              whatsappDelivery: st.status,
              whatsappDeliveryAt: st.timestamp ? new Date(Number(st.timestamp) * 1000) : new Date(),
              whatsappDeliveryError: errorText,
              whatsappDeliveryCode: err?.code ? String(err.code) : ''
            } }
          ).catch(() => {});
          await recordCampaignDelivery(st.id, st.status);
          // The same report on the chat message (welcome, reminder, alert).
          // Statuses can arrive out of order: never go back from read to delivered.
          const rank = { sent: 1, delivered: 2, read: 3, failed: 4 };
          const logged = await LeadMessage.findOne({ messageId: st.id }).select('status').lean().catch(() => null);
          if (logged && (rank[st.status] || 0) >= (rank[logged.status] || 0)) {
            await LeadMessage.updateOne({ messageId: st.id }, { $set: { status: st.status, error: errorText } }).catch(() => {});
          }
        }

        for (const message of messages) {
          const ownerPhone = message.from || contacts[0]?.wa_id || '';
          const ownerName = contacts.find((contact) => contact.wa_id === ownerPhone)?.profile?.name || contacts[0]?.profile?.name || '';
          const text = message.text?.body
            || message.image?.caption
            || message.document?.caption
            || message.video?.caption
            || message.button?.text
            || message.interactive?.button_reply?.title
            || message.interactive?.list_reply?.title
            || '';
          const mediaIds = [message.image?.id, message.document?.id, message.video?.id].filter(Boolean);

          if (!text.trim() && mediaIds.length === 0) continue;

          // Button taps ("Quick Reply" buttons) and replies to our messages are
          // conversation, never a property submission.
          const interaction = {
            from: ownerPhone,
            name: ownerName,
            text: text || (mediaIds.length ? '(sent a photo/document)' : ''),
            messageId: message.id || '',
            kind: message.type === 'button' || message.type === 'interactive' ? 'button' : 'reply',
            contextId: message.context?.id || '',
            hasMedia: mediaIds.length > 0
          };

          // 1. From a marketing lead: save it on the lead and alert the builder.
          const isLeadReply = await handleLeadReply(interaction).catch((err) => {
            console.error('Lead reply handling failed:', err.message);
            return false;
          });
          if (isLeadReply) continue;

          // 2a. A builder answering the HomeFeet campaign (interested / STOP).
          const isCampaignReply = await handleBuilderCampaignReply(interaction).catch((err) => {
            console.error('Builder campaign reply handling failed:', err.message);
            return false;
          });
          if (isCampaignReply) continue;

          // 2. From a project's builder number, or any button tap / reply to
          //    our message: log it in the project's WhatsApp conversations.
          const isInteraction = await handleOtherInteraction(interaction).catch((err) => {
            console.error('Interaction handling failed:', err.message);
            return false;
          });
          if (isInteraction) continue;

          // 3. Not a property (a short note, a number, "ok"...): keep it as a
          //    message for the admin instead of making an empty listing.
          if (!mediaIds.length && !looksLikePropertyText(text)) {
            if (!message.id || !(await LeadMessage.exists({ messageId: message.id }))) {
              const phone = '+' + String(ownerPhone).replace(/\D/g, '');
              await LeadMessage.create({ party: 'unknown', direction: 'in', kind: interaction.kind, phone, name: ownerName, text: String(text).slice(0, 1000), messageId: message.id || '', contextId: interaction.contextId }).catch(() => {});
              await WhatsAppIntake.create({ source: 'webhook', ownerPhone: phone, ownerName: ownerName || '', summary: String(text).slice(0, 2000), whatsappMessageId: message.id || '', status: 'ignored' }).catch(() => {});
              const last = lastNoteAlert.get(phone) || 0;
              if (Date.now() - last > 6 * 3600 * 1000) {
                lastNoteAlert.set(phone, Date.now());
                await alertAdmin({ companyName: ownerName || 'New number', mobile: phone }, text, 'WhatsApp message (not a property)').catch(() => {});
              }
            }
            continue;
          }

          // 4. Anything else: a new property sent to HomeFeet on WhatsApp.

          if (message.id) {
            const existing = await WhatsAppIntake.findOne({ whatsappMessageId: message.id }).select('_id');
            if (existing) continue;
          }

          const result = await createPendingPropertyFromIntake({
            summary: text || 'Property details shared through WhatsApp media. Admin review required.',
            ownerPhone,
            ownerName,
            mediaIds,
            source: 'whatsapp_webhook',
            whatsappMessageId: message.id || ''
          });
          created.push(result.property._id.toString());
        }
      }
    }

    res.json({ success: true, created });
  } catch (error) {
    console.error('WhatsApp webhook error:', error);
    res.status(500).json({ error: 'Failed to process WhatsApp webhook' });
  }
});

module.exports = router;
