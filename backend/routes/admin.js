// routes/admin.js
const { placeName } = require('../lib/placeName');
const express = require('express');
const jwt = require('jsonwebtoken');
const Property = require('../models/Property');
const User = require('../models/User');
const Interest = require('../models/Interest');
const Shortlist = require('../models/Shortlist');
const Message = require('../models/Message');
const MembershipPayment = require('../models/MembershipPayment');
const ContactInquiry = require('../models/ContactInquiry');
const WhatsAppIntake = require('../models/WhatsAppIntake');
const BuilderContact = require('../models/BuilderContact');
const { getCampaignOverview, createBuilderTemplate, sendBuilderTest, startBuilderCampaign, sendInviteToContact, setAutoInvite } = require('../lib/builderCampaign');
const Testimonial = require('../models/Testimonial');
const LoginHistory = require('../models/LoginHistory');
const { syncPropertyMarketingLeads, setPropertyMarketingSheet } = require('../lib/marketingLeads');
const {
  getMissingConfig: getMissingLeadWhatsAppConfig,
  sendTestMessage,
  sendWelcomeToLatestLead
} = require('../lib/marketingLeadWhatsApp');
const { LEAD_TEMPLATES, getLeadTemplateStatuses, ensureLeadTemplates, getWhatsAppDiagnostics } = require('../lib/leadTemplates');
const { getWriteBackConfig, setPropertySheetScript, writeBackLead, checkGoogleAccess } = require('../lib/sheetWriteBack');
const sheetsGoogle = require('../lib/sheetsGoogle');
const MarketingLead = require('../models/MarketingLead');
const { buildConversations } = require('../lib/leadConversations');

// Write every lead that already has a stage, follow-up or notes into the
// sheet. Runs in the background (Apps Script takes ~1-3s per call); returns
// how many leads were queued.
const findUpdatedLeads = (property) => MarketingLead.find({
  propertyId: String(property._id),
  $or: [{ crmStage: { $nin: ['', 'new'] } }, { nextFollowUpAt: { $ne: null } }, { 'notes.0': { $exists: true } }]
});
const backfillSheetWriteBack = async (property) => {
  const leads = await findUpdatedLeads(property);
  (async () => {
    for (const lead of leads) await writeBackLead(lead, property);
  })().catch((err) => console.error('Sheet write-back backfill failed:', err.message));
  return leads.length;
};
const { createPendingPropertyFromIntake } = require('../lib/whatsappIntake');
const { sendTodayBuilderDigest, getMissingWhatsAppConfig } = require('../lib/builderDigest');
const hyderabadBuilderContacts = require('../data/hyderabadBuilderContacts');
const mumbaiBuilderContacts = require('../data/mumbaiBuilderContacts');
const { OWNER_PLAN_TIERS } = require('../config/ownerPlans');

const campaignPlans = require('../lib/campaignPlans');
const router = express.Router();

const ADMIN_PHONES = (process.env.ADMIN_PHONES || '9014011885,7416995503')
  .split(',')
  .map((phone) => phone.trim())
  .filter(Boolean);

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'ashokreddy@inventorheads.com')
  .split(',')
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean);

const membershipMonths = {
  '3_months': 3,
  '6_months': 6,
  '12_months': 12
};

// Middleware to check if user is admin
const isAdmin = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);

    if (!user || !(user.accountType === 'admin' || ADMIN_PHONES.includes(user.phone) || ADMIN_EMAILS.includes(String(user.email || '').toLowerCase()))) {
      return res.status(403).json({ error: 'Access denied. Admin only.' });
    }

    req.user = user;
    next();
  } catch (error) {
    res.status(401).json({ error: 'Invalid token' });
  }
};

// GET all properties for admin (including pending)
router.get('/properties', isAdmin, async (req, res) => {
  try {
    const properties = await Property.find()
      .sort({ createdAt: -1 }); // Most recent first
    
    res.json(properties);
  } catch (error) {
    console.error('Error fetching properties:', error);
    res.status(500).json({ error: 'Failed to fetch properties' });
  }
});

const computePropertyExpiry = async (property, approvedAt) => {
  if (!property.userId) return null;
  const owner = await User.findById(property.userId).select('ownerPlanTier ownerPlanExpiresAt');
  if (!owner || owner.ownerPlanTier === 'none' || !owner.ownerPlanTier) return null;
  if (!owner.ownerPlanExpiresAt || new Date(owner.ownerPlanExpiresAt) <= new Date()) return null;

  const planConfig = OWNER_PLAN_TIERS[owner.ownerPlanTier];
  if (!planConfig) return null;

  const expiresAt = new Date(approvedAt);
  expiresAt.setDate(expiresAt.getDate() + planConfig.validityDays);
  return expiresAt;
};

// PATCH approve property
router.patch('/properties/:id/approve', isAdmin, async (req, res) => {
  try {
    const existing = await Property.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Property not found' });
    }

    const approvedAt = new Date();
    const expiresAt = await computePropertyExpiry(existing, approvedAt);

    const property = await Property.findByIdAndUpdate(
      req.params.id,
      { status: 'approved', rejectionReason: '', approvedAt, expiresAt },
      { new: true }
    );

    res.json({ success: true, property });
  } catch (error) {
    console.error('Error approving property:', error);
    res.status(500).json({ error: 'Failed to approve property' });
  }
});

// PATCH reject property
router.patch('/properties/:id/reject', isAdmin, async (req, res) => {
  try {
    const { reason } = req.body;
    const property = await Property.findByIdAndUpdate(
      req.params.id,
      { status: 'rejected', rejectionReason: reason || 'Listing did not meet platform requirements.' },
      { new: true }
    );

    if (!property) {
      return res.status(404).json({ error: 'Property not found' });
    }

    res.json({ success: true, property });
  } catch (error) {
    console.error('Error rejecting property:', error);
    res.status(500).json({ error: 'Failed to reject property' });
  }
});

// PUT marketing leads Google Sheet link for a project, then sync it.
// An empty url unlinks the sheet and removes its imported leads.
router.put('/properties/:id/marketing-sheet', isAdmin, async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });

    try {
      const result = await setPropertyMarketingSheet(property, req.body?.url);
      res.json({ success: true, ...result, property });
    } catch (syncErr) {
      // A saved link that failed to import keeps its error on the property
      // so admin can see why (usually sharing settings).
      res.status(syncErr.status || 422).json({ error: syncErr.message, property });
    }
  } catch (error) {
    console.error('Error saving marketing sheet:', error);
    res.status(500).json({ error: 'Failed to save marketing sheet link' });
  }
});

// GET whether sheet write-back is set up, and the service account email
// admins must share each leads sheet with (as Editor).
router.get('/marketing-sheet-writeback', isAdmin, async (_req, res) => {
  res.json(await getWriteBackConfig());
});

// ---------- Google sign-in for sheet write-back ----------
// ?propertyId= signs in that project's own Google account; without it, the
// default account every other project uses. Changing the default never
// changes projects that have their own account.
router.get('/sheets-google/start', isAdmin, async (req, res) => {
  try {
    const pid = String(req.query.propertyId || '');
    if (pid && !(require('mongoose').isValidObjectId(pid) && await Property.exists({ _id: pid }))) {
      return res.status(404).json({ error: 'Property not found' });
    }
    res.json({ url: sheetsGoogle.connectUrl(req.user._id, pid) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Could not start Google sign-in' });
  }
});

// Which projects use the default account, and can it edit their sheets?
// Updates their write-back status. Projects with their own account or an
// Apps Script are left alone.
const checkDefaultAccess = async () => {
  const projects = await Property.find({
    marketingSheetUrl: { $nin: ['', null] },
    marketingSheetScriptLinked: { $ne: true },
    marketingSheetGoogleEmail: { $in: ['', null] }
  }).limit(50);
  const ok = [];
  const notShared = [];
  for (const p of projects) {
    const check = await checkGoogleAccess(p);
    if (check.ok) ok.push(p.projectName);
    else notShared.push(p.projectName);
    p.marketingSheetWriteBackStatus = check.status;
    p.marketingSheetWriteBackMessage = check.message;
    await p.save().catch(() => {});
  }
  return { ok, notShared };
};

// Google sends the browser here after sign-in (no auth header).
router.get('/sheets-google/callback', async (req, res) => {
  const { SITE } = require('../lib/adsConfig');
  const back = (q) => res.redirect(`${SITE()}/admin?${new URLSearchParams({ sheetsGoogle: '1', ...q })}`);
  if (req.query.error) {
    return back(req.query.error === 'access_denied'
      ? { status: 'cancelled' }
      : { status: 'error', message: String(req.query.error_description || req.query.error).slice(0, 200) });
  }
  try {
    const conn = await sheetsGoogle.finishConnect(req.query.code, req.query.state);
    if (!conn.propertyId) {
      await sheetsGoogle.setDefault(conn);
      const { ok, notShared } = await checkDefaultAccess();
      return back({
        status: notShared.length ? 'warn' : 'ok',
        email: conn.email,
        message: notShared.length
          ? `${conn.email} cannot edit the sheet of ${notShared.join(', ')} yet - share ${notShared.length === 1 ? 'it' : 'them'} with ${conn.email} as Editor.${ok.length ? ` Working for ${ok.join(', ')}.` : ''}`
          : (ok.length ? `Working for ${ok.join(', ')}.` : '')
      });
    }
    const property = await Property.findById(conn.propertyId).select('+marketingSheetScriptUrl');
    if (!property) return back({ status: 'error', message: 'Project not found' });
    sheetsGoogle.setProjectAccount(property, conn);
    const check = await checkGoogleAccess(property);
    property.marketingSheetWriteBackStatus = check.status;
    property.marketingSheetWriteBackMessage = check.message;
    await property.save();
    const backfill = check.status === 'ok' ? await backfillSheetWriteBack(property) : 0;
    back({
      status: check.ok ? 'ok' : 'warn',
      email: conn.email,
      project: property.projectName || '',
      message: check.ok
        ? (backfill ? `Writing ${backfill} updated lead${backfill === 1 ? '' : 's'} into the sheet now.` : '')
        : check.message
    });
  } catch (err) {
    console.error('[sheets google connect]', err.message);
    back({ status: 'error', message: String(err.message || 'Google sign-in failed').slice(0, 200) });
  }
});

router.post('/sheets-google/default/disconnect', isAdmin, async (_req, res) => {
  await sheetsGoogle.clearDefault();
  res.json({ success: true, message: 'Default Google account disconnected. Projects with their own account keep it.' });
});

// Project goes back to the default account.
router.post('/properties/:id/sheets-google/use-default', isAdmin, async (req, res) => {
  try {
    const property = await Property.findById(req.params.id).select('+marketingSheetScriptUrl');
    if (!property) return res.status(404).json({ error: 'Property not found' });
    sheetsGoogle.clearProjectAccount(property);
    const check = await checkGoogleAccess(property);
    property.marketingSheetWriteBackStatus = property.marketingSheetScriptLinked ? property.marketingSheetWriteBackStatus : check.status;
    property.marketingSheetWriteBackMessage = property.marketingSheetScriptLinked ? property.marketingSheetWriteBackMessage : check.message;
    await property.save();
    const def = await sheetsGoogle.getDefault();
    res.json({
      success: true,
      message: def ? `Now using the default Google account (${def.email}).${check.ok ? '' : ` ${check.message}`}` : 'Own Google account removed. No default Google account is connected.',
      property
    });
  } catch (error) {
    console.error('Error resetting sheet Google account:', error);
    res.status(500).json({ error: 'Failed to switch to the default Google account' });
  }
});

// POST write every lead's stage/notes into the project's sheet now, and say
// how it went. Stops at the first lead if the sheet is not reachable at all
// (not shared / not set up), so admin sees why straight away.
router.post('/properties/:id/marketing-sheet-writeback/run', isAdmin, async (req, res) => {
  try {
    const property = await Property.findById(req.params.id).select('+marketingSheetScriptUrl');
    if (!property) return res.status(404).json({ error: 'Property not found' });
    const leads = await findUpdatedLeads(property);
    if (!leads.length) return res.json({ success: true, message: 'No leads have a stage, follow-up or notes yet.', property });
    let ok = 0;
    let missing = 0;
    for (const lead of leads) {
      const result = await writeBackLead(lead, property);
      if (result.status === 'ok') ok += 1;
      else if (['not_shared', 'not_configured'].includes(result.status)) {
        return res.status(422).json({ error: result.message, property });
      } else missing += 1;
    }
    const message = `Wrote ${ok} lead${ok === 1 ? '' : 's'} into the sheet${missing ? `; ${missing} not found in the sheet (no matching phone number)` : ''}.`;
    res.json({ success: true, message, property });
  } catch (error) {
    console.error('Error writing leads to sheet:', error);
    res.status(500).json({ error: 'Failed to write leads to the sheet' });
  }
});

// PUT the project's write-back Apps Script web app URL { url }; empty unlinks.
// The script is checked (it must be HomeFeet's, in this project's sheet).
router.put('/properties/:id/marketing-sheet-script', isAdmin, async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });
    try {
      const result = await setPropertySheetScript(property, req.body?.url);
      // Send stages/notes already entered before the script was connected.
      const backfill = result.unlinked ? 0 : await backfillSheetWriteBack(property);
      res.json({ success: true, ...result, backfill, property });
    } catch (linkErr) {
      res.status(linkErr.status || 422).json({ error: linkErr.message, property });
    }
  } catch (error) {
    console.error('Error saving sheet script:', error);
    res.status(500).json({ error: 'Failed to save Apps Script URL' });
  }
});

// PATCH auto WhatsApp for a project's new marketing leads { enabled }.
// Switching on starts the clock: only leads arriving after now are messaged.
router.patch('/properties/:id/marketing-auto-whatsapp', isAdmin, async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });
    const enabled = Boolean(req.body?.enabled);
    if (enabled && !property.marketingSheetUrl) {
      return res.status(400).json({ error: 'Link a leads sheet for this project first.' });
    }
    if (enabled && !property.marketingAutoWhatsApp) property.marketingAutoWhatsAppSince = new Date();
    property.marketingAutoWhatsApp = enabled;
    await property.save();
    res.json({ success: true, property, ...leadWhatsAppSetup() });
  } catch (error) {
    console.error('Error updating auto WhatsApp:', error);
    res.status(500).json({ error: 'Failed to update auto WhatsApp' });
  }
});

// PATCH a project's lead WhatsApp settings
// { followUpReminders?: boolean, whatsappNumber?: string }
router.patch('/properties/:id/marketing-whatsapp-settings', isAdmin, async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });
    if (req.body?.followUpReminders !== undefined) {
      const enabled = Boolean(req.body.followUpReminders);
      if (enabled && !property.marketingSheetUrl) {
        return res.status(400).json({ error: 'Link a leads sheet for this project first.' });
      }
      property.marketingFollowUpReminders = enabled;
    }
    if (req.body?.whatsappNumber !== undefined) {
      const raw = String(req.body.whatsappNumber || '').trim();
      const digits = raw.replace(/\D/g, '');
      if (raw && !(digits.length === 10 || (digits.length === 12 && digits.startsWith('91')))) {
        return res.status(400).json({ error: 'Enter a 10-digit Indian mobile number (WhatsApp).' });
      }
      property.marketingWhatsAppNumber = raw ? `+91${digits.slice(-10)}` : '';
    }
    await property.save();
    res.json({ success: true, property, ...leadWhatsAppSetup() });
  } catch (error) {
    console.error('Error updating lead WhatsApp settings:', error);
    res.status(500).json({ error: 'Failed to update WhatsApp settings' });
  }
});

// The three lead WhatsApp templates (one generic set for every project) with
// their live status in Meta.
const templatesPayload = (statuses) => ({
  missingConfig: getMissingLeadWhatsAppConfig(),
  templates: Object.entries(LEAD_TEMPLATES).map(([key, t]) => ({
    key,
    name: statuses[key]?.name || t.name,
    purpose: t.purpose,
    category: t.category,
    header: t.headerImage ? 'IMAGE' : '',
    body: t.body,
    status: statuses[key]?.status || 'UNKNOWN',
    reason: statuses[key]?.reason || ''
  }))
});
// Settings changes kick off template creation in the background, so a
// project switched on needs nothing else from the admin.
const leadWhatsAppSetup = () => {
  ensureLeadTemplates({ auto: true }).catch(() => {});
  return { whatsappMissingConfig: getMissingLeadWhatsAppConfig() };
};
router.get('/marketing-whatsapp-templates', isAdmin, async (req, res) => {
  try {
    const statuses = await getLeadTemplateStatuses({ fresh: req.query.fresh === '1' });
    // Which WhatsApp account and number are used, and anything set up wrong.
    const diagnostics = await getWhatsAppDiagnostics().catch((err) => ({ ok: false, problems: [err.message] }));
    res.json({ ...templatesPayload(statuses), diagnostics });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST send this project's real lead WhatsApp to a test number now
// { phone, kind: 'welcome' | 'reminder' }.
router.post('/properties/:id/marketing-whatsapp-test', isAdmin, async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });
    const result = await sendTestMessage(property, req.body?.phone, req.body?.kind);
    if (!result.ok) return res.status(422).json({ error: result.error });
    res.json({ success: true, message: `Sent the ${result.template} message to +${result.to}. It should arrive on WhatsApp within a minute.`, messageId: result.messageId });
  } catch (error) {
    console.error('Error sending test WhatsApp:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST send the real welcome WhatsApp to this project's newest lead only.
// GET a project's WhatsApp conversations, split into customers (one thread
// per lead) and the builder/owner. Newest threads first.
router.get('/properties/:id/whatsapp-conversations', isAdmin, async (req, res) => {
  try {
    res.json(await buildConversations(req.params.id));
  } catch (error) {
    console.error('Error loading WhatsApp conversations:', error);
    res.status(500).json({ error: 'Failed to load WhatsApp conversations' });
  }
});

router.post('/properties/:id/marketing-whatsapp-latest', isAdmin, async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });
    const result = await sendWelcomeToLatestLead(property);
    if (!result.ok) return res.status(422).json({ error: result.error });
    const l = result.lead;
    res.json({
      success: true,
      message: `Sent the welcome message to the latest lead: ${l.name || 'lead'} (${l.phone}). Meta accepted it (id ${l.whatsappMessageId}). The lead card shows Delivered / Read once WhatsApp reports back.`
    });
  } catch (error) {
    console.error('Error sending welcome to latest lead:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST create any of the three templates that do not exist in Meta yet.
router.post('/marketing-whatsapp-templates/create', isAdmin, async (_req, res) => {
  try {
    const { statuses, created, errors } = await ensureLeadTemplates();
    const diagnostics = await getWhatsAppDiagnostics().catch((err) => ({ ok: false, problems: [err.message] }));
    res.json({ ...templatesPayload(statuses), created, errors, diagnostics });
  } catch (error) {
    console.error('Error creating lead templates:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST re-sync a project's marketing leads sheet
router.post('/properties/:id/marketing-sheet/sync', isAdmin, async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });
    try {
      const result = await syncPropertyMarketingLeads(property);
      res.json({ success: true, ...result, property });
    } catch (syncErr) {
      res.status(422).json({ error: syncErr.message, property });
    }
  } catch (error) {
    console.error('Error syncing marketing sheet:', error);
    res.status(500).json({ error: 'Sync failed' });
  }
});

// POST give a builder / owner an email + password login for this property
// { email, password, name?, company?, phone?, overwritePassword? }
// Creates the account (or updates the one with that email) and moves the
// property under it, so they log in and see it on their Dashboard.
router.post('/properties/:id/give-login', isAdmin, async (req, res) => {
  try {
    const bcrypt = require('bcryptjs');
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();
    const company = String(req.body?.company || '').trim();
    const phone = String(req.body?.phone || '').replace(/\D/g, '').slice(-10);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    if (password && password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    if (req.body?.phone && !/^\d{10}$/.test(phone)) return res.status(400).json({ error: 'Mobile number must be 10 digits' });

    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });

    let user = await User.findOne({ email }).select('+password');
    if (user && ['admin'].includes(user.accountType)) return res.status(400).json({ error: 'This email belongs to an admin account' });
    // Existing login + a password typed in: ask before changing it. Existing
    // login + no password: just move the property (password unchanged).
    if (user && user.password && password && !req.body?.overwritePassword) {
      return res.status(409).json({ error: `${email} already has a login. Change its password and move this property to it? (Cancel, then leave Password empty to move the property without changing the password.)`, needsOverwrite: true });
    }
    if (!user && !password) return res.status(400).json({ error: 'This email has no login yet: enter a password (min 6 characters)' });
    if (user && !user.password && !password) return res.status(400).json({ error: 'This account has no password yet: enter one (min 6 characters)' });
    // The mobile belongs to another account (e.g. they once logged in with
    // OTP): after the admin confirms, that account's properties move to this
    // login and that account is removed (kept, without the mobile, if it has
    // payments / AI calling / team / ads, so nothing paid is lost).
    let phoneOwner = null;
    if (phone) {
      phoneOwner = await User.findOne({ phone }).lean();
      if (phoneOwner && user && String(phoneOwner._id) === String(user._id)) phoneOwner = null;
      if (phoneOwner && phoneOwner.accountType === 'admin') return res.status(400).json({ error: 'That mobile number belongs to an admin account' });
      if (phone && user && /^\d{10}$/.test(user.phone || '') && user.phone !== phone) {
        return res.status(400).json({ error: `${email} already has a different mobile (${user.phone}).` });
      }
      if (phoneOwner && !req.body?.replacePhoneOwner) {
        const count = await Property.countDocuments({ $or: [{ userId: String(phoneOwner._id) }, { phone }] });
        const who = [[phoneOwner.firstName, phoneOwner.lastName].filter(Boolean).join(' '), phoneOwner.email, phoneOwner.accountType].filter(Boolean).join(', ');
        return res.status(409).json({
          phoneTaken: true,
          error: `${phone} is used by another account (${who || 'no name'}; ${count} propert${count === 1 ? 'y' : 'ies'}). Move its properties to ${email} and remove that account?`
        });
      }
    }
    const companyName = company || property.companyName || '';
    const nameParts = (name || companyName || 'Builder').split(/\s+/);
    const created = !user;
    const passwordChanged = Boolean(password);
    if (!user) {
      user = new User({
        firstName: nameParts[0], lastName: nameParts.slice(1).join(' '), email,
        accountType: property.propertyShareOption === 'owner' ? 'owner' : 'builder',
        isVerified: true, builderCompanyName: companyName, builderSubscriptionPlan: 'none',
        password: await bcrypt.hash(password, 10)
      });
      await user.save(); // the mobile is set below, after any other account frees it
    } else {
      // Existing account: set only these fields. A full save re-checks every
      // field, and older accounts can hold data that no longer passes.
      const set = { isVerified: true };
      if (name) Object.assign(set, { firstName: nameParts[0], lastName: nameParts.slice(1).join(' ') });
      if (companyName && !user.builderCompanyName) set.builderCompanyName = companyName;
      if (password) set.password = await bcrypt.hash(password, 10);
      await User.updateOne({ _id: user._id }, { $set: set });
      Object.assign(user, set);
    }

    // Free the mobile from the other account, move its properties here.
    let phoneNote = '';
    if (phoneOwner) {
      const otherId = String(phoneOwner._id);
      const theirs = await Property.find({ $or: [{ userId: otherId }, { phone }] }).select('_id').lean();
      const ids = theirs.map((x) => x._id);
      await Property.updateMany({ _id: { $in: ids } }, { $set: { userId: String(user._id), phone } });
      await Interest.updateMany({ propertyId: { $in: ids } }, { $set: { ownerId: String(user._id) } });
      const aiNote = await aiCallsLib().moveAiCalling(otherId, user._id).catch((e) => `AI calling not moved: ${e.message}`);
      if (aiNote) phoneNote += ` ${aiNote}`;
      const [ai, team, ads, ownerPays, memberPays] = await Promise.all([
        require('../models/AiCallSettings').exists({ builderUserId: otherId }),
        require('../models/TeamMember').exists({ builderUserId: otherId }),
        require('../models/AdCampaign').exists({ ownerUserId: otherId }),
        require('../models/OwnerPlanPayment').exists({ user: phoneOwner._id, status: 'paid' }),
        MembershipPayment.exists({ user: phoneOwner._id, status: 'paid' })
      ]);
      const keep = ai || team || ads || ownerPays || memberPays || (phoneOwner.campaignPlan?.payments || []).length > 0;
      if (keep) {
        await User.updateOne({ _id: phoneOwner._id }, { $unset: { phone: 1 } });
        phoneNote += ` Moved ${ids.length} propert${ids.length === 1 ? 'y' : 'ies'} from the other account; it was kept (it has payments / AI calling / team / ads) but no longer uses ${phone}.`;
      } else {
        await Promise.all([
          BuilderContact.updateMany({ loginUserId: otherId }, { $set: { loginUserId: String(user._id) } }),
          Shortlist.updateMany({ userId: otherId }, { $set: { userId: String(user._id) } }).catch(() => null),
          User.deleteOne({ _id: phoneOwner._id })
        ]);
        phoneNote += ` Moved ${ids.length} propert${ids.length === 1 ? 'y' : 'ies'} from the other account and removed it.`;
      }
      console.log(`[admin] mobile ${phone} moved from user ${otherId} to ${email}${keep ? ' (old account kept)' : ' (old account removed)'}`);
    }
    if (phone && user.phone !== phone && !/^\d{10}$/.test(user.phone || '')) { // none yet, or an invalid old value
      await User.updateOne({ _id: user._id }, { $set: { phone } });
      user.phone = phone;
    }

    // Update only these fields: a full save would re-check every required
    // field, and older listings may be missing some (e.g. landmark).
    const previousUserId = property.userId;
    const move = { userId: String(user._id) };
    if (user.phone) move.phone = user.phone;
    if (company && !property.companyName) move.companyName = company;
    await Property.updateOne({ _id: property._id }, { $set: move });
    await Interest.updateMany({ propertyId: property._id }, { $set: { ownerId: String(user._id) } });
    Object.assign(property, move);
    const prevAiNote = previousUserId && String(previousUserId) !== String(user._id)
      ? await aiCallsLib().moveAiCalling(previousUserId, user._id).catch((e) => `AI calling not moved: ${e.message}`) : '';
    console.log(`[admin] property ${property._id} login given to ${email} (was user ${previousUserId})`);

    res.json({
      success: true, created,
      message: `${property.projectName || 'This property'} is now under ${email}${created ? ' (new login created)' : passwordChanged ? ' (password changed)' : ' (password unchanged)'}. It shows in their Posted Properties after they log in with email + password${user.phone ? ` or mobile ${user.phone} + OTP` : ''}.${phoneNote}${prevAiNote ? ` ${prevAiNote}` : ''}`,
      user: { _id: user._id, email: user.email, firstName: user.firstName, accountType: user.accountType },
      property: { _id: property._id, userId: property.userId }
    });
  } catch (error) {
    console.error('Error giving property login:', error);
    res.status(error.code === 11000 ? 400 : 500).json({ error: error.code === 11000 ? 'That email or mobile is already used by another account' : `Failed: ${error.message || 'unknown error'}` });
  }
});

// DELETE property (admin-only, e.g. when listing details are not proper)
router.delete('/properties/:id', isAdmin, async (req, res) => {
  try {
    const property = await Property.findByIdAndDelete(req.params.id);
    if (!property) {
      return res.status(404).json({ error: 'Property not found' });
    }

    res.json({ success: true, message: 'Property deleted successfully' });
  } catch (error) {
    console.error('Error deleting property:', error);
    res.status(500).json({ error: 'Failed to delete property' });
  }
});

router.get('/users', isAdmin, async (req, res) => {
  try {
    const autoApprovalCutoff = new Date(Date.now() - 60 * 1000);
    await User.updateMany(
      {
        accountType: 'builder',
        builderVerificationStatus: 'pending',
        builderCompanyName: { $exists: true, $ne: '' },
        createdAt: { $lte: autoApprovalCutoff }
      },
      {
        $set: {
          builderVerificationStatus: 'approved',
          builderRejectionReason: ''
        }
      }
    );

    const users = await User.find().sort({ createdAt: -1 }).lean();
    const userIds = users.map((user) => String(user._id));
    const phones = users.map((user) => normalizePhone(user.phone)).filter(Boolean);
    const listedProperties = await Property.find({
      $or: [
        { userId: { $in: userIds } },
        { phone: { $in: phones } }
      ]
    }).select('_id userId phone').lean();

    const usersWithListingCounts = users.map((user) => {
      const userId = String(user._id);
      const phone = normalizePhone(user.phone);
      const propertyIds = new Set();

      listedProperties.forEach((property) => {
        const propertyPhone = normalizePhone(property.phone);
        if (String(property.userId || '') === userId || (phone && propertyPhone === phone)) {
          propertyIds.add(String(property._id));
        }
      });

      return {
        ...user,
        propertyListingCount: propertyIds.size
      };
    });

    res.json(usersWithListingCounts);
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// POST /api/admin/lead-buyers/sync { dryRun? } - add buyer accounts from marketing leads now.
router.post('/lead-buyers/sync', isAdmin, async (req, res) => {
  try { res.json(await require('../lib/leadBuyers').syncLeadBuyers({ dryRun: Boolean(req.body?.dryRun) })); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// Site Visits: each visit's IP address, city / region / country, page and device.
router.get('/site-visits', isAdmin, async (req, res) => {
  try {
    const { range, date, q, limit } = req.query;
    res.json(await require('../lib/siteVisits').listSiteVisits({ range: String(range || '7'), date: String(date || ''), q: String(q || ''), limit }));
  } catch (err) {
    console.error('Site visits error:', err);
    res.status(500).json({ error: 'Failed to load site visits' });
  }
});

// AD Video Maker music library: upload / remove background tracks.
const AUDIO_TYPES = { 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/aac': '.aac', 'audio/ogg': '.ogg' };
const musicUpload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } }).single('file');
router.post('/ad-music', isAdmin, (req, res) => {
  musicUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The music file is larger than 15 MB.' : err.message });
      const file = req.file;
      if (!file) return res.status(400).json({ error: 'Choose a music file.' });
      const ext = AUDIO_TYPES[String(file.mimetype).toLowerCase()];
      if (!ext) return res.status(400).json({ error: 'Use an MP3, WAV, M4A, AAC or OGG file.' });
      const title = String(req.body?.title || file.originalname.replace(/\.[^.]+$/, '')).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 80);
      if (!title) return res.status(400).json({ error: 'Give the track a name.' });
      const mongoose = require('mongoose');
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
      const fileId = await new Promise((resolve, reject) => {
        const stream = bucket.openUploadStream(`admusic_${Date.now()}${ext}`, { contentType: file.mimetype === 'audio/mp3' ? 'audio/mpeg' : file.mimetype, metadata: { adMusic: true, originalName: file.originalname } });
        stream.on('error', reject);
        stream.on('finish', () => resolve(stream.id.toString()));
        stream.end(file.buffer);
      });
      const { API_ORIGIN } = require('../lib/adsConfig');
      const track = await require('../models/AdMusicTrack').create({ title, mood: String(req.body?.mood || '').trim().slice(0, 40), url: `${API_ORIGIN()}/api/files/${fileId}`, fileId, size: file.size, uploadedBy: req.user?.phone || req.user?.email || '' });
      res.json({ track: { id: String(track._id), title: track.title, mood: track.mood, url: track.url } });
    } catch (e) {
      console.error('Ad music upload error:', e);
      res.status(500).json({ error: 'Could not upload the music. Please try again.' });
    }
  });
});
router.delete('/ad-music/:id', isAdmin, async (req, res) => {
  try {
    const AdMusicTrack = require('../models/AdMusicTrack');
    const track = await AdMusicTrack.findById(req.params.id);
    if (!track) return res.status(404).json({ error: 'Track not found' });
    const mongoose = require('mongoose');
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
    await bucket.delete(new mongoose.Types.ObjectId(track.fileId)).catch(() => {});
    await track.deleteOne();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Could not remove the track.' });
  }
});

// AD Video Maker reference library: example ad videos builders pick for the AI Director.
const VIDEO_TYPES = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' };
const refUpload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 60 * 1024 * 1024 } }).single('file');
router.post('/ad-references', isAdmin, (req, res) => {
  refUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The video is larger than 60 MB.' : err.message });
      const file = req.file;
      if (!file) return res.status(400).json({ error: 'Choose a video file.' });
      const ext = VIDEO_TYPES[String(file.mimetype).toLowerCase()];
      if (!ext) return res.status(400).json({ error: 'Use an MP4, WebM or MOV video.' });
      const refs = require('../lib/adReferences');
      const frames = refs.checkFrames(req.body?.frames);
      if (!frames) return res.status(400).json({ error: 'Could not read pictures from this video. Please try another video.' });
      const title = refs.clean(req.body?.title || file.originalname.replace(/\.[^.]+$/, ''), 80);
      if (!title) return res.status(400).json({ error: 'Give the reference video a name.' });
      const mongoose = require('mongoose');
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
      const fileId = await new Promise((resolve, reject) => {
        const stream = bucket.openUploadStream(`adref_${Date.now()}${ext}`, { contentType: file.mimetype, metadata: { adReference: true, originalName: file.originalname } });
        stream.on('error', reject);
        stream.on('finish', () => resolve(stream.id.toString()));
        stream.end(file.buffer);
      });
      const { API_ORIGIN } = require('../lib/adsConfig');
      const seconds = Math.max(0, Math.min(600, Number(req.body?.seconds) || 0));
      const doc = await require('../models/AdReferenceVideo').create({ title, notes: refs.clean(req.body?.notes, 400), url: `${API_ORIGIN()}/api/files/${fileId}`, fileId, size: file.size, seconds, frames, uploadedBy: req.user?.phone || req.user?.email || '' });
      // Gemini watches the video in the background and saves its style recipe
      const style = require('../lib/adRefStyle');
      let status = '';
      if (process.env.GEMINI_API_KEY) { status = 'pending'; setImmediate(() => style.analyseReference(doc._id, file.buffer, file.mimetype)); }
      res.json({ reference: { ...refs.view(doc), styleStatus: status } });
    } catch (e) {
      console.error('Ad reference upload error:', e);
      res.status(500).json({ error: 'Could not upload the video. Please try again.' });
    }
  });
});
// Watch a reference video again and rewrite its style recipe (waits for Gemini).
router.post('/ad-references/:id/analyse', isAdmin, async (req, res) => {
  try {
    const Ref = require('../models/AdReferenceVideo');
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(404).json({ error: 'Reference video not found' });
    const doc = await Ref.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Reference video not found' });
    if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: 'Gemini is not set up on the server (GEMINI_API_KEY).' });
    const mongoose = require('mongoose');
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
    const fileDoc = await bucket.find({ _id: new mongoose.Types.ObjectId(doc.fileId) }).next();
    const chunks = [];
    await new Promise((resolve, reject) => bucket.openDownloadStream(new mongoose.Types.ObjectId(doc.fileId)).on('data', (c) => chunks.push(c)).on('error', reject).on('end', resolve));
    const style = await require('../lib/adRefStyle').analyseReference(doc._id, Buffer.concat(chunks), fileDoc?.contentType || 'video/mp4');
    const fresh = await Ref.findById(doc._id).lean();
    const shown = require('../lib/adReferences').view(fresh, { admin: true });
    if (!style) return res.status(502).json({ error: 'Gemini could not read the style of this video' + (fresh?.styleError ? ': ' + fresh.styleError : '. Please try again later.'), reference: shown });
    res.json({ reference: shown });
  } catch (e) {
    console.error('Ad reference analyse error:', e);
    res.status(500).json({ error: 'Could not read the style of this video. Please try again.' });
  }
});
router.delete('/ad-references/:id', isAdmin, async (req, res) => {
  try {
    const Ref = require('../models/AdReferenceVideo');
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(404).json({ error: 'Reference video not found' });
    const doc = await Ref.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Reference video not found' });
    const mongoose = require('mongoose');
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
    await bucket.delete(new mongoose.Types.ObjectId(doc.fileId)).catch(() => {});
    await doc.deleteOne();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Could not remove the reference video.' });
  }
});

// Banner & Brochure Studio: template library the admin builds (used by the
// user-facing studio). Layout is plain JSON; background images go to GridFS.
router.get('/creative-templates', isAdmin, async (_req, res) => {
  try {
    const list = await require('../models/CreativeTemplate').find({}).sort({ order: 1, createdAt: -1 }).lean();
    res.json({ templates: list.map((t) => ({ ...t, id: String(t._id) })) });
  } catch (e) { res.status(500).json({ error: 'Could not load templates.' }); }
});
router.post('/creative-templates', isAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    if (!['banner', 'brochure'].includes(b.kind)) return res.status(400).json({ error: 'Pick banner or brochure.' });
    if (!Array.isArray(b.pages) || !b.pages.length || b.pages.length > 12) return res.status(400).json({ error: 'A template needs 1–12 pages.' });
    const CreativeTemplate = require('../models/CreativeTemplate');
    const doc = {
      kind: b.kind, name: String(b.name || 'Template').slice(0, 80), category: String(b.category || '').slice(0, 40),
      theme: String(b.theme || 'teal').slice(0, 30), pages: b.pages, active: b.active !== false,
      order: Number(b.order) || 0, uploadedBy: req.user?.phone || req.user?.email || ''
    };
    const saved = b.id ? await CreativeTemplate.findByIdAndUpdate(b.id, doc, { new: true }) : await CreativeTemplate.create(doc);
    if (!saved) return res.status(404).json({ error: 'Template not found.' });
    res.json({ template: { ...saved.toObject(), id: String(saved._id) } });
  } catch (e) { console.error('creative-template save', e); res.status(500).json({ error: 'Could not save the template.' }); }
});
router.delete('/creative-templates/:id', isAdmin, async (req, res) => {
  try { await require('../models/CreativeTemplate').findByIdAndDelete(req.params.id).catch(() => {}); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'Could not delete the template.' }); }
});
const tmplBgUpload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 12 * 1024 * 1024 } }).single('file');
router.post('/creative-templates/bg', isAdmin, (req, res) => {
  tmplBgUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: 'The image is too large (max 12 MB).' });
      const file = req.file;
      if (!file || !/^image\//.test(file.mimetype)) return res.status(400).json({ error: 'Upload an image file.' });
      const mongoose = require('mongoose');
      const { API_ORIGIN } = require('../lib/adsConfig');
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
      const up = bucket.openUploadStream(file.originalname || 'template-bg', { contentType: file.mimetype });
      up.end(file.buffer);
      up.on('finish', () => res.json({ url: `${API_ORIGIN()}/api/files/${up.id}`, fileId: String(up.id) }));
      up.on('error', () => res.status(500).json({ error: 'Upload failed.' }));
    } catch (e) { console.error('template bg upload', e); res.status(500).json({ error: 'Upload failed.' }); }
  });
});

// Reference banners/brochures: plain images the admin uploads for inspiration
// (no editor). Builders browse them and recreate the look with their own photos.
router.get('/creative-references', isAdmin, async (_req, res) => {
  try {
    const list = await require('../models/CreativeReference').find({}).sort({ order: 1, createdAt: -1 }).lean();
    res.json({ references: list.map((r) => ({ ...r, id: String(r._id) })) });
  } catch (e) { res.status(500).json({ error: 'Could not load references.' }); }
});
const refImgUpload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 12 * 1024 * 1024 } }).single('file');
router.post('/creative-references', isAdmin, (req, res) => {
  refImgUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: 'The image is too large (max 12 MB).' });
      const file = req.file;
      if (!file || !/^image\//.test(file.mimetype)) return res.status(400).json({ error: 'Upload an image file.' });
      const kind = ['banner', 'brochure'].includes(req.body?.kind) ? req.body.kind : 'banner';
      const mongoose = require('mongoose');
      const { API_ORIGIN } = require('../lib/adsConfig');
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
      const up = bucket.openUploadStream(file.originalname || 'reference', { contentType: file.mimetype });
      up.end(file.buffer);
      up.on('finish', async () => {
        const doc = await require('../models/CreativeReference').create({
          kind, title: String(req.body?.title || '').slice(0, 80), note: String(req.body?.note || '').slice(0, 200),
          url: `${API_ORIGIN()}/api/files/${up.id}`, fileId: String(up.id), uploadedBy: req.user?.phone || req.user?.email || ''
        });
        res.json({ reference: { ...doc.toObject(), id: String(doc._id) } });
      });
      up.on('error', () => res.status(500).json({ error: 'Upload failed.' }));
    } catch (e) { console.error('creative-reference upload', e); res.status(500).json({ error: 'Upload failed.' }); }
  });
});
router.delete('/creative-references/:id', isAdmin, async (req, res) => {
  try {
    const Ref = require('../models/CreativeReference');
    const doc = await Ref.findById(req.params.id).catch(() => null);
    if (doc) {
      const mongoose = require('mongoose');
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
      if (/^[a-f0-9]{24}$/i.test(doc.fileId)) await bucket.delete(new mongoose.Types.ObjectId(doc.fileId)).catch(() => {});
      await doc.deleteOne();
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Could not delete the reference.' }); }
});

// GET recent login history for all users
router.get('/login-history', isAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 200, 500);
    const entries = await LoginHistory.find().sort({ loggedInAt: -1 }).limit(limit).lean();
    res.json(entries);
  } catch (error) {
    console.error('Error fetching login history:', error);
    res.status(500).json({ error: 'Failed to fetch login history' });
  }
});

// GET log of buyers/builders who unlocked an owner's contact details, for admin oversight
router.get('/owner-contact-access', isAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 200, 500);
    const interests = await Interest.find({ contactUnlocked: true })
      .populate('propertyId', 'projectName companyName city locality')
      .sort({ contactUnlockedAt: -1 })
      .limit(limit)
      .lean();

    const buyerIds = [...new Set(interests.map((entry) => entry.userId).filter(Boolean))];
    const buyers = await User.find({ _id: { $in: buyerIds } })
      .select('firstName lastName phone email accountType')
      .lean();
    const buyersById = new Map(buyers.map((buyer) => [String(buyer._id), buyer]));

    const entries = interests.map((entry) => {
      const buyer = buyersById.get(String(entry.userId));
      const property = entry.propertyId;
      return {
        _id: entry._id,
        propertyId: property?._id || entry.propertyId || null,
        propertyName: property?.projectName || property?.companyName || 'Untitled property',
        propertyLocation: placeName(property?.locality, property?.city),
        buyerName: buyer ? `${buyer.firstName || ''} ${buyer.lastName || ''}`.trim() : '',
        buyerPhone: buyer?.phone || '',
        buyerEmail: buyer?.email || '',
        buyerAccountType: buyer?.accountType || '',
        unlockedVia: entry.unlockedVia,
        accessedAt: entry.contactUnlockedAt || entry.respondedAt || entry.timestamp
      };
    });

    res.json(entries);
  } catch (error) {
    console.error('Error fetching owner contact access log:', error);
    res.status(500).json({ error: 'Failed to fetch owner contact access log' });
  }
});

const normalizePhone = (value = '') =>
  String(value || '').replace(/\D/g, '').slice(-10);

const normalizeImportKey = (value = '') =>
  String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const getImportValue = (row = {}, keys = []) => {
  const normalizedRow = Object.entries(row).reduce((acc, [key, value]) => {
    acc[normalizeImportKey(key)] = value;
    return acc;
  }, {});

  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim()) {
      return row[key];
    }

    const normalizedValue = normalizedRow[normalizeImportKey(key)];
    if (normalizedValue !== undefined && normalizedValue !== null && String(normalizedValue).trim()) {
      return normalizedValue;
    }
  }

  return '';
};

const getImportValueByPattern = (row = {}, patterns = [], rejectPatterns = []) => {
  for (const [key, value] of Object.entries(row)) {
    const normalizedKey = normalizeImportKey(key);
    const normalizedValue = String(value || '').trim();
    if (!normalizedValue) continue;
    if (rejectPatterns.some((pattern) => pattern.test(normalizedKey))) continue;
    if (patterns.some((pattern) => pattern.test(normalizedKey))) {
      return value;
    }
  }

  return '';
};

const compactImportRow = (row = {}) =>
  Object.entries(row).reduce((acc, [key, value]) => {
    const normalizedValue = String(value || '').trim();
    if (normalizedValue) acc[key] = normalizedValue;
    return acc;
  }, {});

const escapeRegex = (value = '') =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const legacyMumbaiBuilderContactCities = [
  'Maharashtra / Mumbai',
  'Maharashtra/Mumbai',
  'Maharastra / Mumbai',
  'Maharastra/Mumbai'
];

const builderContactCityAliases = {
  mumbai: ['Mumbai', ...legacyMumbaiBuilderContactCities]
};

const legacyMumbaiBuilderContactCityQuery = () => ({
  $or: [
    {
      city: {
        $in: legacyMumbaiBuilderContactCities.map((value) => new RegExp(`^${escapeRegex(value)}$`, 'i'))
      }
    },
    {
      city: new RegExp(`^${escapeRegex('Hyderabad')}$`, 'i'),
      sourceNote: /Mumbai builder contact list/i
    },
    {
      city: new RegExp(`^${escapeRegex('Hyderabad')}$`, 'i'),
      companyName: /\bMumbai\b/i
    },
    {
      sourceNote: /T-RERA\s*\/\s*CREDAI official public registry/i
    }
  ]
});

const normalizeMumbaiBuilderContactCities = () =>
  BuilderContact.updateMany(legacyMumbaiBuilderContactCityQuery(), { $set: { city: 'Mumbai' } });

const normalizeMumbaiBuilderContactSourceNotes = () =>
  BuilderContact.updateMany(
    { city: new RegExp(`^${escapeRegex('Mumbai')}$`, 'i'), sourceNote: /T-RERA\s*\/\s*CREDAI official public registry/i },
    { $set: { sourceNote: 'User-provided Mumbai builder contact list' } }
  );

const getBuilderContactCityQuery = (city = 'all') => {
  const cityValue = String(city || 'all').trim();
  if (!cityValue || cityValue === 'all') return {};

  const aliases = builderContactCityAliases[cityValue.toLowerCase()] || [cityValue];
  return {
    city: {
      $in: aliases.map((value) => new RegExp(`^${escapeRegex(value)}$`, 'i'))
    }
  };
};

const findUserByPhone = (value) => {
  const phone = normalizePhone(value);
  if (!/^\d{10}$/.test(phone)) return null;

  const candidates = Array.from(new Set([
    String(value || '').trim(),
    phone,
    `91${phone}`,
    `+91${phone}`
  ].filter(Boolean)));

  return User.findOne({
    $or: [
      { phone: { $in: candidates } },
      { phone: { $regex: `${escapeRegex(phone)}$` } }
    ]
  });
};

router.get('/users/lookup/:phone', isAdmin, async (req, res) => {
  try {
    const phone = normalizePhone(req.params.phone);
    if (!/^\d{10}$/.test(phone)) {
      return res.status(400).json({ error: 'Enter a valid 10-digit mobile number' });
    }

    const user = await findUserByPhone(req.params.phone).select(
      'phone firstName lastName email accountType isVerified builderVerificationStatus builderSubscriptionPlan builderSubscriptionExpiresAt'
    );

    if (!user) {
      return res.json({ exists: false });
    }

    const canAssignProperty = ['owner', 'mediator', 'builder', 'buyer'].includes(user.accountType);
    res.json({
      exists: true,
      canAssignProperty,
      user: {
        id: user._id.toString(),
        phone: user.phone,
        firstName: user.firstName || '',
        lastName: user.lastName || '',
        email: user.email || '',
        accountType: user.accountType,
        isVerified: user.isVerified,
        builderVerificationStatus: user.builderVerificationStatus,
        builderSubscriptionPlan: user.builderSubscriptionPlan,
        builderSubscriptionExpiresAt: user.builderSubscriptionExpiresAt
      }
    });
  } catch (error) {
    console.error('Error looking up user by phone:', error);
    res.status(500).json({ error: 'Failed to check user registration' });
  }
});

router.patch('/builders/:id/verify', isAdmin, async (req, res) => {
  try {
    const { status, reason } = req.body;
    if (!['approved', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ error: 'Invalid builder verification status' });
    }

    const user = await User.findOneAndUpdate(
      { _id: req.params.id, accountType: 'builder' },
      {
        builderVerificationStatus: status,
        builderRejectionReason: status === 'rejected' ? (reason || 'Builder verification could not be completed.') : ''
      },
      { new: true }
    );

    if (!user) return res.status(404).json({ error: 'Builder not found' });
    res.json({ success: true, user });
  } catch (error) {
    console.error('Error updating builder:', error);
    res.status(500).json({ error: 'Failed to update builder verification' });
  }
});

router.delete('/builders/:id', isAdmin, async (req, res) => {
  try {
    const builder = await User.findOne({ _id: req.params.id, accountType: 'builder' });
    if (!builder) return res.status(404).json({ error: 'Builder not found' });

    const builderId = builder._id.toString();
    const interests = await Interest.find({ userId: builderId }).select('_id').lean();
    const interestIds = interests.map((interest) => interest._id);

    await Promise.all([
      Message.deleteMany({
        $or: [
          { senderId: builderId },
          { recipientId: builderId },
          { interestId: { $in: interestIds } }
        ]
      }),
      Interest.deleteMany({ userId: builderId }),
      BuilderContact.updateMany({ loginUserId: builderId }, { $set: { loginUserId: '' } }),
      User.deleteOne({ _id: builder._id })
    ]);

    res.json({ success: true, deletedBuilderId: builderId });
  } catch (error) {
    console.error('Error deleting builder:', error);
    res.status(500).json({ error: 'Failed to delete builder user' });
  }
});

// ---------- Project ad campaigns (Facebook / Instagram / Google) ----------
const adCampaigns = require('../lib/adCampaigns');
const AdCampaign = require('../models/AdCampaign');
const { readiness: adsReadiness, pricing: adsPricing, API_ORIGIN: adsApiOrigin } = require('../lib/adsConfig');

// What is set up on the server + the webhook URLs to paste into Meta/Google.
// ---------- AI calling (Sarvam): activate per builder once paid ----------
const aiCallsLib = () => require('../lib/aiCalls');
const AiCallSettingsModel = () => require('../models/AiCallSettings');
router.get('/ai-calling', isAdmin, async (_req, res) => {
  try {
    const all = await AiCallSettingsModel().find({}).sort({ updatedAt: -1 }).lean();
    const users = await User.find({ _id: { $in: all.map((s) => s.builderUserId) } }).select('firstName lastName phone builderCompanyName').lean().catch(() => []);
    const byId = Object.fromEntries(users.map((u) => [String(u._id), u]));
    const AiCall = require('../models/AiCall');
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const usage = await AiCall.aggregate([
      { $match: { startedAt: { $gte: since } } },
      { $group: { _id: '$builderUserId', calls: { $sum: 1 }, connected: { $sum: { $cond: [{ $eq: ['$status', 'connected'] }, 1, 0] } }, minutes: { $sum: '$minutes' } } }
    ]);
    const usageOf = Object.fromEntries(usage.map((u) => [u._id, u]));
    res.json({
      missing: aiCallsLib().missingConfig(),
      webhookUrl: aiCallsLib().webhookUrl().replace(/key=[^&]*/, 'key=AI_CALLS_WEBHOOK_KEY'),
      builders: all.map((s) => ({ ...aiCallsLib().publicSettings(s), builderUserId: s.builderUserId, topUps: s.topUps || [], owner: byId[s.builderUserId] || null, last30Days: usageOf[s.builderUserId] || { calls: 0, connected: 0, minutes: 0 } }))
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
// POST /api/admin/ai-calling  { phone } - add a builder (by mobile) to the list.
router.post('/ai-calling', isAdmin, async (req, res) => {
  try {
    const phone = String(req.body?.phone || '').replace(/\D/g, '').slice(-10);
    const user = /^\d{10}$/.test(phone) ? await User.findOne({ phone }) : null;
    if (!user) return res.status(404).json({ error: 'No HomeFeet account with that mobile number' });
    const s = await AiCallSettingsModel().findOneAndUpdate({ builderUserId: String(user._id) }, { $setOnInsert: { builderUserId: String(user._id) } }, { upsert: true, new: true });
    res.json({ settings: aiCallsLib().publicSettings(s) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
// POST /api/admin/ai-calling/test { phone, language? } - test call to the admin's own phone.
router.post('/ai-calling/test', isAdmin, async (req, res) => {
  try { res.json(await aiCallsLib().testSetup(req.body?.phone, aiCallsLib().LANGUAGES.includes(req.body?.language) ? req.body.language : 'Telugu')); } catch (err) { res.status(500).json({ error: err.message }); }
});
// PATCH /api/admin/ai-calling/:builderUserId  { enabled?, addMinutes?, amount?, note?, pricePerMinute?, maxAttempts? }
router.patch('/ai-calling/:builderUserId', isAdmin, async (req, res) => {
  try {
    const s = await AiCallSettingsModel().findOne({ builderUserId: String(req.params.builderUserId) });
    if (!s) return res.status(404).json({ error: 'Not found' });
    const b = req.body || {};
    if (b.enabled !== undefined) {
      const on = Boolean(b.enabled);
      if (on && !s.enabled) s.enabledAt = new Date(); // only leads from now on are called
      s.enabled = on;
    }
    const add = Math.round(Number(b.addMinutes) || 0);
    if (add) {
      s.minutesBalance += add;
      s.topUps.push({ at: new Date(), minutes: add, amount: Number(b.amount) || 0, by: 'admin', note: String(b.note || '').slice(0, 120) });
    }
    if (b.pricePerMinute !== undefined) s.pricePerMinute = Math.max(0, Number(b.pricePerMinute) || 0);
    if (b.maxAttempts !== undefined) s.maxAttempts = Math.min(5, Math.max(1, Math.round(Number(b.maxAttempts) || 5)));
    await s.save();
    res.json({ settings: aiCallsLib().publicSettings(s) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---------- AI intro calls to builder contacts (lib/aiOutreach.js) ----------
const outreachLib = () => require('../lib/aiOutreach');
const outreachErr = (res, err) => res.status(err.status || 500).json({ error: err.message });
const adminName = (req) => `Admin ${req.user?.name || req.user?.phone || req.user?.email || ''}`.trim();

// GET /api/admin/ai-outreach - pitch, setup, queue, recent calls.
router.get('/ai-outreach', isAdmin, async (_req, res) => {
  try { res.json(await outreachLib().overview()); } catch (err) { outreachErr(res, err); }
});
// PUT /api/admin/ai-outreach { pitch?, language?, startHour?, endHour?, maxAttempts?, paused?, resetPitch? }
router.put('/ai-outreach', isAdmin, async (req, res) => {
  try { res.json({ settings: await outreachLib().saveSettings(req.body || {}) }); } catch (err) { outreachErr(res, err); }
});
// POST /api/admin/ai-outreach/call { contactIds?: [], city?: 'Hyderabad', again?: bool }
// One or more contacts, or every contact of a city not yet called.
router.post('/ai-outreach/call', isAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    let ids = Array.isArray(b.contactIds) ? b.contactIds.map(String).filter((id) => /^[a-f\d]{24}$/i.test(id)).slice(0, 500) : [];
    if (!ids.length && b.city) {
      const rows = await BuilderContact.find({
        ...getBuilderContactCityQuery(String(b.city)),
        campaignOptOut: { $ne: true },
        mobile: { $nin: ['', null] },
        isGenuineContact: { $ne: false },
        $or: [{ 'aiIntro.state': { $in: ['', null] } }, { aiIntro: { $exists: false } }]
      }).select('_id').limit(500).lean();
      ids = rows.map((r) => String(r._id));
    }
    if (!ids.length) return res.status(400).json({ error: 'No contacts to call' });
    const result = await outreachLib().queueContacts(ids, adminName(req), { again: Boolean(b.again) });
    const started = result.queued ? await outreachLib().callQueuedNow() : 0;
    res.json({ ...result, started });
  } catch (err) { outreachErr(res, err); }
});
// POST /api/admin/ai-outreach/call-now { contactId } - one builder, right now (any time).
router.post('/ai-outreach/call-now', isAdmin, async (req, res) => {
  try { res.json(await outreachLib().callNow(String(req.body?.contactId || ''), adminName(req))); } catch (err) { outreachErr(res, err); }
});
// POST /api/admin/ai-outreach/clear-failed - delete intro calls that never rang.
router.post('/ai-outreach/clear-failed', isAdmin, async (_req, res) => {
  try { res.json(await outreachLib().clearFailedHistory()); } catch (err) { outreachErr(res, err); }
});
// POST /api/admin/ai-outreach/cancel { contactIds? } - empty = whole queue.
router.post('/ai-outreach/cancel', isAdmin, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.contactIds) ? req.body.contactIds.map(String) : null;
    res.json({ cancelled: await outreachLib().cancelQueue(ids && ids.length ? ids : null) });
  } catch (err) { outreachErr(res, err); }
});
// GET /api/admin/ai-outreach/leads?filter=all|followups|interested|callback|wants_human|not_interested|not_reached|queue
router.get('/ai-outreach/leads', isAdmin, async (req, res) => {
  try { res.json(await outreachLib().board(String(req.query.filter || 'all'))); } catch (err) { outreachErr(res, err); }
});
// PATCH /api/admin/ai-outreach/leads/:id { followUpAt?, demoAt?, followUpDone?, note? }
router.patch('/ai-outreach/leads/:id', isAdmin, async (req, res) => {
  try { res.json({ aiIntro: await outreachLib().updateLead(req.params.id, req.body || {}, adminName(req)) }); } catch (err) { outreachErr(res, err); }
});
// POST /api/admin/ai-outreach/test { phone } - the intro call to the admin's own phone.
router.post('/ai-outreach/test', isAdmin, async (req, res) => {
  try { res.json(await outreachLib().testCall(req.body?.phone)); } catch (err) { outreachErr(res, err); }
});
// GET /api/admin/ai-outreach/calls/:callId/recording - wav audio.
router.get('/ai-outreach/calls/:callId/recording', isAdmin, async (req, res) => {
  try {
    const call = await require('../models/AiCall').findOne({ _id: req.params.callId, kind: 'outreach' }).catch(() => null);
    if (!call) return res.status(404).json({ error: 'Call not found' });
    const audio = await outreachLib().fetchRecording(call);
    if (!audio) return res.status(404).json({ error: 'Recording not available' });
    res.set('Content-Type', 'audio/wav').send(audio);
  } catch (err) { outreachErr(res, err); }
});

// Is there enough money on HomeFeet's Meta ad account for the live campaigns?
router.get('/ad-campaigns/meta-funds', isAdmin, async (_req, res) => {
  try { res.json(await require('../lib/metaFunds').fundsSummary()); } catch (err) { res.status(500).json({ error: err.message }); }
});
// Campaign report: builder, project, amount spent, leads, success ratio.
router.get('/campaign-report', isAdmin, async (req, res) => {
  try {
    const day = (v, end) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? new Date(`${v}T${end ? '23:59:59.999' : '00:00:00'}+05:30`) : null);
    res.json(await require('../lib/campaignReport').buildReport({ from: day(req.query.from), to: day(req.query.to, true) }));
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.put('/campaign-report/spend', isAdmin, async (req, res) => {
  try { res.json(await require('../lib/campaignReport').setSheetSpend(req.body.id, req.body.amount)); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
// HomeFeet balance: refund requests (approve / reject), design / voice-over charges, any account's statement.
const balanceBy = (req) => req.user?.name || req.user?.email || 'Admin';
const balanceSend = (res, err) => { if (!err.status) console.error('[admin balance]', err); res.status(err.status || 500).json({ error: err.message }); };
router.get('/balances/refunds', isAdmin, async (_req, res) => {
  try { res.json({ refunds: await require('../lib/balance').listRefunds() }); } catch (err) { balanceSend(res, err); }
});
router.get('/balances/account', isAdmin, async (req, res) => {
  try {
    const balance = require('../lib/balance');
    const user = await balance.findAccount(req.query.phone);
    res.json({ user, statement: await balance.statement(user._id) });
  } catch (err) { balanceSend(res, err); }
});
router.get('/gst/settings', isAdmin, async (_req, res) => {
  try { res.json({ settings: await require('../lib/gstInvoices').sellerSettings() }); } catch (err) { balanceSend(res, err); }
});
router.put('/gst/settings', isAdmin, async (req, res) => {
  try { res.json({ settings: await require('../lib/gstInvoices').saveSellerSettings(req.body || {}) }); } catch (err) { balanceSend(res, err); }
});
router.get('/gst/export', isAdmin, async (req, res) => {
  try { res.json(await require('../lib/gstInvoices').exportMonth(req.query.month)); } catch (err) { balanceSend(res, err); }
});
router.get('/gst/invoices', isAdmin, async (req, res) => {
  try { res.json(await require('../lib/gstInvoices').listMonth(req.query.month)); } catch (err) { balanceSend(res, err); }
});
router.get('/gst/documents', isAdmin, async (req, res) => {
  try {
    const user = await require('../lib/balance').findAccount(req.query.phone);
    res.json({ user, documents: await require('../lib/gstInvoices').documentsFor(user._id) });
  } catch (err) { balanceSend(res, err); }
});
router.post('/balances/charges', isAdmin, async (req, res) => {
  try {
    const balance = require('../lib/balance');
    const user = await balance.findAccount(req.body?.phone);
    await balance.addCharge(user._id, req.body || {}, balanceBy(req));
    res.json({ user, statement: await balance.statement(user._id) });
  } catch (err) { balanceSend(res, err); }
});
router.post('/balances/charges/:id/void', isAdmin, async (req, res) => {
  try {
    const balance = require('../lib/balance');
    const entry = await balance.voidCharge(req.params.id, balanceBy(req));
    const user = await balance.findAccount(req.body?.phone);
    res.json({ user, statement: await balance.statement(entry.userId) });
  } catch (err) { balanceSend(res, err); }
});
router.post('/balances/refunds/:id/approve', isAdmin, async (req, res) => {
  try {
    const { entry } = await require('../lib/balance').approveRefund(req.params.id, balanceBy(req));
    const failed = (entry.refund?.parts || []).filter((p) => p.error);
    res.json({ entry, message: failed.length ? `Refunded ₹${entry.amount}. Some parts failed: ${failed.map((p) => `${p.label}: ${p.error}`).join(' · ')}. Fix and approve again.` : `Refunded ₹${entry.amount} through Razorpay.` });
  } catch (err) { balanceSend(res, err); }
});
router.post('/balances/refunds/:id/reject', isAdmin, async (req, res) => {
  try { res.json({ entry: await require('../lib/balance').rejectRefund(req.params.id, req.body?.reason, balanceBy(req)) }); } catch (err) { balanceSend(res, err); }
});

// "Promote HomeFeet to builders": HomeFeet's own Facebook lead campaign.
const portalSend = (res, err) => res.status(err.status || 500).json({ error: err.message });
const portalBy = (req) => req.user?.name || req.user?.email || 'Admin';
router.get('/portal-campaigns', isAdmin, async (_req, res) => {
  try {
    const portal = require('../lib/portalCampaigns');
    res.json({ campaigns: await portal.listPortalCampaigns(), questions: portal.leadFormQuestions() });
  } catch (err) { portalSend(res, err); }
});
router.post('/portal-campaigns', isAdmin, async (req, res) => {
  try { res.status(201).json({ campaign: await require('../lib/portalCampaigns').createPortalCampaign(req.body || {}, portalBy(req)) }); } catch (err) { portalSend(res, err); }
});
router.patch('/portal-campaigns/:id', isAdmin, async (req, res) => {
  try { res.json({ campaign: await require('../lib/portalCampaigns').updatePortalCampaign(req.params.id, req.body || {}) }); } catch (err) { portalSend(res, err); }
});
router.delete('/portal-campaigns/:id', isAdmin, async (req, res) => {
  try { await require('../lib/portalCampaigns').deletePortalCampaign(req.params.id); res.json({ success: true }); } catch (err) { portalSend(res, err); }
});
router.post('/portal-campaigns/:id/launch', isAdmin, async (req, res) => {
  try { res.json({ campaign: await require('../lib/portalCampaigns').launchPortalCampaign(req.params.id), message: 'The campaign is live on Facebook. Leads appear in Builder contacts.' }); } catch (err) { portalSend(res, err); }
});
router.post('/portal-campaigns/:id/sync', isAdmin, async (req, res) => {
  try {
    const portal = require('../lib/portalCampaigns');
    const c = await require('../models/PortalCampaign').findById(req.params.id);
    if (!c) return res.status(404).json({ error: 'Campaign not found.' });
    res.json({ campaign: await portal.syncPortalResults(c, { force: true }) });
  } catch (err) { portalSend(res, err); }
});
router.post('/portal-campaigns/:id/continue', isAdmin, async (req, res) => {
  try { res.json({ campaign: await require('../lib/portalCampaigns').continuePortalCampaign(req.params.id, req.body?.days) }); } catch (err) { portalSend(res, err); }
});
// Facebook Page for the campaign: { input: Page link or ID }; empty = HomeFeet's default Page.
router.post('/portal-campaigns/:id/page', isAdmin, async (req, res) => {
  try { res.json({ campaign: await require('../lib/portalCampaigns').setPortalPage(req.params.id, req.body?.input) }); } catch (err) { portalSend(res, err); }
});
router.post('/portal-campaigns/:id/relaunch', isAdmin, async (req, res) => {
  try { res.json({ campaign: await require('../lib/portalCampaigns').relaunchPortalCampaign(req.params.id, req.body || {}) }); } catch (err) { portalSend(res, err); }
});
router.post('/portal-campaigns/:id/:action', isAdmin, async (req, res) => {
  if (!['pause', 'resume', 'end'].includes(req.params.action)) return res.status(404).json({ error: 'Not found' });
  try { res.json({ campaign: await require('../lib/portalCampaigns').setPortalStatus(req.params.id, req.params.action) }); } catch (err) { portalSend(res, err); }
});
router.get('/ad-campaigns/setup', isAdmin, (_req, res) => {
  res.json({
    readiness: adsReadiness(),
    pricing: adsPricing(),
    urls: {
      metaLeadWebhook: `${adsApiOrigin()}/api/ads/meta/webhook`,
      googleLeadWebhook: `${adsApiOrigin()}/api/ads/google/leads`,
      metaConnectCallback: `${adsApiOrigin()}/api/ads/connect/meta/callback`,
      googleConnectCallback: `${adsApiOrigin()}/api/ads/connect/google/callback`
    }
  });
});

// Checks HomeFeet's own Facebook ad settings against what the token can use.
router.get('/ad-campaigns/google-check', isAdmin, async (_req, res) => {
  try {
    const { googleManaged, env } = require('../lib/adsConfig');
    res.json(await require('../lib/googleAds').googleDiagnostics(googleManaged(), { webhookKey: env('GOOGLE_LEAD_WEBHOOK_KEY') }));
  } catch (err) {
    console.error('[google-check]', err);
    res.status(500).json({ error: err.message || 'Google check failed' });
  }
});
router.get('/ad-campaigns/meta-check', isAdmin, async (_req, res) => {
  try {
    const { metaManaged, env } = require('../lib/adsConfig');
    const { metaDiagnostics } = require('../lib/metaAds');
    const m = metaManaged();
    const tokenSource = env('META_ADS_ACCESS_TOKEN') ? 'META_ADS_ACCESS_TOKEN' : (env('WHATSAPP_ACCESS_TOKEN') ? 'WHATSAPP_ACCESS_TOKEN (no ads token set)' : 'none');
    const out = await metaDiagnostics(m, { appId: env('META_APP_ID'), appSecret: env('META_APP_SECRET'), tokenSource });
    // "Promote HomeFeet to builders" on its own account / Page (META_PORTAL_*).
    const { portalManaged, portalSeparate } = require('../lib/adsConfig');
    if (portalSeparate()) {
      const rename = (t) => String(t).replace(/META_ADS_ACCOUNT_ID/g, 'META_PORTAL_ADS_ACCOUNT_ID').replace(/META_ADS_PAGE_ID/g, 'META_PORTAL_PAGE_ID').replace(/META_ADS_ACCESS_TOKEN/g, 'META_PORTAL_ACCESS_TOKEN');
      const p = await metaDiagnostics(portalManaged(), {
        appId: env('META_APP_ID'), appSecret: env('META_APP_SECRET'),
        tokenSource: env('META_PORTAL_ACCESS_TOKEN') ? 'META_PORTAL_ACCESS_TOKEN' : `${tokenSource} (same token as project ads)`
      });
      p.problems = (p.problems || []).map(rename);
      out.portal = p;
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Search Meta's detailed-targeting interests (for the admin's custom targeting picker).
router.get('/ad-campaigns/meta-interests', isAdmin, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ interests: [] });
    const { metaManaged } = require('../lib/adsConfig');
    const { token } = metaManaged();
    if (!token) return res.status(503).json({ error: 'Meta is not connected (no ads access token).' });
    const data = await require('../lib/metaAds').call('GET', 'search', { type: 'adinterest', q, limit: 25 }, token);
    res.json({ interests: (data.data || []).map((i) => ({ id: String(i.id), name: i.name, topic: i.topic || '', audience: i.audience_size_lower_bound || i.audience_size || 0 })) });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Interest search failed' });
  }
});

router.get('/ad-campaigns', isAdmin, async (req, res) => {
  try {
    // Unpaid requests (awaiting_payment) are not submitted for review: keep them out
    // of the default/"all" list so abandoned/failed-payment campaigns don't reach admin.
    // Admin can still inspect them by picking the "awaiting payment" filter explicitly.
    const q = req.query.status && req.query.status !== 'all'
      ? { status: String(req.query.status) }
      : { status: { $ne: 'awaiting_payment' } };
    const campaigns = await AdCampaign.find(q).sort({ createdAt: -1 }).limit(300).lean();
    const owners = await User.find({ _id: { $in: [...new Set(campaigns.map((c) => c.ownerUserId))] } }).select('firstName lastName phone email').lean().catch(() => []);
    const byId = Object.fromEntries(owners.map((u) => [String(u._id), u]));
    res.json({ campaigns: (await adCampaigns.withAdLinks(campaigns)).map((c) => ({ ...c, owner: byId[c.ownerUserId] || null })) });
  } catch (error) {
    console.error('Error loading ad campaigns:', error);
    res.status(500).json({ error: 'Failed to load ad campaigns' });
  }
});

const adCampaignAction = (fn) => async (req, res) => {
  try {
    const campaign = await AdCampaign.findById(req.params.id).catch(() => null);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    res.json(await fn(campaign, req.body || {}));
  } catch (error) {
    if (!error.status) console.error('Ad campaign action failed:', error);
    res.status(error.status || 500).json({ error: error.message });
  }
};
// body.manual = { meta: { campaignId, formId, adId }, google: { campaignId } } to
// launch by hand; without it HomeFeet creates the ads through the APIs.
router.post('/ad-campaigns/:id/launch', isAdmin, adCampaignAction((c, b) => adCampaigns.launchCampaign(c, { manual: b.manual })));
router.post('/ad-campaigns/:id/relaunch', isAdmin, adCampaignAction((c, b) => adCampaigns.relaunchCampaign(c, { reason: b.reason, formId: b.formId })));
router.post('/ad-campaigns/:id/rename', isAdmin, adCampaignAction((c, b) => adCampaigns.renameCampaign(c, b.name)));
// Builders' own Facebook Pages (Option 2) and their status.
router.get('/ad-campaigns/builder-pages', isAdmin, async (_req, res) => {
  try {
    const BuilderFbPage = require('../models/BuilderFbPage');
    const pages = await BuilderFbPage.find({}).sort({ updatedAt: -1 }).limit(300).lean();
    const users = await User.find({ _id: { $in: pages.map((p) => p.userId) } }).select('firstName lastName phone builderCompanyName').lean().catch(() => []);
    const byId = Object.fromEntries(users.map((u) => [String(u._id), u]));
    res.json({ pages: pages.map((p) => ({ ...p, owner: byId[p.userId] || null })), businessId: (await require('../lib/builderPage').homefeetBusiness().catch(() => ({}))).id || '' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/ad-campaigns/builder-pages/:userId/check', isAdmin, async (req, res) => {
  try {
    const builderPage = require('../lib/builderPage');
    const doc = await builderPage.getPage(req.params.userId);
    if (!doc) return res.status(404).json({ error: 'Not found' });
    res.json({ page: await builderPage.checkPage(doc) });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
// Add / change a builder's Page for them ({ input: Page link or id }), or remove it.
router.post('/ad-campaigns/builder-pages/:userId', isAdmin, async (req, res) => {
  try {
    const builderPage = require('../lib/builderPage');
    res.json({ page: builderPage.publicPage(await builderPage.savePage(req.params.userId, req.body?.input)) });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.delete('/ad-campaigns/builder-pages/:userId', isAdmin, async (req, res) => {
  try {
    const doc = await require('../lib/builderPage').getPage(req.params.userId);
    if (doc) await doc.deleteOne();
    res.json({ success: true });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
// Switch the builder's Page on/off for their next campaigns (same as the builder's checkbox).
router.post('/ad-campaigns/builder-pages/:userId/use', isAdmin, async (req, res) => {
  try {
    const builderPage = require('../lib/builderPage');
    const doc = await builderPage.getPage(req.params.userId);
    if (!doc) return res.status(404).json({ error: 'Not found' });
    doc.useForAds = Boolean(req.body?.useForAds);
    await doc.save();
    res.json({ page: builderPage.publicPage(doc) });
  } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
// Continue the SAME campaign for { days } more (after Facebook funds ran out, or it ended).
router.post('/ad-campaigns/:id/continue', isAdmin, adCampaignAction((c, b) => adCampaigns.continueCampaign(c, { days: b.days, reason: b.reason, by: 'admin' })));
router.post('/ad-campaigns/:id/reject', isAdmin, adCampaignAction(async (c, b) => ({ campaign: await adCampaigns.rejectCampaign(c, b.reason) })));
router.post('/ad-campaigns/:id/pause', isAdmin, adCampaignAction((c) => adCampaigns.setActive(c, false)));
router.post('/ad-campaigns/:id/resume', isAdmin, adCampaignAction((c) => adCampaigns.setActive(c, true)));
router.post('/ad-campaigns/:id/end', isAdmin, adCampaignAction(async (c) => ({ campaign: await adCampaigns.endCampaign(c) })));
router.post('/ad-campaigns/:id/refresh', isAdmin, adCampaignAction(async (c) => ({ campaign: await adCampaigns.syncResults(c) })));
// Builder changed the banner/video: done by hand in Ads Manager, or retry the API.
router.post('/ad-campaigns/:id/edit', isAdmin, adCampaignAction(async (c, b) => ({ campaign: await adCampaigns.editCampaign(c, b) })));
router.get('/ad-campaigns/:id/draft', isAdmin, async (req, res) => {
  try {
    const c = await AdCampaign.findById(req.params.id);
    const property = c && await Property.findById(c.propertyId);
    if (!property) return res.status(404).json({ error: 'Project not found' });
    res.json({ draft: await adCampaigns.adDraft(property) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/ad-campaigns/:id/media-done', isAdmin, adCampaignAction(async (c, b) => ({ campaign: await adCampaigns.finishMediaChange(c, { retry: Boolean(b.retry) }) })));
router.patch('/ad-campaigns/:id/results', isAdmin, adCampaignAction(async (c, b) => ({ campaign: await adCampaigns.setManualResults(c, b.platform, b) })));
router.post('/ad-campaigns/:id/mark-paid', isAdmin, adCampaignAction(async (c) => {
  // Payment received outside the website (bank transfer, cash).
  if (c.status !== 'awaiting_payment') throw Object.assign(new Error('This campaign is not waiting for payment.'), { status: 400 });
  c.payment.status = 'paid';
  c.payment.paidAt = new Date();
  c.payment.paymentId = 'offline';
  c.status = 'in_review';
  await c.save();
  return { campaign: c };
}));

// ---------- HomeFeet portal WhatsApp campaign to builder contacts ----------

// GET overview: template status, eligible count, today's count, progress.
router.get('/builder-campaign', isAdmin, async (req, res) => {
  try {
    res.json(await getCampaignOverview(String(req.query.city || 'all')));
  } catch (error) {
    console.error('Error loading builder campaign:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST create the campaign template in Meta (if it does not exist yet).
router.post('/builder-campaign/template', isAdmin, async (_req, res) => {
  try {
    const result = await createBuilderTemplate();
    res.json({ success: true, message: result.created ? 'Submitted the builder campaign template to Meta. Review usually takes minutes.' : `The template already exists (${result.status.status}).`, ...result });
  } catch (error) {
    res.status(422).json({ error: `Meta refused the template: ${error.message}` });
  }
});

// POST send a test to one number { phone, city }.
router.post('/builder-campaign/test', isAdmin, async (req, res) => {
  const result = await sendBuilderTest(req.body?.phone, req.body?.city || 'Hyderabad');
  if (!result.ok) return res.status(422).json({ error: result.error });
  res.json({ success: true, message: result.message });
});

// POST send the invite to one builder contact (the button on the contact).
router.post('/builder-campaign/contact/:id', isAdmin, async (req, res) => {
  try {
    const result = await sendInviteToContact(req.params.id);
    if (!result.ok) return res.status(422).json({ error: result.error });
    res.json({ success: true, message: result.message });
  } catch (error) {
    console.error('Error sending builder invite:', error);
    res.status(500).json({ error: error.message });
  }
});

// PATCH switch the automatic daily invite to new builder contacts { enabled }.
router.patch('/builder-campaign/auto', isAdmin, async (req, res) => {
  try {
    const auto = await setAutoInvite(Boolean(req.body?.enabled));
    res.json({ success: true, auto, message: auto.enabled ? `Automatic invites are on: new builder contacts get the invite daily from ${auto.hour}:00.` : 'Automatic invites are off.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST start sending { city, limit }.
router.post('/builder-campaign/send', isAdmin, async (req, res) => {
  try {
    const result = await startBuilderCampaign({ city: String(req.body?.city || 'all'), limit: req.body?.limit });
    if (!result.ok) return res.status(422).json({ error: result.error });
    res.json({ success: true, message: `Sending to ${result.total} builder${result.total === 1 ? '' : 's'} now. Progress updates below.` });
  } catch (error) {
    console.error('Error starting builder campaign:', error);
    res.status(500).json({ error: error.message });
  }
});

router.get('/builder-contacts', isAdmin, async (req, res) => {
  try {
    const { city = 'all' } = req.query;
    await normalizeMumbaiBuilderContactCities();
    await normalizeMumbaiBuilderContactSourceNotes();
    const query = getBuilderContactCityQuery(city);
    const contacts = await BuilderContact.find(query).sort({ adLeadAt: -1, city: 1, companyName: 1 }).lean();
    res.json(contacts);
  } catch (error) {
    console.error('Error fetching builder contacts:', error);
    res.status(500).json({ error: 'Failed to fetch builder contacts' });
  }
});

router.post('/builder-contacts', isAdmin, async (req, res) => {
  try {
    const {
      city,
      companyName,
      contactPersonName = '',
      mobile = '',
      email = '',
      website = '',
      logoDataUrl = '',
      logoFileName = '',
      sourceNote = 'Official or consented business contact',
      isGenuineContact = true,
      dailyDigestEnabled = false
    } = req.body;

    if (!city?.trim() || !companyName?.trim()) {
      return res.status(400).json({ error: 'City and company name are required' });
    }

    const normalizedMobile = normalizePhone(mobile);
    const contact = await BuilderContact.findOneAndUpdate(
      {
        city: city.trim(),
        companyName: companyName.trim()
      },
      {
        city: city.trim(),
        companyName: companyName.trim(),
        contactPersonName: contactPersonName.trim(),
        mobile: normalizedMobile || String(mobile || '').trim(),
        email: String(email || '').trim(),
        website: String(website || '').trim(),
        logoDataUrl: String(logoDataUrl || '').trim(),
        logoFileName: String(logoFileName || '').trim(),
        sourceNote: String(sourceNote || '').trim() || 'Official or consented business contact',
        isGenuineContact: Boolean(isGenuineContact),
        dailyDigestEnabled: Boolean(dailyDigestEnabled)
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    res.status(201).json({ success: true, contact });
  } catch (error) {
    console.error('Error saving builder contact:', error);
    res.status(500).json({ error: 'Failed to save builder contact' });
  }
});

// POST a builder admin met on social media or as a walk-in
// { source: 'social_media'|'walk_in', companyName, mobile, email, location, city }.
// Same builder name in the same city = same contact: filled-in fields update it.
const CONTACT_SOURCES = ['social_media', 'walk_in'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
router.post('/builder-contacts/manual', isAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const source = String(b.source || '');
    const companyName = String(b.companyName || '').trim().replace(/\s+/g, ' ');
    const city = String(b.city || '').trim() || 'Hyderabad';
    const rawMobile = String(b.mobile || '').trim();
    const mobile = normalizePhone(rawMobile);
    const email = String(b.email || '').trim().toLowerCase();
    const location = String(b.location || '').trim();
    const contactPersonName = String(b.contactPersonName || '').trim().replace(/\s+/g, ' ');
    if (!CONTACT_SOURCES.includes(source)) return res.status(400).json({ error: 'Choose Social Media or Walk-In' });
    if (!companyName) return res.status(400).json({ error: 'Enter the company name' });
    if (!mobile && !email) return res.status(400).json({ error: 'Enter a contact number or email ID' });
    if (rawMobile && mobile.length !== 10) return res.status(400).json({ error: 'Contact number must have 10 digits' });
    if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'Email ID does not look right' });
    const escaped = companyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existing = await BuilderContact.findOne({ city, companyName: new RegExp(`^${escaped}$`, 'i') });
    const set = {
      contactSource: source,
      ...(mobile ? { mobile } : {}),
      ...(email ? { email } : {}),
      ...(location ? { location } : {}),
      ...(contactPersonName ? { contactPersonName } : {})
    };
    let contact;
    if (existing) {
      contact = await BuilderContact.findByIdAndUpdate(existing._id, { $set: set }, { new: true });
    } else {
      contact = await BuilderContact.create({
        ...set,
        city,
        companyName,
        addedBy: String(req.user.name || req.user.phone || ''),
        sourceNote: source === 'walk_in' ? 'Walk-in contact (met in person)' : 'Social media contact'
      });
    }
    res.status(existing ? 200 : 201).json({ success: true, updated: Boolean(existing), contact });
  } catch (error) {
    console.error('Error adding builder contact:', error);
    res.status(500).json({ error: 'Failed to save builder contact' });
  }
});

router.delete('/builder-contacts/:id', isAdmin, async (req, res) => {
  try {
    if (!require('mongoose').isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Builder contact not found' });
    const result = await BuilderContact.deleteOne({ _id: req.params.id });
    if (!result.deletedCount) return res.status(404).json({ error: 'Builder contact not found' });
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting builder contact:', error);
    res.status(500).json({ error: 'Failed to delete builder contact' });
  }
});

router.post('/builder-contacts/import', isAdmin, async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const sourceNote = String(req.body?.sourceNote || 'Official public registry import').trim();
    const defaultCity = String(req.body?.defaultCity || '').trim();

    if (!rows.length) {
      return res.status(400).json({ error: 'No builder contacts found to import' });
    }

    const results = {
      imported: 0,
      skipped: 0,
      errors: []
    };

    for (const row of rows.slice(0, 1000)) {
      const compactRow = compactImportRow(row);
      const explicitCity = getImportValue(row, [
        'city',
        'capitalCity',
        'capital city',
        'metroCity',
        'metro city'
      ]);
      const locationCity = getImportValue(row, [
        'district',
        'projectDistrict',
        'project district',
        'promoterDistrict',
        'promoter district',
        'officeDistrict',
        'office district'
      ]);
      const city = String(explicitCity || defaultCity || locationCity || 'Hyderabad').trim();
      const companyName = String(getImportValue(row, [
        'companyName',
        'company name',
        'promoterName',
        'promoter name',
        'name of promoter',
        'name of the promoter',
        'builderName',
        'builder name',
        'builder',
        'developer',
        'developerName',
        'developer name',
        'builderCompany',
        'builder company',
        'company',
        'firm',
        'firmName',
        'firm name',
        'projectName',
        'project name',
        'organizationName',
        'organization name',
        'applicantName',
        'applicant name',
        'name'
      ]) || getImportValueByPattern(row, [/builder/, /developer/, /company/, /firm/, /promoter/, /organization/, /organisation/, /project/], [/mobile/, /phone/, /email/, /mail/, /contactperson/])).trim();

      if (!city || !companyName) {
        results.skipped += 1;
        continue;
      }

      try {
        const mobile = getImportValue(row, [
          'mobile',
          'mobileNo',
          'mobile no',
          'mobileNumber',
          'mobile number',
          'phone',
          'phoneNumber',
          'phone number',
          'contact',
          'contactNo',
          'contact no',
          'contactNumber',
          'contact number',
          'contact mobile',
          'contactMobile',
          'contact phone',
          'contactPhone',
          'whatsapp',
          'whatsApp',
          'whatsappNumber',
          'whatsapp number',
          'mobile1',
          'mobile 1',
          'mobile2',
          'mobile 2',
          'phone1',
          'phone 1',
          'telephone',
          'telephoneNo',
          'telephone no',
          'tel',
          'cell',
          'promoterMobile',
          'promoter mobile',
          'authorizedSignatoryMobile',
          'authorized signatory mobile',
          'authorisedSignatoryMobile',
          'authorised signatory mobile'
        ]) || getImportValueByPattern(row, [/mobile/, /phone/, /contactno/, /contactnumber/, /whatsapp/, /telephone/, /^tel$/, /cell/], [/email/, /mail/, /rera/, /registration/]);
        const email = getImportValue(row, [
          'email',
          'emailId',
          'email id',
          'e-mail',
          'mail',
          'mailId',
          'mail id',
          'emailAddress',
          'email address',
          'contactEmail',
          'contact email',
          'officialMail',
          'official mail',
          'promoterEmail',
          'promoter email',
          'officialEmail',
          'official email'
        ]) || getImportValueByPattern(row, [/email/, /mail/], [/mobile/, /phone/, /contactno/]);
        const website = getImportValue(row, [
          'website',
          'webSite',
          'web site',
          'url',
          'webUrl',
          'web url',
          'site',
          'link',
          'websiteUrl',
          'website url',
          'promoterWebsite',
          'promoter website'
        ]) || getImportValueByPattern(row, [/website/, /web/, /url/, /site/, /link/], [/email/, /mail/]);
        const contactPersonName = getImportValue(row, [
          'contactPersonName',
          'contact person name',
          'contactPerson',
          'contact person',
          'personName',
          'person name',
          'authorizedSignatory',
          'authorized signatory',
          'authorisedSignatory',
          'authorised signatory',
          'director',
          'directorName',
          'director name',
          'owner',
          'ownerName',
          'owner name',
          'representative',
          'representativeName',
          'representative name',
          'manager',
          'managerName',
          'manager name',
          'salesPerson',
          'sales person',
          'salesPersonName',
          'sales person name',
          'promoterContactPerson',
          'promoter contact person'
        ]) || getImportValueByPattern(row, [/contactperson/, /personname/, /authori[sz]edsignatory/, /director/, /owner/, /representative/, /manager/, /sales/], [/mobile/, /phone/, /email/, /mail/]);
        const registrationNumber = getImportValue(row, [
          'registrationNumber',
          'registration number',
          'registrationNo',
          'registration no',
          'reraNumber',
          'rera number',
          'reraRegistrationNo',
          'rera registration no',
          'promoterRegistrationNumber',
          'promoter registration number'
        ]) || getImportValueByPattern(row, [/registration/, /rera/], [/mobile/, /phone/, /email/, /mail/]);
        const rowSourceNote = [
          sourceNote && sourceNote !== defaultCity ? sourceNote : `User-provided ${defaultCity || city} builder contact list`,
          registrationNumber ? `Registration: ${registrationNumber}` : ''
        ].filter(Boolean).join(' | ');
        const normalizedMobile = normalizePhone(mobile) || String(mobile || '').trim();
        const update = {
          city,
          companyName,
          sourceNote: rowSourceNote,
          isGenuineContact: true,
          dailyDigestEnabled: false
        };

        if (contactPersonName) update.contactPersonName = String(contactPersonName).trim();
        if (normalizedMobile) update.mobile = normalizedMobile;
        if (email) update.email = String(email).trim();
        if (website) update.website = String(website).trim();

        await BuilderContact.findOneAndUpdate(
          { city, companyName },
          { $set: update, $setOnInsert: compactRow },
          { new: true, upsert: true, setDefaultsOnInsert: true }
        );
        results.imported += 1;
      } catch (error) {
        results.skipped += 1;
        if (results.errors.length < 10) {
          results.errors.push(`${companyName}: ${error.message}`);
        }
      }
    }

    res.json({ success: true, ...results });
  } catch (error) {
    console.error('Error importing builder contacts:', error);
    res.status(500).json({ error: 'Failed to import builder contacts' });
  }
});

router.post('/builder-contacts/seed-hyderabad', isAdmin, async (_req, res) => {
  try {
    const results = {
      imported: 0,
      skipped: 0,
      totalSeedContacts: hyderabadBuilderContacts.length
    };

    for (const contact of hyderabadBuilderContacts) {
      try {
        await BuilderContact.findOneAndUpdate(
          { city: contact.city, companyName: contact.companyName },
          contact,
          { new: true, upsert: true, setDefaultsOnInsert: true }
        );
        results.imported += 1;
      } catch (error) {
        results.skipped += 1;
      }
    }

    res.json({ success: true, ...results });
  } catch (error) {
    console.error('Error seeding Hyderabad builder contacts:', error);
    res.status(500).json({ error: 'Failed to load Hyderabad builder contacts' });
  }
});

router.post('/builder-contacts/seed-mumbai', isAdmin, async (_req, res) => {
  try {
    const results = {
      imported: 0,
      skipped: 0,
      totalSeedContacts: mumbaiBuilderContacts.length
    };

    const migration = await normalizeMumbaiBuilderContactCities();
    await normalizeMumbaiBuilderContactSourceNotes();
    results.migratedToMumbai = migration.modifiedCount ?? migration.nModified ?? 0;

    for (const contact of mumbaiBuilderContacts) {
      try {
        await BuilderContact.findOneAndUpdate(
          { city: contact.city, companyName: contact.companyName },
          contact,
          { new: true, upsert: true, setDefaultsOnInsert: true }
        );
        results.imported += 1;
      } catch (error) {
        results.skipped += 1;
      }
    }

    res.json({ success: true, ...results });
  } catch (error) {
    console.error('Error seeding Mumbai builder contacts:', error);
    res.status(500).json({ error: 'Failed to load Mumbai builder contacts' });
  }
});

router.patch('/builder-contacts/daily-digest', isAdmin, async (req, res) => {
  try {
    const { city = 'all', enabled = false } = req.body || {};
    const query = getBuilderContactCityQuery(city);

    const result = await BuilderContact.updateMany(query, {
      $set: { dailyDigestEnabled: Boolean(enabled) }
    });
    const contacts = await BuilderContact.find(query).sort({ adLeadAt: -1, city: 1, companyName: 1 }).lean();

    res.json({
      message: `Daily digest ${enabled ? 'enabled' : 'disabled'} for builder contacts`,
      matchedCount: result.matchedCount ?? result.n ?? 0,
      modifiedCount: result.modifiedCount ?? result.nModified ?? 0,
      contacts
    });
  } catch (error) {
    console.error('Update builder contact daily digest error:', error);
    res.status(500).json({ error: 'Unable to update builder contact daily digest access' });
  }
});

router.delete('/builder-contacts', isAdmin, async (req, res) => {
  try {
    const { city = 'all' } = req.body || {};
    const query = getBuilderContactCityQuery(city);
    const result = await BuilderContact.deleteMany(query);

    res.json({
      success: true,
      deletedCount: result.deletedCount ?? 0
    });
  } catch (error) {
    console.error('Delete builder contacts error:', error);
    res.status(500).json({ error: 'Unable to delete builder contacts' });
  }
});

router.patch('/builder-contacts/:id', isAdmin, async (req, res) => {
  try {
    const updates = { ...req.body };
    if (updates.mobile !== undefined) updates.mobile = normalizePhone(updates.mobile) || String(updates.mobile || '').trim();
    ['city', 'companyName', 'contactPersonName', 'email', 'website', 'sourceNote', 'logoDataUrl', 'logoFileName', 'location'].forEach((key) => {
      if (updates[key] !== undefined) updates[key] = String(updates[key] || '').trim();
    });
    if (updates.contactSource !== undefined && !['', ...CONTACT_SOURCES].includes(updates.contactSource)) {
      return res.status(400).json({ error: 'Choose Social Media or Walk-In' });
    }
    // Edits from the Social Media / Walk-In section are checked like new ones.
    if (CONTACT_SOURCES.includes(updates.contactSource)) {
      if (updates.companyName !== undefined && !updates.companyName) return res.status(400).json({ error: 'Enter the company name' });
      if (updates.mobile && updates.mobile.replace(/\D/g, '').length !== 10) return res.status(400).json({ error: 'Contact number must have 10 digits' });
      if (updates.email && !EMAIL_RE.test(updates.email)) return res.status(400).json({ error: 'Email ID does not look right' });
    }
    ['isGenuineContact', 'dailyDigestEnabled'].forEach((key) => {
      if (updates[key] !== undefined) updates[key] = Boolean(updates[key]);
    });

    const contact = await BuilderContact.findByIdAndUpdate(req.params.id, updates, { new: true });
    if (!contact) return res.status(404).json({ error: 'Builder contact not found' });
    res.json({ success: true, contact });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'A builder with this name is already saved for this city' });
    console.error('Error updating builder contact:', error);
    res.status(500).json({ error: 'Failed to update builder contact' });
  }
});

router.post('/builder-contacts/:id/create-login', isAdmin, async (req, res) => {
  try {
    const contact = await BuilderContact.findById(req.params.id);
    if (!contact) return res.status(404).json({ error: 'Builder contact not found' });

    const phone = normalizePhone(contact.mobile);
    if (!/^\d{10}$/.test(phone)) {
      return res.status(400).json({ error: 'A valid 10-digit mobile number is required to create builder login' });
    }

    const nameParts = String(contact.contactPersonName || contact.companyName || 'Builder').trim().split(/\s+/);
    const firstName = nameParts[0] || 'Builder';
    const lastName = nameParts.slice(1).join(' ');

    let user = await findUserByPhone(phone);
    if (user && user.accountType !== 'builder') {
      return res.status(400).json({ error: 'This mobile number already belongs to a non-builder account' });
    }

    if (!user) {
      user = new User({
        phone,
        firstName,
        lastName,
        email: contact.email || undefined,
        accountType: 'builder',
        isVerified: true,
        builderVerificationStatus: 'pending',
        builderCompanyName: contact.companyName,
        builderSubscriptionPlan: 'none'
      });
    } else {
      user.firstName = user.firstName || firstName;
      user.lastName = user.lastName || lastName;
      user.email = user.email || contact.email || null;
      user.builderCompanyName = user.builderCompanyName || contact.companyName;
      user.builderVerificationStatus = user.builderVerificationStatus || 'pending';
      user.isVerified = true;
    }

    await user.save();
    contact.loginUserId = String(user._id);
    contact.loginCreatedAt = contact.loginCreatedAt || new Date();
    await contact.save();

    res.json({ success: true, contact, user });
  } catch (error) {
    console.error('Error creating builder login:', error);
    res.status(500).json({ error: 'Failed to create builder login' });
  }
});

router.patch('/users/:id/reset-membership', isAdmin, async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.params.id,
      {
        builderSubscriptionPlan: 'none',
        builderSubscriptionExpiresAt: null,
        freeContactCredits: 2,
        contactUnlocksUsed: 0
      },
      { new: true }
    );

    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true, user });
  } catch (error) {
    console.error('Error resetting membership:', error);
    res.status(500).json({ error: 'Failed to reset membership access' });
  }
});

router.delete('/users/:id/membership', isAdmin, async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.params.id,
      {
        builderSubscriptionPlan: 'none',
        builderSubscriptionExpiresAt: null,
        freeContactCredits: 2,
        contactUnlocksUsed: 0
      },
      { new: true }
    );

    if (!user) return res.status(404).json({ error: 'User not found' });

    await MembershipPayment.deleteMany({ user: user._id });

    res.json({ success: true, user });
  } catch (error) {
    console.error('Error deleting membership:', error);
    res.status(500).json({ error: 'Failed to delete membership' });
  }
});

// Switch a user's Social Media Marketing plan on (or add time), or off: { tier: 'monthly' | 'quarterly' | 'halfYearly' | 'none' }
router.patch('/users/:id/campaign-plan', isAdmin, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const tier = String(req.body?.tier || '');
    if (tier === 'none') await campaignPlans.cancel(user);
    else campaignPlans.activate(user, tier, { by: `admin ${req.user.phone || req.user.email || ''}`.trim() });
    await user.save();
    res.json({ campaignPlan: user.toObject().campaignPlan });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to update the campaign plan' });
  }
});

// Correct a user's email (for example a typo at registration): { email }
router.patch('/users/:id/email', isAdmin, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.email === email) return res.json({ email });
    const taken = await User.exists({ email, _id: { $ne: user._id } });
    if (taken) return res.status(409).json({ error: 'Another account already uses this email' });
    user.email = email;
    await user.save();
    res.json({ email: user.email });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Another account already uses this email' });
    console.error('Error updating user email:', error);
    res.status(500).json({ error: 'Failed to update the email' });
  }
});

// Change a user's account type, e.g. a buyer whose WhatsApp message made an
// owner account: { accountType: owner | mediator | builder | buyer }
router.patch('/users/:id/account-type', isAdmin, async (req, res) => {
  try {
    const accountType = String(req.body?.accountType || '');
    if (!['owner', 'mediator', 'builder', 'buyer'].includes(accountType)) return res.status(400).json({ error: 'Choose Owner, Agent, Builder or Buyer' });
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.accountType === 'admin') return res.status(400).json({ error: 'An admin account cannot be changed here' });
    user.accountType = accountType;
    if (accountType !== 'builder') user.builderVerificationStatus = 'not_required';
    else if (user.builderVerificationStatus === 'not_required') user.builderVerificationStatus = 'pending';
    await user.save();
    res.json({ accountType: user.accountType, builderVerificationStatus: user.builderVerificationStatus });
  } catch (error) {
    console.error('Error updating account type:', error);
    res.status(500).json({ error: 'Failed to change the account type' });
  }
});

router.patch('/users/:id/extend-membership', isAdmin, async (req, res) => {
  try {
    const { plan } = req.body;
    const months = membershipMonths[plan];
    if (!months) return res.status(400).json({ error: 'Invalid membership plan' });

    const existingUser = await User.findById(req.params.id);
    if (!existingUser) return res.status(404).json({ error: 'User not found' });

    const startDate = existingUser.builderSubscriptionExpiresAt && new Date(existingUser.builderSubscriptionExpiresAt) > new Date()
      ? new Date(existingUser.builderSubscriptionExpiresAt)
      : new Date();
    const expiresAt = new Date(startDate);
    expiresAt.setMonth(expiresAt.getMonth() + months);

    existingUser.builderSubscriptionPlan = plan;
    existingUser.builderSubscriptionExpiresAt = expiresAt;
    existingUser.freeContactCredits = existingUser.freeContactCredits ?? 2;
    existingUser.contactUnlocksUsed = existingUser.contactUnlocksUsed ?? 0;
    await existingUser.save();

    res.json({ success: true, user: existingUser });
  } catch (error) {
    console.error('Error extending membership:', error);
    res.status(500).json({ error: 'Failed to extend membership access' });
  }
});

router.get('/inquiries', isAdmin, async (req, res) => {
  try {
    const inquiries = await ContactInquiry.find().sort({ createdAt: -1 });
    res.json(inquiries);
  } catch (error) {
    console.error('Error fetching inquiries:', error);
    res.status(500).json({ error: 'Failed to fetch inquiries' });
  }
});

router.patch('/inquiries/:id', isAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['new', 'in_review', 'resolved'].includes(status)) {
      return res.status(400).json({ error: 'Invalid inquiry status' });
    }
    const inquiry = await ContactInquiry.findByIdAndUpdate(req.params.id, { status }, { new: true });
    if (!inquiry) return res.status(404).json({ error: 'Inquiry not found' });
    res.json({ success: true, inquiry });
  } catch (error) {
    console.error('Error updating inquiry:', error);
    res.status(500).json({ error: 'Failed to update inquiry' });
  }
});

router.get('/testimonials', isAdmin, async (_req, res) => {
  try {
    const testimonials = await Testimonial.find().sort({ createdAt: -1 }).lean();
    res.json(testimonials);
  } catch (error) {
    console.error('Error fetching testimonials:', error);
    res.status(500).json({ error: 'Failed to fetch testimonials' });
  }
});

router.patch('/testimonials/:id', isAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['pending', 'approved', 'hidden'].includes(status)) {
      return res.status(400).json({ error: 'Invalid testimonial status' });
    }
    const testimonial = await Testimonial.findByIdAndUpdate(req.params.id, { status }, { new: true });
    if (!testimonial) return res.status(404).json({ error: 'Testimonial not found' });
    res.json({ success: true, testimonial });
  } catch (error) {
    console.error('Error updating testimonial:', error);
    res.status(500).json({ error: 'Failed to update testimonial' });
  }
});

router.get('/whatsapp-intakes', isAdmin, async (req, res) => {
  try {
    const { period = 'all' } = req.query;
    const propertyQuery = {
      source: { $in: ['whatsapp_webhook', 'whatsapp_manual'] },
      status: 'pending'
    };
    if (['morning', 'evening'].includes(period)) propertyQuery.intakePeriod = period;

    const [intakes, pendingProperties, morningPending, eveningPending] = await Promise.all([
      WhatsAppIntake.find().sort({ createdAt: -1 }).limit(100),
      Property.find(propertyQuery).sort({ createdAt: -1 }).limit(100),
      Property.countDocuments({ source: { $in: ['whatsapp_webhook', 'whatsapp_manual'] }, status: 'pending', intakePeriod: 'morning' }),
      Property.countDocuments({ source: { $in: ['whatsapp_webhook', 'whatsapp_manual'] }, status: 'pending', intakePeriod: 'evening' })
    ]);

    res.json({
      intakes,
      pendingProperties,
      counts: {
        morningPending,
        eveningPending,
        totalPending: morningPending + eveningPending
      }
    });
  } catch (error) {
    console.error('Error fetching WhatsApp intakes:', error);
    res.status(500).json({ error: 'Failed to fetch WhatsApp property intake' });
  }
});

router.post('/whatsapp-intakes/manual', isAdmin, async (req, res) => {
  try {
    const { summary, ownerPhone, ownerName } = req.body;
    if (!summary || !String(summary).trim()) {
      return res.status(400).json({ error: 'Property summary is required' });
    }

    const result = await createPendingPropertyFromIntake({
      summary: String(summary).trim(),
      ownerPhone,
      ownerName,
      source: 'whatsapp_manual'
    });

    res.status(201).json({ success: true, intake: result.intake, property: result.property });
  } catch (error) {
    console.error('Error creating manual WhatsApp intake:', error);
    res.status(500).json({ error: error.message || 'Failed to create WhatsApp property intake' });
  }
});

// GET property stats for admin dashboard
router.get('/stats', isAdmin, async (req, res) => {
  try {
    const total = await Property.countDocuments();
    const pending = await Property.countDocuments({ status: 'pending' });
    const approved = await Property.countDocuments({ status: 'approved' });
    const rejected = await Property.countDocuments({ status: 'rejected' });
    const buildersPending = await User.countDocuments({ accountType: 'builder', builderVerificationStatus: 'pending' });
    const inquiriesNew = await ContactInquiry.countDocuments({ status: 'new' });

    res.json({
      total,
      pending,
      approved,
      rejected,
      buildersPending,
      inquiriesNew
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

router.get('/builder-digest/config', isAdmin, async (_req, res) => {
  const missingConfig = getMissingWhatsAppConfig();
  res.json({
    configured: missingConfig.length === 0,
    missingConfig
  });
});

router.post('/builder-digest/send-now', isAdmin, async (req, res) => {
  try {
    const result = await sendTodayBuilderDigest({
      city: req.body?.city || 'Hyderabad',
      period: req.body?.period || 'manual',
      fallbackToRecent: req.body?.fallbackToRecent !== false
    });
    res.json(result);
  } catch (error) {
    if (error.missingConfig) {
      return res.status(400).json({
        error: 'WhatsApp digest environment values are not configured',
        missingConfig: error.missingConfig
      });
    }

    res.status(500).json({
      error: error.message || "Unable to send today's digest",
      hint: error.hint || '',
      whatsappError: error.whatsappError || null
    });
  }
});

module.exports = router;
