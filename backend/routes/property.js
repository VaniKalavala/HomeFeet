const express = require('express');
const { listingProblem } = require('../lib/listingChecks');
const multer = require('multer');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const axios = require('axios');
const dns = require('dns').promises;
const net = require('net');
const Property = require('../models/Property');
const User = require('../models/User');
const Interest = require('../models/Interest');
const Shortlist = require('../models/Shortlist');
const Message = require('../models/Message');
const ContactInquiry = require('../models/ContactInquiry');
const team = require('../lib/team');
const teamFlow = require('../lib/teamFlow');
const AiCallSettings = require('../models/AiCallSettings');
const MarketingLead = require('../models/MarketingLead');
// Sheet linking / auto-WhatsApp are admin-only (routes/admin.js); owners
// only view and work their leads here.
const { runAutoWhatsAppCycle } = require('../lib/marketingLeadWhatsApp');
const { writeBackLead } = require('../lib/sheetWriteBack');
const { buildConversations, leadThread, messageCounts } = require('../lib/leadConversations');

const router = express.Router();
const ADMIN_PHONES = (process.env.ADMIN_PHONES || '9014011885,7416995503')
  .split(',')
  .map((phone) => phone.trim())
  .filter(Boolean);

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'ashokreddy@inventorheads.com')
  .split(',')
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean);

const isAdminEmailMatch = (user) =>
  ADMIN_EMAILS.includes(String(user?.email || '').toLowerCase());

const isAdminUser = (user) =>
  Boolean(user && (user.accountType === 'admin' || ADMIN_PHONES.includes(user.phone) || isAdminEmailMatch(user)));

// The logged-in user from the Authorization header, or null.
const tokenUser = async (req) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return null;
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    return await User.findById(decoded.id);
  } catch {
    return null;
  }
};

const normalizePhone = (value = '') =>
  String(value || '').replace(/\D/g, '').slice(-10);

const formatNumericArea = (value) => {
  if (!Number.isFinite(value)) return '';
  return Number(value.toFixed(2)).toString();
};

const normalizeAreaForStorage = (totalArea, areaUnit) => {
  const unit = String(areaUnit || 'Sq Yards').trim();
  const numericArea = Number(String(totalArea || '').replace(/,/g, ''));

  if (/^(sq\.?\s*ft|sq\s*feet|square\s*feet|square\s*ft)$/i.test(unit) && Number.isFinite(numericArea)) {
    return {
      totalArea: formatNumericArea(numericArea / 9),
      areaUnit: 'Sq Yards'
    };
  }

  return {
    totalArea,
    areaUnit: unit || 'Sq Yards'
  };
};

const parseCoordinatesFromMapText = (value = '') => {
  const decodedValue = (() => {
    try {
      return decodeURIComponent(String(value || '').replace(/\+/g, ' '));
    } catch {
      return String(value || '').replace(/\+/g, ' ');
    }
  })();

  const patterns = [
    /(?:q=|ll=|center=|@)\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i,
    /!3d\s*(-?\d+(?:\.\d+)?)\s*!4d\s*(-?\d+(?:\.\d+)?)/i,
    /\b(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\b/
  ];

  for (const pattern of patterns) {
    const match = decodedValue.match(pattern);
    if (!match) continue;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }

  return null;
};

// Google Maps links: goo.gl short links and google.com / google.<country>
// (google.co.in, google.com.au ...) with their subdomains. Anchored, so a
// host like google.example.com is not accepted.
const isAllowedGoogleMapHost = (hostname = '') =>
  /^([a-z0-9-]+\.)*goo\.gl$/i.test(hostname) ||
  /^([a-z0-9-]+\.)*google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/i.test(hostname);

const escapeRegex = (value = '') =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// --- SSRF guards for "paste a builder's listing URL" style features ---
// Unlike resolve-map-link (restricted to Google's own domains), a "fetch
// any property URL" feature has to accept arbitrary public hosts, so the
// protection has to be IP-range based instead of a host allowlist: block
// loopback/private/link-local/reserved ranges (including the cloud
// metadata address) so the server can't be tricked into fetching internal
// endpoints via a user-supplied URL.
const isPrivateOrReservedIp = (ip) => {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local + cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a === 192 && b === 0 && parts[2] === 0) return true; // IETF reserved
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast / reserved / broadcast
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('::ffff:')) return isPrivateOrReservedIp(lower.replace('::ffff:', ''));
    return false;
  }
  return true; // not a recognizable literal IP - treat cautiously
};

// DNS lookup used for every outside fetch, so the address actually connected
// to is checked as well (a host cannot answer with a public address for the
// check and a private one for the request).
const safeLookup = (hostname, options, cb) => {
  require('dns').lookup(hostname, { ...(options || {}), all: true }, (err, addresses) => {
    if (err) return cb(err);
    if (!addresses.length || addresses.some((entry) => isPrivateOrReservedIp(entry.address))) {
      return cb(new Error('This host cannot be fetched'));
    }
    return cb(null, addresses);
  });
};

const assertPublicHostname = async (hostname) => {
  const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length) throw new Error('Could not resolve host');
  if (addresses.some((entry) => isPrivateOrReservedIp(entry.address))) {
    throw new Error('This host cannot be fetched');
  }
};

// Fetches a user-supplied URL with SSRF protections: only http/https,
// re-validates the hostname's resolved IP at every redirect hop (axios's
// own maxRedirects would otherwise happily follow a redirect straight to
// an internal address), and caps response size and redirect count.
// allowHost(hostname): optional extra rule every hop must pass.
// responseType 'arraybuffer' for images (then use .data, not .html).
const fetchExternalUrlSafely = async (rawUrl, { maxHops = 5, timeout = 10000, maxBytes = 3_000_000, allowHost = null, responseType, headers = {} } = {}) => {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxHops; hop += 1) {
    const parsed = new URL(currentUrl);
    if (!/^https?:$/i.test(parsed.protocol)) throw new Error('Only http/https links are supported');
    if (allowHost && !allowHost(parsed.hostname)) throw new Error('This link cannot be followed');
    await assertPublicHostname(parsed.hostname);

    const response = await axios.get(currentUrl, {
      maxRedirects: 0,
      timeout,
      maxContentLength: maxBytes,
      maxBodyLength: maxBytes,
      lookup: safeLookup,
      ...(responseType ? { responseType } : {}),
      validateStatus: (status) => status >= 200 && status < 400,
      headers: { 'User-Agent': 'Mozilla/5.0 HomeFeet property link resolver', ...headers }
    }).catch((err) => {
      if (err.response && err.response.status >= 300 && err.response.status < 400) return err.response;
      throw err;
    });

    if (response.status >= 300 && response.status < 400 && response.headers.location) {
      currentUrl = new URL(response.headers.location, currentUrl).toString();
      continue;
    }

    return {
      html: responseType ? '' : String(response.data || ''),
      data: response.data,
      headers: response.headers || {},
      finalUrl: currentUrl
    };
  }
  throw new Error('Too many redirects');
};

// Strips scripts/styles/nav/footer/head and all remaining tags to get
// readable text, decodes the handful of entities real estate copy
// actually uses, and caps the length so a huge page doesn't overwhelm
// the summary parser with noise.
const extractTextFromHtml = (html) => {
  const withoutNoise = html
    .replace(/<(script|style|noscript|head|nav|footer|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const withBreaks = withoutNoise.replace(/<\/(p|div|li|tr|h[1-6]|br)>/gi, '$&\n');
  const text = withBreaks
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
  return text.slice(0, 8000);
};

// Pulls candidate photo URLs out of <img> tags, resolves them to absolute
// URLs against the page's own address, and filters out obvious
// icons/logos/tracking pixels by filename pattern. Also captures whatever
// real, already-present text describes the image - its alt/title
// attribute, falling back to its filename - so callers can tell a
// "3 BHK Unit Plan" photo apart from a generic exterior shot without
// guessing.
const extractImageUrlsFromHtml = (html, baseUrl) => {
  const found = [];
  const seen = new Set();
  const imgPattern = /<img\b([^>]*)>/gi;
  let match;
  while ((match = imgPattern.exec(html)) && found.length < 40) {
    const attrs = match[1];
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (!srcMatch) continue;
    const raw = srcMatch[1].trim();
    if (!raw || raw.startsWith('data:')) continue;
    let absolute;
    try {
      absolute = new URL(raw, baseUrl).toString();
    } catch {
      continue;
    }
    if (seen.has(absolute)) continue;
    if (/\b(logo|icon|sprite|favicon|pixel|placeholder|spinner|loader)\b/i.test(absolute)) continue;
    seen.add(absolute);

    const altMatch = attrs.match(/\balt\s*=\s*["']([^"']*)["']/i);
    const titleMatch = attrs.match(/\btitle\s*=\s*["']([^"']*)["']/i);
    let filenameLabel = '';
    try {
      const lastSegment = new URL(absolute).pathname.split('/').pop() || '';
      filenameLabel = decodeURIComponent(lastSegment).replace(/\.[a-z0-9]+$/i, '').replace(/[-_+]+/g, ' ');
    } catch {
      filenameLabel = '';
    }
    const label = [altMatch?.[1], titleMatch?.[1], filenameLabel].filter(Boolean).join(' ').trim();

    found.push({ url: absolute, label });
  }
  return found.slice(0, 24);
};

// Classifies extracted images so the Unit / Floor Plan Images pool can be
// pre-filled sensibly. Prefer images explicitly labeled per unit type
// (e.g. "3 BHK", "Unit Plan", "Typology"); when a listing has none of
// those - common on villa brochures that show layouts per floor level
// instead of per unit type - fall back to floor-wise plan images
// (Configurations, Ground/First/Second/Third Floor plans, Site Plan).
const UNIT_TYPE_IMAGE_LABEL_PATTERN = /\b\d(?:\.\d)?\s*bhk\b|\bunit\s*plan\b|\btypology\b/i;
const FLOOR_PLAN_FALLBACK_LABEL_PATTERN = /\bconfigurations?\b|\bground\s*floor\b|\bfirst\s*floor\b|\bsecond\s*floor\b|\bthird\s*floor\b|\bfloor\s*plan\b|\bsite\s*plan\b/i;

const pickSuggestedUnitPlanImageUrls = (images) => {
  const unitWise = images.filter((img) => UNIT_TYPE_IMAGE_LABEL_PATTERN.test(img.label));
  if (unitWise.length > 0) return unitWise.map((img) => img.url);
  return images.filter((img) => FLOOR_PLAN_FALLBACK_LABEL_PATTERN.test(img.label)).map((img) => img.url);
};

// Finds the builder/company logo on a listing page - deliberately separate
// from extractImageUrlsFromHtml, which excludes anything matching "logo"
// since that's noise for the Project Images pool. Looks for an <img> whose
// class/id/alt names it as a logo (first match wins, since a header logo
// almost always appears before any footer logo in document order), then
// falls back to structured metadata (Open Graph/JSON-LD) sites sometimes
// carry for their brand mark.
const extractLogoUrlFromHtml = (html, baseUrl) => {
  const resolve = (raw) => {
    if (!raw || raw.startsWith('data:')) return null;
    try {
      return new URL(raw, baseUrl).toString();
    } catch {
      return null;
    }
  };

  const imgPattern = /<img\b([^>]*)>/gi;
  let match;
  while ((match = imgPattern.exec(html))) {
    const attrs = match[1];
    if (!/\blogo\b/i.test(attrs)) continue;
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    const resolved = srcMatch && resolve(srcMatch[1].trim());
    if (resolved && !/favicon/i.test(resolved)) return resolved;
  }

  const ogLogoMatch = html.match(/<meta[^>]+property\s*=\s*["']og:logo["'][^>]+content\s*=\s*["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]+property\s*=\s*["']og:logo["']/i);
  if (ogLogoMatch) {
    const resolved = resolve(ogLogoMatch[1].trim());
    if (resolved) return resolved;
  }

  const jsonLdLogoMatch = html.match(/"logo"\s*:\s*"([^"]+)"/i);
  if (jsonLdLogoMatch) {
    const resolved = resolve(jsonLdLogoMatch[1].trim().replace(/\\\//g, '/'));
    if (resolved) return resolved;
  }

  return null;
};

// Finds a Google Maps link anywhere in the page's raw HTML (an <a href>,
// an <iframe src> embed, or plain link text) so the project's real pinned
// location can be carried over automatically instead of only the
// free-text address. Deliberately scans the whole HTML, not just the
// visible text extractTextFromHtml produces, since map links almost
// always live in an href/src attribute that plain-text extraction drops.
const extractGoogleMapsLinkFromHtml = (html) => {
  const match = html.match(/https?:\/\/(?:www\.)?google\.[a-z.]+\/maps[^\s"'<>]*|https?:\/\/maps\.google\.[a-z.]+[^\s"'<>]*|https?:\/\/maps\.app\.goo\.gl\/[^\s"'<>]*|https?:\/\/goo\.gl\/maps\/[^\s"'<>]*/i);
  if (!match) return null;
  return match[0].replace(/&amp;/gi, '&');
};

// A listing page's real contact number/email is very often only present
// as a "Call Now"/"Enquire" button's tel:/mailto: href, not as visible
// text - plain-text extraction drops attribute values entirely, so this
// scans the raw HTML for those specifically. Returns whatever it finds
// (a builder's sales-desk number, for example) for the admin to review
// and edit, never anything invented.
const extractContactInfoFromHtml = (html) => {
  const telMatch = html.match(/href\s*=\s*["']tel:([^"']+)["']/i);
  const mailtoMatch = html.match(/href\s*=\s*["']mailto:([^"'?]+)/i);
  const phone = telMatch ? telMatch[1].replace(/[^\d+]/g, '') : '';
  const email = mailtoMatch ? decodeURIComponent(mailtoMatch[1].trim()) : '';
  return { phone, email };
};

// Excludes properties whose subscription-plan-based validity window has passed.
// expiresAt is null for listings with no plan-based expiry (unaffected).
const notExpiredCondition = () => ({ $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] });

// Parses "1200 - 1800" (or a bare "1200") into {min, max}; returns null if unparseable.
const parseRange = (value) => {
  if (!value) return null;
  const cleaned = String(value).replace(/,/g, '').trim();
  const rangeMatch = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/);
  if (rangeMatch) return { min: parseFloat(rangeMatch[1]), max: parseFloat(rangeMatch[2]) };
  const single = parseFloat(cleaned);
  return Number.isFinite(single) ? { min: single, max: single } : null;
};

// Fails open: returns true when either side can't be parsed, so a formatting quirk never hides a lead.
const rangesOverlapOrUnknown = (a, b) => {
  const rangeA = parseRange(a);
  const rangeB = parseRange(b);
  if (!rangeA || !rangeB) return true;
  return rangeA.min <= rangeB.max && rangeB.min <= rangeA.max;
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

const resolveListingOwnerForAdminUpload = async (req, adminUser) => {
  const isAdminAssistedUpload = req.body.adminAssistedUpload === 'true';
  if (!isAdminAssistedUpload) {
    return { listingOwner: adminUser, createdAssistedUser: false };
  }

  if (!isAdminUser(adminUser)) {
    const err = new Error('Only admins can upload a property on behalf of an owner or mediator');
    err.statusCode = 403;
    throw err;
  }

  const assistedPhone = normalizePhone(req.body.assistedOwnerPhone);
  const assistedAccountType = String(req.body.assistedOwnerAccountType || 'owner').trim().toLowerCase();
  const assistedFirstName = String(req.body.assistedOwnerFirstName || '').trim();
  const assistedLastName = String(req.body.assistedOwnerLastName || '').trim();
  const assistedEmail = String(req.body.assistedOwnerEmail || '').trim();

  if (!/^\d{10}$/.test(assistedPhone)) {
    const err = new Error('Owner or mediator phone number must be 10 digits');
    err.statusCode = 400;
    throw err;
  }

  if (!['owner', 'mediator', 'builder', 'buyer'].includes(assistedAccountType)) {
    const err = new Error('Admin-assisted upload can only be assigned to an owner, mediator, builder, or buyer');
    err.statusCode = 400;
    throw err;
  }

  let listingOwner = await findUserByPhone(req.body.assistedOwnerPhone || assistedPhone);
  if (listingOwner) {
    if (!['owner', 'mediator', 'builder', 'buyer'].includes(listingOwner.accountType)) {
      const err = new Error('This phone number belongs to an admin account');
      err.statusCode = 400;
      throw err;
    }

    if (assistedFirstName) listingOwner.firstName = assistedFirstName;
    if (assistedLastName) listingOwner.lastName = assistedLastName;
    if (assistedEmail) listingOwner.email = assistedEmail;
    listingOwner.accountType = assistedAccountType;
    listingOwner.isVerified = true;
    await listingOwner.save();

    return { listingOwner, createdAssistedUser: false };
  }

  const fallbackFirstName = assistedAccountType === 'mediator' ? 'Mediator' : assistedAccountType === 'builder' ? 'Builder' : assistedAccountType === 'buyer' ? 'Buyer' : 'Owner';
  const fallbackLastName = assistedPhone.slice(-4);

  listingOwner = await User.create({
    phone: assistedPhone,
    firstName: assistedFirstName || fallbackFirstName,
    lastName: assistedLastName || fallbackLastName,
    email: assistedEmail || undefined,
    accountType: assistedAccountType,
    builderVerificationStatus: assistedAccountType === 'builder' ? 'approved' : 'not_required',
    isVerified: true
  });

  return { listingOwner, createdAssistedUser: true };
};

const hasActiveMarketplaceSubscription = (user) =>
  user.builderSubscriptionPlan !== 'none' &&
  user.builderSubscriptionExpiresAt &&
  new Date(user.builderSubscriptionExpiresAt) > new Date();

const hasActiveBuilderSubscription = hasActiveMarketplaceSubscription;

const isOwnerOrAdmin = (user, property) =>
  Boolean(user && (
    user.phone === property.phone ||
    user._id?.toString() === String(property.userId || '') ||
    user.accountType === 'admin' ||
    ADMIN_PHONES.includes(user.phone) ||
    isAdminEmailMatch(user)
  ));

const unlockBuilderContact = async (user, interest) => {
  if (interest.contactUnlocked) {
    return { unlocked: true, via: interest.unlockedVia };
  }

  // hasActiveBuilderSubscription only matters for builders who already
  // paid for the old marketplace-wide subscription before it was retired
  // in favor of Contact Reveal Packs - keeps their paid access working
  // until it naturally expires, without offering it as a new purchase.
  if (hasActiveBuilderSubscription(user)) {
    interest.contactUnlocked = true;
    interest.unlockedVia = 'subscription';
    interest.contactUnlockedAt = new Date();
    await interest.save();
    return { unlocked: true, via: 'subscription' };
  }

  if ((user.contactUnlocksUsed || 0) < (user.freeContactCredits || 2)) {
    user.contactUnlocksUsed = (user.contactUnlocksUsed || 0) + 1;
    interest.contactUnlocked = true;
    interest.unlockedVia = 'free_credit';
    interest.contactUnlockedAt = new Date();
    await Promise.all([user.save(), interest.save()]);
    return { unlocked: true, via: 'free_credit' };
  }

  // Beyond the free allowance, builders now use the same Contact Reveal
  // Packs (buyerContactCredits) as every other account type.
  if ((user.buyerContactCredits || 0) > 0) {
    user.buyerContactCredits -= 1;
    interest.contactUnlocked = true;
    interest.unlockedVia = 'buyer_credit';
    interest.contactUnlockedAt = new Date();
    await Promise.all([user.save(), interest.save()]);
    return { unlocked: true, via: 'buyer_credit' };
  }

  return { unlocked: false, paymentRequired: true };
};

const unlockBuyerContact = async (user, interest) => {
  if (interest.contactUnlocked) {
    return { unlocked: true, via: interest.unlockedVia };
  }

  if (hasActiveMarketplaceSubscription(user)) {
    interest.contactUnlocked = true;
    interest.unlockedVia = 'subscription';
    interest.contactUnlockedAt = new Date();
    await interest.save();
    return { unlocked: true, via: 'subscription' };
  }

  if (!user.buyerFreeContactUsed) {
    user.buyerFreeContactUsed = true;
    interest.contactUnlocked = true;
    interest.unlockedVia = 'buyer_free';
    interest.contactUnlockedAt = new Date();
    await Promise.all([user.save(), interest.save()]);
    return { unlocked: true, via: 'buyer_free' };
  }

  if ((user.buyerContactCredits || 0) > 0) {
    user.buyerContactCredits -= 1;
    interest.contactUnlocked = true;
    interest.unlockedVia = 'buyer_credit';
    interest.contactUnlockedAt = new Date();
    await Promise.all([user.save(), interest.save()]);
    return { unlocked: true, via: 'buyer_credit' };
  }

  return { unlocked: false, paymentRequired: true };
};

const stripOwnerContact = (property) => {
  const safe = typeof property.toObject === 'function' ? property.toObject() : { ...property };
  delete safe.contactPhone;
  delete safe.contactEmail;
  delete safe.phone;
  return safe;
};

const canSeePropertyOwnerContact = async (user, property) => {
  if (!user) return false;
  if (isOwnerOrAdmin(user, property)) return true;

  if (['owner', 'mediator', 'buyer'].includes(user.accountType)) {
    if (hasActiveMarketplaceSubscription(user)) return true;

    const buyerInterest = await Interest.findOne({
      userId: user._id.toString(),
      propertyId: property._id,
      contactUnlocked: true
    });
    return Boolean(buyerInterest);
  }

  if (user.accountType !== 'builder') return false;
  if (user.builderVerificationStatus !== 'approved') return false;
  if (hasActiveMarketplaceSubscription(user)) return true;

  const interest = await Interest.findOne({
    userId: user._id.toString(),
    propertyId: property._id,
    status: 'accepted',
    contactUnlocked: true
  });
  return Boolean(interest);
};

const serializeInterestForUser = (interest, user) => {
  const record = typeof interest.toObject === 'function' ? interest.toObject() : { ...interest };
  const property = record.propertyId;
  const isRequester = record.userId === user._id.toString();

  if (property && isRequester && !record.contactUnlocked) {
    record.propertyId = stripOwnerContact(property);
  }

  if (property && isRequester && record.contactUnlocked) {
    record.contact = {
      phone: property.contactPhone || property.phone,
      email: property.contactEmail
    };
  }

  return record;
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024
  }
});
const propertyUpload = upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'images', maxCount: 10 },
  { name: 'plotDiagram', maxCount: 1 },
  { name: 'video', maxCount: 1 },
  { name: 'floorPlan', maxCount: 30 },
  { name: 'propertyForm', maxCount: 1 },
  { name: 'costSheet', maxCount: 1 },
  { name: 'companyLogo', maxCount: 1 },
  { name: 'projectLogo', maxCount: 1 }
]);
const handlePropertyUpload = (req, res, next) => {
  propertyUpload(req, res, (err) => {
    if (!err) return next();

    console.error('Upload error:', err);
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Upload failed. Each file must be 50MB or smaller.'
      : err.code === 'LIMIT_UNEXPECTED_FILE'
        ? `Upload failed. Unsupported file field: ${err.field}`
        : 'Upload failed. Please try a smaller file or remove the video and submit again.';

    return res.status(400).json({ error: message, details: err.message });
  });
};

const getUploadBucket = () => {
  if (!mongoose.connection.db) {
    throw new Error('MongoDB connection is not ready for file upload');
  }
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName: 'propertyUploads'
  });
};

const parseJsonSafe = (raw, fallback) => {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const abbreviateFilenamePart = (value, fallback, maxWords = 1) => {
  const words = String(value || '')
    .trim()
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .slice(0, maxWords)
    .map((word) => word.slice(0, 3));
  return words.length ? words.join('_') : fallback;
};

const getFileExtension = (file) => {
  const originalExtension = String(file.originalname || '').match(/\.[a-zA-Z0-9]+$/)?.[0];
  if (originalExtension) return originalExtension.toLowerCase();

  const mimeExtensions = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'application/pdf': '.pdf',
    'video/mp4': '.mp4',
    'video/quicktime': '.mov',
    'video/webm': '.webm'
  };
  return mimeExtensions[file.mimetype] || '';
};

const isDisplayableImageUpload = (file) => Boolean(file?.mimetype && /^image\//i.test(file.mimetype));

const buildUploadFilenameBase = (propertyData = {}) => {
  const postPropertyType = propertyData.developmentType || propertyData.listingIntent || 'Property';
  const location = propertyData.locality || propertyData.societyName || propertyData.landmark || 'Location';
  return [
    abbreviateFilenamePart(postPropertyType, 'Pro'),
    abbreviateFilenamePart(propertyData.state, 'Sta'),
    abbreviateFilenamePart(propertyData.city, 'Cit'),
    abbreviateFilenamePart(location, 'Loc', 4)
  ].join('_');
};

const getNextUploadSequence = async (bucket, base) => {
  const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const files = await bucket.find({ filename: { $regex: `^${escapedBase}_\\d{6}\\.` } }).toArray();
  const maxSequence = files.reduce((max, file) => {
    const match = String(file.filename || '').match(/_(\d{6})\.[^.]+$/);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return maxSequence + 1;
};

const saveFileToGridFS = async (file, propertyData = {}) => {
  if (!file) return '';

  const bucket = getUploadBucket();
  const base = buildUploadFilenameBase(propertyData);
  const sequence = await getNextUploadSequence(bucket, base);
  const generatedName = `${base}_${String(sequence).padStart(6, '0')}${getFileExtension(file)}`;

  return new Promise((resolve, reject) => {
    const uploadStream = bucket.openUploadStream(generatedName, {
      contentType: file.mimetype,
      metadata: {
        originalName: file.originalname,
        generatedName,
        fieldName: file.fieldname,
        namingConvention: 'Pro_Sta_Cit_Loc_000001'
      }
    });

    uploadStream.on('error', reject);
    uploadStream.on('finish', () => resolve(`/api/files/${uploadStream.id.toString()}`));
    uploadStream.end(file.buffer);
  });
};

const buildFloorPlanUnits = async (rawUnitsJson, floorPlanFiles = [], uploadNamingData = {}) => {
  let unitsMeta = [];
  try {
    unitsMeta = JSON.parse(rawUnitsJson || '[]');
  } catch {
    unitsMeta = [];
  }
  if (!Array.isArray(unitsMeta)) return [];

  let fileCursor = 0;
  const units = [];
  for (const unit of unitsMeta) {
    const existingUrls = Array.isArray(unit.existingImageUrls) ? unit.existingImageUrls : (unit.existingImageUrl ? [unit.existingImageUrl] : []);
    const newFileCount = Number(unit.newFileCount) || 0;
    const newUrls = [];
    for (let i = 0; i < newFileCount; i++) {
      if (floorPlanFiles[fileCursor]) {
        const url = await saveFileToGridFS(floorPlanFiles[fileCursor], uploadNamingData);
        newUrls.push(url);
        fileCursor += 1;
      }
    }
    const imageUrls = [...existingUrls, ...newUrls];
    units.push({
      bedrooms: unit.bedrooms || '',
      size: unit.size || '',
      price: unit.price || '',
      plotSizeSqYd: unit.plotSizeSqYd || '',
      dimension: unit.dimension || '',
      unitFacing: unit.unitFacing || '',
      imageUrl: imageUrls[0] || '',
      imageUrls,
      rooms: Array.isArray(unit.rooms)
        ? unit.rooms.map((room) => ({ name: room.name || '', dimension: room.dimension || '' }))
        : []
    });
  }
  return units;
};

router.get('/files/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid file id' });
    }

    const bucket = getUploadBucket();
    const fileId = new mongoose.Types.ObjectId(req.params.id);
    const files = await bucket.find({ _id: fileId }).toArray();
    if (!files.length) return res.status(404).json({ error: 'File not found' });

    // Only images, PDFs, audio and video open in the browser; anything else
    // (HTML, SVG, scripts) downloads, so uploads cannot act as web pages.
    const type = String(files[0].contentType || '').toLowerCase();
    const inline = /^(image\/(jpeg|png|gif|webp|avif|bmp)|application\/pdf|video\/[a-z0-9.+-]+|audio\/[a-z0-9.+-]+)$/.test(type);
    const name = String(files[0].filename || 'property-file').replace(/["\r\n]/g, '');
    res.set('Content-Type', inline ? type : 'application/octet-stream');
    res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${name}"`);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    bucket.openDownloadStream(fileId).pipe(res);
  } catch (err) {
    console.error('File fetch error:', err);
    res.status(500).json({ error: 'Failed to fetch file' });
  }
});

// GET /api/files/:id/preview - a small JPEG (1200x630, under ~300 KB) of an
// uploaded image, for link previews: WhatsApp drops the picture when the
// image is too large. Kept in memory and saved in the database (lib/sharePreview).
// If the image library is not available, it falls back to the original file.
router.get('/files/:id/preview', async (req, res) => {
  try {
    const buf = await require('../lib/sharePreview').getPreview(req.params.id);
    if (!buf) return res.redirect(302, `/api/files/${req.params.id}`);
    res.set('Content-Type', 'image/jpeg');
    res.set('Content-Disposition', 'inline; filename="preview.jpg"');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(buf);
  } catch (err) {
    if (err.status === 400 || err.status === 404 || err.status === 415) return res.status(err.status).json({ error: err.message });
    console.error('Preview image error:', err.message);
    if (!res.headersSent) res.redirect(302, `/api/files/${req.params.id}`);
  }
});

router.get('/resolve-map-link', async (req, res) => {
  try {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) return res.status(400).json({ error: 'Map link is required' });

    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'Enter a valid map link' });
    }

    if (!/^https?:$/i.test(parsedUrl.protocol) || !isAllowedGoogleMapHost(parsedUrl.hostname)) {
      return res.status(400).json({ error: 'Only Google Maps links can be resolved' });
    }

    const directCoords = parseCoordinatesFromMapText(rawUrl);
    if (directCoords) return res.json({ success: true, coordinates: directCoords, resolvedUrl: rawUrl });

    // Every redirect must stay on Google and on a public address.
    const { html, finalUrl: resolvedUrl } = await fetchExternalUrlSafely(rawUrl, {
      maxHops: 8,
      timeout: 8000,
      maxBytes: 10_000_000,
      allowHost: isAllowedGoogleMapHost,
      headers: { 'User-Agent': 'Mozilla/5.0 HomeFeet map resolver' }
    });
    const coords = parseCoordinatesFromMapText(resolvedUrl) || parseCoordinatesFromMapText(html);

    if (!coords) {
      return res.status(404).json({ error: 'Coordinates were not found in this map link', resolvedUrl });
    }

    res.json({ success: true, coordinates: coords, resolvedUrl });
  } catch (err) {
    console.error('Map link resolve error:', err.message || err);
    res.status(500).json({ error: 'Failed to resolve map link' });
  }
});

// POST /api/fetch-property-url - fetch a builder's listing page and pull out
// its readable text (fed straight into the same summary parser used for
// pasted text) plus candidate photo URLs. Requires login since it makes a
// real outbound request on the user's behalf.
router.post('/fetch-property-url', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Authorization token required' });
    try {
      jwt.verify(token, process.env.JWT_SECRET || 'secret');
    } catch {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }

    const rawUrl = String(req.body.url || '').trim();
    if (!rawUrl) return res.status(400).json({ error: 'Property URL is required' });

    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'Enter a valid URL' });
    }
    if (!/^https?:$/i.test(parsedUrl.protocol)) {
      return res.status(400).json({ error: 'Only http/https links are supported' });
    }

    const { html, finalUrl } = await fetchExternalUrlSafely(rawUrl);
    let text = extractTextFromHtml(html);
    const images = extractImageUrlsFromHtml(html, finalUrl);
    const suggestedUnitPlanImageUrls = pickSuggestedUnitPlanImageUrls(images);
    const logoUrl = extractLogoUrlFromHtml(html, finalUrl);
    const mapLink = extractGoogleMapsLinkFromHtml(html);
    const contactInfo = extractContactInfoFromHtml(html);

    if (!text.trim()) {
      return res.status(422).json({ error: 'Could not read any property details from that link' });
    }

    // Carried as plain lines in the summary text (rather than separate
    // fields the frontend has to wire up specially) so they flow through
    // the exact same Google Maps link / contact detail detection already
    // used for pasted brochure text.
    if (mapLink && !text.includes(mapLink)) {
      text = `${text}\nGoogle Maps: ${mapLink}`;
    }
    if (contactInfo.phone && !text.includes(contactInfo.phone)) {
      text = `${text}\nContact Number: ${contactInfo.phone}`;
    }
    if (contactInfo.email && !text.includes(contactInfo.email)) {
      text = `${text}\nContact Email: ${contactInfo.email}`;
    }

    res.json({ success: true, text, images, suggestedUnitPlanImageUrls, logoUrl, resolvedUrl: finalUrl });
  } catch (err) {
    console.error('Fetch property URL error:', err.message || err);
    res.status(422).json({ error: 'Could not fetch that link. Please check the URL or paste the details as text instead.' });
  }
});

// POST /api/fetch-property-image - server-side download of one image URL
// (selected from fetch-property-url's results) returned as a data URL, so
// the browser can turn it into a File without hitting the source site's
// CORS policy directly.
router.post('/fetch-property-image', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Authorization token required' });
    try {
      jwt.verify(token, process.env.JWT_SECRET || 'secret');
    } catch {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }

    const rawUrl = String(req.body.url || '').trim();
    if (!rawUrl) return res.status(400).json({ error: 'Image URL is required' });

    const parsedUrl = new URL(rawUrl);
    if (!/^https?:$/i.test(parsedUrl.protocol)) {
      return res.status(400).json({ error: 'Only http/https links are supported' });
    }
    await assertPublicHostname(parsedUrl.hostname);

    // Many sites only serve their own images when the request's Referer
    // matches their own site (hotlink protection) - since this is a
    // legitimate fetch-on-the-user's-behalf of a page they gave us, not
    // hotlinking for republishing, sending the real page as Referer (the
    // same header any browser tab open on that page would send) lets
    // those images download instead of getting a blank 403.
    const refererUrl = String(req.body.refererUrl || '').trim();
    let refererHeader;
    if (refererUrl) {
      try {
        refererHeader = new URL(refererUrl).origin;
      } catch {
        refererHeader = undefined;
      }
    }

    // Every redirect is checked for a public address too.
    const response = await fetchExternalUrlSafely(rawUrl, {
      responseType: 'arraybuffer',
      maxHops: 3,
      timeout: 10000,
      maxBytes: 8_000_000,
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        ...(refererHeader ? { Referer: refererHeader } : {})
      }
    });

    const contentType = String(response.headers['content-type'] || '');
    if (!contentType.startsWith('image/')) {
      return res.status(422).json({ error: 'That link is not an image' });
    }

    const base64 = Buffer.from(response.data).toString('base64');
    res.json({ success: true, dataUrl: `data:${contentType};base64,${base64}` });
  } catch (err) {
    const status = err.response?.status;
    console.error('Fetch property image error:', status || err.message || err);
    if (status === 403 || status === 401) {
      return res.status(422).json({ error: 'That site blocked the image download (hotlink protection). Save the image and upload it manually instead.' });
    }
    res.status(422).json({ error: 'Could not download that image' });
  }
});

// POST /api/add - Add new property (pending approval)
router.post('/add', handlePropertyUpload, async (req, res) => {
  try {
    const {
      listingIntent = 'development',
      projectName, companyName, propertyShareOption,
      developmentType, totalArea, areaUnit, flatSize, flatSizeMin, flatSizeMax, flatFacing, projectTotalUnits, floorToFloorHeight,
      northSideLength, southSideLength, eastSideLength, westSideLength,
      facing, roadFacingDirection, roadSize, frontageWidth, pincode, zoningClassification,
      developerRatio, partlySale, partlySaleUnit, partlySaleValue, partlySalePrice,
      state, city, locality, societyName, landmark, map, goodwill, advance,
      squareYardPrice, squareFeetPrice, rentPerSqFt, securityDeposit, depositDuration, leaseDurationYears, totalBudget, totalBudgetOnwards, amenitiesChargeExtra, priceRange, purchaseTimeline, description, address, selectedAmenities, coordinates,
      bedrooms, bathrooms, bhkBathrooms, floorNumber, totalFloors, furnishingStatus, possessionStatus,
      possessionDate, reraId, permissionNo, localityHighlights, projectHighlights
    } = req.body;

    // Get user details from token
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) {
      return res.status(401).json({ error: 'Authorization token required' });
    }
    
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    } catch (err) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    
    const user = await User.findById(decoded.id);
    
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!user.phone && !user.email) {
      return res.status(400).json({ error: 'User contact information not found. Please log in again.' });
    }

    const problem = listingProblem(req.body, { isAdmin: isAdminUser(user), accountType: user.accountType });
    if (problem) return res.status(400).json({ error: problem });

    const { listingOwner, createdAssistedUser } = await resolveListingOwnerForAdminUpload(req, user);
    const isAdminAssistedUpload = req.body.adminAssistedUpload === 'true';

    console.log(`Creating property for user: ${listingOwner.phone}${isAdminAssistedUpload ? ` assisted by admin ${user.phone}` : ''}`);

    const files = req.files || {};
    const normalizedArea = normalizeAreaForStorage(totalArea, areaUnit);
    const uploadNamingData = {
      listingIntent,
      developmentType,
      state,
      city,
      locality,
      societyName,
      landmark
    };
    const imageUrl = await saveFileToGridFS(files.image?.[0], uploadNamingData);
    const galleryImageUrls = (
      await Promise.all((files.images || []).slice(0, 10).map((file) => saveFileToGridFS(file, uploadNamingData)))
    ).filter(Boolean);
    const plotDiagramUrl = await saveFileToGridFS(files.plotDiagram?.[0], uploadNamingData);
    const listingImageUrl = galleryImageUrls[0] || imageUrl || (isDisplayableImageUpload(files.plotDiagram?.[0]) ? plotDiagramUrl : '');
    const videoUrl = await saveFileToGridFS(files.video?.[0], uploadNamingData);
    const propertyFormUrl = await saveFileToGridFS(files.propertyForm?.[0], uploadNamingData);
    const costSheetUrl = await saveFileToGridFS(files.costSheet?.[0], uploadNamingData);
    const companyLogoUrl = await saveFileToGridFS(files.companyLogo?.[0], uploadNamingData);
    const projectLogoUrl = await saveFileToGridFS(files.projectLogo?.[0], uploadNamingData);
    const floorPlanUnits = await buildFloorPlanUnits(req.body.floorPlanUnits, files.floorPlan || [], uploadNamingData);
    const floorPlanUrl = floorPlanUnits[0]?.imageUrl || '';

    const newProperty = new Property({
      listingIntent,
      projectName: projectName || '',
      companyName: companyName || '',
      companyLogoUrl,
      projectLogoUrl,
      propertyShareOption: propertyShareOption || '',
      developmentType,
      totalArea: normalizedArea.totalArea,
      areaUnit: normalizedArea.areaUnit,
      flatSize: flatSize || '',
      flatSizeMin: flatSizeMin || '',
      flatSizeMax: flatSizeMax || '',
      flatFacing: flatFacing || '',
      projectTotalUnits: projectTotalUnits || '',
      floorToFloorHeight: floorToFloorHeight || '',
      northSideLength,
      southSideLength,
      eastSideLength,
      westSideLength,
      facing,
      roadFacingDirection,
      roadSize,
      frontageWidth,
      pincode,
      zoningClassification,
      bedrooms: bedrooms || '',
      bathrooms: bathrooms || '',
      bhkBathrooms: parseJsonSafe(bhkBathrooms, {}),
      floorNumber: floorNumber || '',
      totalFloors: totalFloors || '',
      furnishingStatus: furnishingStatus || '',
      possessionStatus: possessionStatus || '',
      possessionDate: possessionDate || '',
      reraId: reraId || '',
      permissionNo: permissionNo || '',
      localityHighlights: localityHighlights || '',
      projectHighlights: projectHighlights || '',
      developerRatio: listingIntent === 'development' ? developerRatio : '',
      partlySale: listingIntent === 'development' ? (partlySale || '') : '',
      partlySaleUnit: listingIntent === 'development' ? (partlySaleUnit || 'Square Yard') : '',
      partlySaleValue: listingIntent === 'development' ? (partlySaleValue || '0') : '0',
      partlySalePrice: listingIntent === 'development' ? (partlySalePrice || '') : '',
      state: state || '',
      city,
      locality,
      societyName: societyName || '',
      landmark,
      map,
      coordinates,
      goodwill: listingIntent === 'development' ? (goodwill || '') : '',
      advance: listingIntent === 'development' ? (advance || '') : '',
      squareYardPrice: listingIntent === 'development' ? '' : (squareYardPrice || ''),
      squareFeetPrice: squareFeetPrice || '',
      rentPerSqFt: listingIntent === 'lease' ? (rentPerSqFt || '') : '',
      securityDeposit: listingIntent === 'lease' ? (securityDeposit || '') : '',
      depositDuration: listingIntent === 'lease' ? (depositDuration || '') : '',
      leaseDurationYears: listingIntent === 'lease' ? (leaseDurationYears || '') : '',
      totalBudget: totalBudget || '',
      totalBudgetOnwards: totalBudgetOnwards === 'true' || totalBudgetOnwards === true,
      amenitiesChargeExtra: amenitiesChargeExtra || '',
      priceRange: priceRange || '',
      purchaseTimeline: listingIntent === 'buy' ? (purchaseTimeline || '') : '',
      description: description || '',
      address,
      selectedAmenities: selectedAmenities ? JSON.parse(selectedAmenities) : [],
      imageUrl: listingImageUrl,
      images: galleryImageUrls,
      plotDiagramUrl,
      floorPlanUrl,
      floorPlanUnits,
      propertyFormUrl,
      costSheetUrl,
      videoUrl,
      contactEmail: listingOwner.email || '',
      contactPhone: listingOwner.phone,
      phone: listingOwner.phone,
      userId: listingOwner._id.toString(),
      status: 'pending',  // Set to pending for admin approval
    });

    await newProperty.save();
    
    console.log(`Property saved successfully with phone: ${newProperty.phone}, status: pending`);
    
    res.status(200).json({ 
      message: 'Property submitted successfully! It will be visible after admin approval.',
      property: newProperty,
      assistedOwner: isAdminAssistedUpload ? {
        id: listingOwner._id.toString(),
        phone: listingOwner.phone,
        accountType: listingOwner.accountType,
        fullName: `${listingOwner.firstName || ''} ${listingOwner.lastName || ''}`.trim()
      } : null,
      createdAssistedUser
    });
  } catch (err) {
    console.error('Save error:', err);
    res.status(err.statusCode || 500).json({
      error: err.statusCode ? err.message : 'Failed to save property',
      details: err.message 
    });
  }
});

// GET /api/all - Get all APPROVED properties only
router.get('/all', async (req, res) => {
  try {
    const properties = await Property.find({ status: 'approved', ...notExpiredCondition() });
    res.json(properties.map(stripOwnerContact));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch properties' });
  }
});

// GET /api/user-properties-by-phone/:phone - Get properties by phone (all statuses for user)
router.get('/user-properties-by-phone/:phone', async (req, res) => {
  try {
    const phone = String(req.params.phone || '');
    // Only your own listings (admins: anyone's).
    const user = await tokenUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in again.' });
    if (!isAdminUser(user) && normalizePhone(user.phone) !== normalizePhone(phone)) return res.status(403).json({ error: 'Not allowed' });

    const properties = await Property.find({ phone });

    res.json(properties);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch user properties' });
  }
});

router.get('/marketplace-stats', async (_req, res) => {
  try {
    const [builders, owners, mediators, approvedProperties] = await Promise.all([
      User.countDocuments({ accountType: 'builder' }),
      User.countDocuments({ accountType: 'owner' }),
      User.countDocuments({ accountType: 'mediator' }),
      Property.countDocuments({ status: 'approved', ...notExpiredCondition() })
    ]);

    res.json({
      builders,
      owners,
      mediators,
      ownersAndMediators: owners + mediators,
      approvedProperties
    });
  } catch (err) {
    console.error('Marketplace stats error:', err);
    res.status(500).json({ error: 'Failed to fetch marketplace stats' });
  }
});

// GET /api/properties/:id - Get single property
router.get('/properties/:id', async (req, res) => {
  try {
    const project = await Property.findById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    
    // Only return if approved (unless requested by owner)
    if (project.status !== 'approved') {
      const token = req.headers.authorization?.split(' ')[1];
      if (token) {
        try {
          const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
          const user = await User.findById(decoded.id);
          
          // Allow owner or admin to see pending/rejected properties
          if (isOwnerOrAdmin(user, project)) {
            return res.json({ project });
          }
        } catch (err) {
          // Token invalid, proceed with rejection
        }
      }
      return res.status(404).json({ error: 'Project not found' });
    }
    const token = req.headers.authorization?.split(' ')[1];
    let user = null;
    if (token) {
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
        user = await User.findById(decoded.id);
      } catch (err) {
        user = null;
      }
    }

    if (!isOwnerOrAdmin(user, project) && !user) {
      return res.status(401).json({
        error: 'Login required to view complete property details.',
        accessRequired: 'login_required'
      });
    }

    const canSeeContact = await canSeePropertyOwnerContact(user, project);
    const responseProject = canSeeContact ? project.toObject() : stripOwnerContact(project);
    if (project.companyName) {
      responseProject.companyProjectCount = await Property.countDocuments({
        companyName: project.companyName,
        status: 'approved'
      });
    }
    res.json({ project: responseProject });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error fetching project' });
  }
});

// GET /api/user-properties - Get current user's properties
router.get('/user-properties', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const ownerMatch = [{ userId: user._id.toString() }];
    if (user.phone) ownerMatch.push({ phone: user.phone });
    const properties = await Property.find({ $or: ownerMatch });

    console.log(`Found ${properties.length} properties for user ${user.phone || user.email}`);

    res.json(properties);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch user properties' });
  }
});

// Marketing leads (imported from the admin-linked Google Sheet) for the
// projects this user owns - same ownership rule as /user-properties.
// The builder's projects for whoever is logged in: the builder himself, or
// one of his team members (only the projects they work on).
const findOwnedProperties = async (req) => {
  const { status, ws } = await team.workspaceFromReq(req);
  if (status) return { status };
  return { properties: await team.workspaceProperties(ws), ws };
};

// GET /api/my-marketing-leads/whatsapp-conversations/:propertyId - the
// WhatsApp conversations (customers + builder) of one of the owner's projects.
router.get('/my-marketing-leads/whatsapp-conversations/:propertyId', async (req, res) => {
  try {
    const { status, properties, ws } = await findOwnedProperties(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Please log in' : 'User not found' });
    if (!team.seesAll(ws) || !properties.some((p) => String(p._id) === String(req.params.propertyId))) {
      return res.status(404).json({ error: 'Project not found' });
    }
    res.json(await buildConversations(req.params.propertyId));
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') return res.status(401).json({ error: 'Please log in again' });
    console.error('Error loading owner WhatsApp conversations:', error);
    res.status(500).json({ error: 'Failed to load WhatsApp conversations' });
  }
});

// GET /api/my-marketing-leads
router.get('/my-marketing-leads', async (req, res) => {
  try {
    const { status, properties, ws } = await findOwnedProperties(req);
    if (status) return res.status(status).json({ error: 'Unauthorized' });

    // Projects with a leads sheet, or with leads from HomeFeet ad campaigns.
    const withAdLeads = new Set(await MarketingLead.distinct('propertyId', {
      propertyId: { $in: properties.map((p) => String(p._id)) },
      source: { $in: ['meta_ads', 'google_ads', 'manual'] }
    }));
    const linked = properties.filter((p) => p.marketingSheetUrl || withAdLeads.has(String(p._id)));
    // Project details for the first "Chat on WhatsApp" message.
    const { projectShareText, SELECT: SHARE_SELECT } = require('../lib/projectShare');
    const { mapsLink } = require('../lib/marketingLeadWhatsApp');
    const shareOf = Object.fromEntries((await Property.find({ _id: { $in: linked.map((p) => p._id) } }).select(SHARE_SELECT).lean())
      .map((p) => { require('../lib/sharePreview').warmPreview(p.imageUrl); return [String(p._id), projectShareText(p, mapsLink)]; }));
    const leads = await MarketingLead.find({ propertyId: { $in: linked.map((p) => String(p._id)) }, ...team.visibilityFilter(ws) })
      .sort({ leadAt: -1, createdAt: -1 })
      .select('-rowKey -__v')
      .lean();
    // How many WhatsApp messages each lead has (for the lead card's chat link).
    const counts = await messageCounts(leads).catch(() => ({}));
    for (const l of leads) l.whatsappMessageCount = counts[String(l._id)] || 0;

    res.json({
      projects: linked.map((p) => ({
        propertyId: String(p._id),
        projectName: p.projectName || 'Untitled Project',
        locality: p.locality,
        city: p.city,
        syncedAt: p.marketingSheetSyncedAt,
        leadCount: p.marketingSheetLeadCount,
        shareText: shareOf[String(p._id)] || ''
      })),
      leads,
      // every project this person may add a lead to by hand (Direct Leads)
      addableProjects: await addableProjectsOf(properties),
      workspace: team.publicWorkspace(ws),
      assignees: await team.assignees(ws),
      aiCalling: await (async () => {
        const s = await AiCallSettings.findOne({ builderUserId: String(ws.builder._id) }).lean();
        // hasCalls: past calls exist, so the AI Calling tab (history) shows even when off.
        const hasCalls = Boolean(await require('../models/AiCall').exists(await require('../lib/aiCalls').callsFilterFor(ws.builder._id)));
        return { enabled: Boolean(s?.enabled), active: Boolean(s?.enabled && !s.paused && s.minutesBalance > 0), minutesBalance: s?.minutesBalance || 0, hasCalls };
      })()
    });
  } catch (err) {
    console.error('Error fetching marketing leads:', err);
    res.status(500).json({ error: 'Failed to fetch marketing leads' });
  }
});

// GET or POST /api/marketing-leads/run-auto-whatsapp?key=CRON_SECRET - lets
// an external timer (cron-job.org, UptimeRobot, Render Cron Job) wake the
// server and run the lead WhatsApp cycle every 10 minutes, even when nobody
// is using the site (Render's free plan sleeps after ~15 idle minutes).
// The secret can be sent as ?key= or the x-cron-secret header. It answers
// at once and runs in the background, so timer services never time out.
const runAutoWhatsAppFromCron = (req, res) => {
  const secret = process.env.CRON_SECRET;
  const given = req.headers['x-cron-secret'] || req.query.key;
  if (!secret || given !== secret) {
    return res.status(401).json({ error: secret ? 'Wrong key' : 'CRON_SECRET is not set on the server' });
  }
  runAutoWhatsAppCycle().catch((err) => console.error('[cron auto-whatsapp]', err.message));
  res.json({ success: true, started: true, at: new Date().toISOString() });
};
router.get('/marketing-leads/run-auto-whatsapp', runAutoWhatsAppFromCron);
router.post('/marketing-leads/run-auto-whatsapp', runAutoWhatsAppFromCron);

// Marketing-lead CRM: the owner of the lead's project, or a team member who
// may see it (admin / sales manager: all; others: leads assigned to them).
const findOwnedMarketingLead = async (req) => {
  const { status, properties, ws } = await findOwnedProperties(req);
  if (status) return { status };
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return { status: 404 };
  const lead = await MarketingLead.findById(req.params.id);
  if (!lead || !properties.some((p) => String(p._id) === lead.propertyId) || !team.canSeeLead(ws, lead)) return { status: 404 };
  return { lead, ws, readOnly: !team.canEditLead(ws, lead) };
};
const READ_ONLY = 'You handed this lead over: you can view it, but only the person it is assigned to can change it';

// Notes: everyone edits/deletes their own; builder, admin, sales manager any.
const mayChangeNote = (ws, note) => team.seesAll(ws) || note.createdBy === ws.actorName;

// POST /api/my-marketing-leads/assign  { leadIds: [], assignTo: '' | 'owner' | memberId }
router.post('/my-marketing-leads/assign', async (req, res) => {
  try {
    const { status, properties, ws } = await findOwnedProperties(req);
    if (status) return res.status(status).json({ error: 'Unauthorized' });
    if (!team.canAssign(ws)) return res.status(403).json({ error: 'Only the builder, admin or sales manager can assign leads' });
    const ids = (Array.isArray(req.body.leadIds) ? req.body.leadIds : []).filter((id) => mongoose.Types.ObjectId.isValid(id)).slice(0, 500);
    if (!ids.length) return res.status(400).json({ error: 'Choose leads to assign' });
    const who = await team.resolveAssignee(ws, String(req.body.assignTo || ''));
    if (who.error) return res.status(400).json({ error: who.error });
    const leads = await MarketingLead.find({ _id: { $in: ids }, propertyId: { $in: properties.map((p) => String(p._id)) } });
    const skipped = [];
    for (const lead of leads) {
      if (who.projectIds?.length && !who.projectIds.includes(lead.propertyId)) { skipped.push(lead.name || lead.phone); continue; }
      if (lead.assignedTo === who.id) continue;
      lead.assignedTo = who.id;
      lead.assignedToName = who.name;
      lead.assignedAt = who.id ? new Date() : null;
      lead.assignedBy = ws.actorName;
      team.logActivity(lead, ws, who.id ? `Assigned to ${who.name}` : 'Unassigned');
      await lead.save();
    }
    const fresh = await MarketingLead.find({ _id: { $in: leads.map((l) => l._id) } }).select('-rowKey -__v').lean();
    res.json({ success: true, leads: fresh, skipped });
  } catch (err) {
    console.error('Marketing lead assign error:', err);
    res.status(500).json({ error: 'Failed to assign leads' });
  }
});

// GET /api/my-marketing-leads/lead/:id/whatsapp - this lead's WhatsApp
// messages with HomeFeet (welcome, reminders, their replies).
router.get('/my-marketing-leads/lead/:id/whatsapp', async (req, res) => {
  try {
    const { status, lead } = await findOwnedMarketingLead(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Please log in' : 'Lead not found' });
    res.json({ messages: await leadThread(lead) });
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') return res.status(401).json({ error: 'Please log in again' });
    console.error('Error loading lead WhatsApp:', error);
    res.status(500).json({ error: 'Failed to load WhatsApp messages' });
  }
});

// POST /api/my-marketing-leads/lead/:id/whatsapp-opened - the builder / team
// member tapped "Chat on WhatsApp" (opens their own WhatsApp): note it in the
// lead's history, at most once per person per 30 minutes.
router.post('/my-marketing-leads/lead/:id/whatsapp-opened', async (req, res) => {
  try {
    const { status, lead, ws } = await findOwnedMarketingLead(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Please log in' : 'Lead not found' });
    const text = 'Opened WhatsApp chat with the customer';
    const recent = (lead.activity || []).some((a) => a.text === text && a.by === ws.actorName && Date.now() - new Date(a.at).getTime() < 30 * 60 * 1000);
    const first = !lead.whatsappChatStartedAt;
    if (first) {
      lead.whatsappChatStartedAt = new Date();
      lead.whatsappChatStartedBy = ws.actorName;
    }
    if (!recent) team.logActivity(lead, ws, first ? 'Opened WhatsApp chat with the customer (project details shared)' : text);
    if (first || !recent) await lead.save();
    res.json({ ok: true, logged: !recent, startedAt: lead.whatsappChatStartedAt, startedBy: lead.whatsappChatStartedBy });
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') return res.status(401).json({ error: 'Please log in again' });
    console.error('Error logging WhatsApp open:', error);
    res.status(500).json({ error: 'Failed to log' });
  }
});

// Mirror the lead's stage + notes into its Google Sheet rows (through the
// project's Apps Script, or the service account). Never fails the request; the outcome
// is recorded on the lead (sheetSyncStatus) and shown in the UI.
const syncLeadToSheet = async (lead) => {
  const property = await Property.findById(lead.propertyId).select('+marketingSheetScriptUrl').catch(() => null);
  if (property) await writeBackLead(lead, property);
};

const serializeMarketingLead = (lead) => {
  const obj = lead.toObject();
  delete obj.rowKey;
  delete obj.__v;
  return obj;
};

// PATCH /api/my-marketing-leads/lead/:id/crm  { crmStage?, nextFollowUpAt? }
router.patch('/my-marketing-leads/lead/:id/crm', async (req, res) => {
  try {
    const { status, lead, ws, readOnly } = await findOwnedMarketingLead(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Unauthorized' : 'Lead not found' });
    if (readOnly) return res.status(403).json({ error: READ_ONLY });

    let changed = false;
    if (req.body.crmStage !== undefined) {
      if (!CRM_STAGES.includes(req.body.crmStage)) return res.status(400).json({ error: 'Invalid CRM stage' });
      if (!team.canSetStage(ws, req.body.crmStage)) return res.status(403).json({ error: `A ${team.ROLE_LABEL[ws.role]} cannot move a lead to this stage` });
      const movedToVisit = req.body.crmStage === 'site_visit' && lead.crmStage !== 'site_visit';
      if (lead.crmStage !== req.body.crmStage) team.logActivity(lead, ws, `Stage: ${req.body.crmStage.replace('_', ' ')}`);
      lead.crmStage = req.body.crmStage;
      changed = true;
      // Builder team: Site Visit goes to the project's Site Executive.
      if (movedToVisit) await teamFlow.handOverToSiteExecutive(lead, String(ws.builder._id), lead.propertyId).catch((err) => console.error('[team hand-over]', err.message));
    }
    if (req.body.nextFollowUpAt !== undefined) {
      const parsed = req.body.nextFollowUpAt ? new Date(req.body.nextFollowUpAt) : null;
      if (parsed && Number.isNaN(parsed.getTime())) return res.status(400).json({ error: 'Invalid follow-up date' });
      team.logActivity(lead, ws, parsed ? `Follow-up: ${parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })}` : 'Follow-up cleared');
      lead.nextFollowUpAt = parsed;
      changed = true;
    }
    // Site visit day. Without a follow-up given too, the confirmation call is
    // set for the evening before (or early that morning).
    if (req.body.visitAt !== undefined) {
      const visit = req.body.visitAt ? new Date(req.body.visitAt) : null;
      if (visit && Number.isNaN(visit.getTime())) return res.status(400).json({ error: 'Invalid visit date' });
      const { confirmCallTime, fmtWhen } = require('../lib/visitConfirm');
      lead.visitAt = visit;
      team.logActivity(lead, ws, visit ? `Visit: ${visit.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })}` : 'Visit date cleared');
      if (visit && req.body.nextFollowUpAt === undefined) {
        lead.nextFollowUpAt = confirmCallTime(visit);
        team.logActivity(lead, ws, `Confirmation call: ${fmtWhen(lead.nextFollowUpAt)}`);
      }
      changed = true;
    }
    if (!changed) return res.status(400).json({ error: 'Nothing to update' });

    await lead.save();
    await syncLeadToSheet(lead);
    res.json({ success: true, lead: serializeMarketingLead(lead) });
  } catch (err) {
    console.error('Marketing lead CRM update error:', err);
    res.status(500).json({ error: 'Failed to update lead' });
  }
});

// POST /api/my-marketing-leads/manual - builder / team adds a lead by hand
// (walk-in, portal, another campaign, referral). It becomes a normal lead of
// the project: stages, follow-ups, WhatsApp, brochure, AI calling. Shown in
// Direct Leads. Same phone already a lead of the project: that lead is
// updated instead of making a duplicate.
// Unit types a project offers ("2 BHK", "2.5 BHK", "Villa"...), from its
// floor plans and BHK field, for the "Looking for" choice in Direct Leads.
const unitTypesOf = (p) => {
  const raw = [...(p.floorPlanUnits || []).map((u) => u.bedrooms), ...String(p.bedrooms || '').split(/[,/|]/)];
  return [...new Set(raw.map((x) => String(x || '').trim()).filter(Boolean).map((x) => (/^\d+(\.\d+)?$/.test(x) ? `${x} BHK` : x.replace(/\s*bhk$/i, ' BHK'))))].slice(0, 12);
};
const addableProjectsOf = async (properties) => {
  const full = await Property.find({ _id: { $in: properties.map((p) => p._id) } }).select('projectName societyName locality city bedrooms floorPlanUnits.bedrooms').lean();
  return full.map((p) => ({ propertyId: String(p._id), projectName: p.projectName || p.societyName || p.locality || 'Untitled Project', city: p.city || '', units: unitTypesOf(p) }));
};
const LOOKING_LABEL = 'Looking for (BHK / unit)';
const cleanLookingFor = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(','))
  .map((x) => String(x || '').replace(/\s+/g, ' ').trim().slice(0, 30)).filter(Boolean))].slice(0, 6).join(', ');
const MANUAL_SOURCES = { site_visit: 'Site visit (walk-in)', portal: 'HomeFeet portal', campaign: 'Other campaign', referral: 'Referral', other: 'Other' };
router.post('/my-marketing-leads/manual', async (req, res) => {
  try {
    const { status, properties, ws } = await findOwnedProperties(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Please log in' : 'User not found' });
    const b = req.body || {};
    const allowed = properties.find((p) => String(p._id) === String(b.propertyId || ''));
    if (!allowed) return res.status(400).json({ error: 'Choose the project' });
    const property = await Property.findById(allowed._id).select('userId projectName').lean();
    if (!property) return res.status(400).json({ error: 'Choose the project' });
    const lookingFor = cleanLookingFor(b.lookingFor);
    const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const digits = normalizePhone(b.phone);
    const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
    const leadSource = MANUAL_SOURCES[b.leadSource] ? b.leadSource : 'site_visit';
    const campaignName = String(b.campaignName || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const note = String(b.note || '').trim().slice(0, 1000);
    if (!name) return res.status(400).json({ error: 'Enter the customer name' });
    if (!/^[6-9]\d{9}$/.test(digits)) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number' });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email ID' });
    if (leadSource === 'campaign' && !campaignName) return res.status(400).json({ error: 'Enter the campaign name' });
    const visit = leadSource === 'site_visit';
    const visitStage = visit && team.canSetStage(ws, 'site_visit');
    const label = leadSource === 'campaign' ? campaignName : MANUAL_SOURCES[leadSource];
    const propertyId = String(property._id);
    const who = ws.actorName || 'Builder';
    const now = new Date();
    const mine = ws.role !== 'owner' && ws.memberId;

    // already a lead of this project (ad, sheet or added earlier): update that one
    const existing = await MarketingLead.findOne({ propertyId, phone: { $regex: digits + '$' } }).sort({ createdAt: 1 });
    if (existing) {
      if (!team.seesAll(ws) && existing.assignedTo && existing.assignedTo !== ws.memberId) {
        return res.status(409).json({ error: `${existing.name || 'This customer'} is already a lead of this project, handled by ${existing.assignedToName || 'someone else'}` });
      }
      if (!existing.name && name) existing.name = name;
      if (!existing.email && email) existing.email = email;
      if (lookingFor) existing.answers = [...(existing.answers || []).filter((a) => a.label !== LOOKING_LABEL), { label: LOOKING_LABEL, value: lookingFor }];
      existing.campaigns = [...new Set([...(existing.campaigns || []), label])];
      existing.enquiryDates = [...(existing.enquiryDates || []), now];
      existing.repeatCount = (existing.repeatCount || 1) + 1;
      existing.isRepeated = true;
      team.logActivity(existing, ws, `Came again: ${label}${visit ? ' - visited the site' : ''}`);
      if (visitStage && ['new', 'contacted'].includes(existing.crmStage)) { existing.crmStage = 'site_visit'; existing.visitAt = now; existing.followUpReminderSentFor = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); }
      if (note) existing.notes.push({ text: note, createdBy: who });
      await existing.save();
      await syncLeadToSheet(existing);
      return res.json({ success: true, merged: true, lead: serializeMarketingLead(existing) });
    }

    const lead = new MarketingLead({
      propertyId,
      ownerUserId: String(property.userId || ''),
      rowKey: 'manual:' + new mongoose.Types.ObjectId(),
      source: 'manual',
      leadSource,
      addedBy: who,
      leadAt: now,
      name,
      phone: '+91' + digits,
      email,
      campaigns: [label],
      answers: lookingFor ? [{ label: LOOKING_LABEL, value: lookingFor }] : [],
      enquiryDates: [now],
      crmStage: visitStage ? 'site_visit' : 'new',
      visitAt: visit ? now : null,
      // already at the site today: no "your visit is today" reminder
      followUpReminderSentFor: visit ? now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : '',
      skipAutoAiCall: !b.aiCall,
      // walk-ins usually do not need the automatic welcome: only when asked
      whatsappStatus: b.sendWelcome ? '' : 'skipped',
      whatsappError: b.sendWelcome ? '' : 'Added by hand - welcome not sent',
      notes: note ? [{ text: note, createdBy: who }] : [],
      activity: [{ at: now, by: who, text: `Added by hand: ${label}` }],
      ...(mine ? { assignedTo: String(ws.memberId), assignedToName: who, assignedAt: now, assignedBy: who } : {})
    });
    await lead.save();
    if (!mine) await teamFlow.autoAssignNewLeads(propertyId).catch((err) => console.error('[team round-robin]', err.message));
    if (b.aiCall) setImmediate(() => require('../lib/aiCalls').runAiCallCycle().catch(() => {}));
    if (b.sendWelcome) await require('../lib/marketingLeadWhatsApp').sendWelcomeForLead(lead._id).catch((err) => console.error('[manual lead welcome]', err.message));
    const saved = await MarketingLead.findById(lead._id);
    res.status(201).json({ success: true, lead: serializeMarketingLead(saved) });
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') return res.status(401).json({ error: 'Please log in again' });
    console.error('Manual lead error:', err);
    res.status(500).json({ error: 'Could not save the lead' });
  }
});

// POST /api/my-marketing-leads/lead/:id/notes  { text }
router.post('/my-marketing-leads/lead/:id/notes', async (req, res) => {
  try {
    const { status, lead, ws, readOnly } = await findOwnedMarketingLead(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Unauthorized' : 'Lead not found' });
    if (readOnly) return res.status(403).json({ error: READ_ONLY });

    const text = String(req.body.text || '').trim().slice(0, 1000);
    if (!text) return res.status(400).json({ error: 'Note cannot be empty' });

    lead.notes.push({ text, createdBy: ws.actorName });
    await lead.save();
    await syncLeadToSheet(lead);
    res.json({ success: true, lead: serializeMarketingLead(lead) });
  } catch (err) {
    console.error('Marketing lead note error:', err);
    res.status(500).json({ error: 'Failed to add note' });
  }
});

// PATCH /api/my-marketing-leads/lead/:id/notes/:noteId  { text } - edit a note
router.patch('/my-marketing-leads/lead/:id/notes/:noteId', async (req, res) => {
  try {
    const { status, lead, ws, readOnly } = await findOwnedMarketingLead(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Unauthorized' : 'Lead not found' });
    if (readOnly) return res.status(403).json({ error: READ_ONLY });

    const note = lead.notes.id(req.params.noteId);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    if (!mayChangeNote(ws, note)) return res.status(403).json({ error: 'You can only change your own notes' });
    const text = String(req.body.text || '').trim().slice(0, 1000);
    if (!text) return res.status(400).json({ error: 'Note cannot be empty' });

    note.text = text;
    note.editedAt = new Date();
    await lead.save();
    await syncLeadToSheet(lead);
    res.json({ success: true, lead: serializeMarketingLead(lead) });
  } catch (err) {
    console.error('Marketing lead note edit error:', err);
    res.status(500).json({ error: 'Failed to edit note' });
  }
});

// DELETE /api/my-marketing-leads/lead/:id/notes/:noteId
router.delete('/my-marketing-leads/lead/:id/notes/:noteId', async (req, res) => {
  try {
    const { status, lead, ws, readOnly } = await findOwnedMarketingLead(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Unauthorized' : 'Lead not found' });
    if (readOnly) return res.status(403).json({ error: READ_ONLY });

    const note = lead.notes.id(req.params.noteId);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    if (!mayChangeNote(ws, note)) return res.status(403).json({ error: 'You can only delete your own notes' });
    note.deleteOne();
    await lead.save();
    await syncLeadToSheet(lead);
    res.json({ success: true, lead: serializeMarketingLead(lead) });
  } catch (err) {
    console.error('Marketing lead note delete error:', err);
    res.status(500).json({ error: 'Failed to delete note' });
  }
});

// GET /api/prospect-buyers - Buyer requirements matching this owner/builder/agent's own
// listings, included with an active Owner Plan subscription (Basic/Standard/Premium).
router.get('/prospect-buyers', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const hasOwnerAccountType = ['owner', 'mediator', 'builder'].includes(user.accountType);
    const hasActivePlan = user.ownerPlanTier && user.ownerPlanTier !== 'none' &&
      user.ownerPlanExpiresAt && new Date(user.ownerPlanExpiresAt) > new Date();
    if (!hasOwnerAccountType || !hasActivePlan) {
      return res.status(403).json({
        error: 'Prospect Buyers is available to Owner Plan subscribers.',
        accessRequired: 'owner_plan_required'
      });
    }

    const ownerMatch = [{ userId: user._id.toString() }];
    if (user.phone) ownerMatch.push({ phone: user.phone });
    const myListings = await Property.find({
      $or: ownerMatch,
      listingIntent: { $in: ['development', 'sell'] },
      status: 'approved'
    }).select('city locality developmentType totalArea areaUnit squareYardPrice squareFeetPrice totalBudget projectName');

    if (myListings.length === 0) {
      return res.json({ buyers: [] });
    }

    const myCities = [...new Set(myListings.map((p) => (p.city || '').trim().toLowerCase()).filter(Boolean))];
    const cityRegexes = myCities.map((city) => new RegExp(`^${escapeRegex(city)}$`, 'i'));

    const buyerRequirements = await Property.find({
      listingIntent: 'buy',
      status: 'approved',
      userId: { $ne: user._id.toString() },
      city: { $in: cityRegexes }
    }).sort({ createdAt: -1 });

    const cityMatches = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
    const typeMatches = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();

    const matchesListing = (buyerReq, listing) => {
      if (!cityMatches(buyerReq.city, listing.city)) return false;
      if (!typeMatches(buyerReq.developmentType, listing.developmentType)) return false;

      if (buyerReq.areaUnit && listing.areaUnit && buyerReq.areaUnit.toLowerCase() === listing.areaUnit.toLowerCase()) {
        if (!rangesOverlapOrUnknown(buyerReq.totalArea, listing.totalArea)) return false;
      }

      const priceField = buyerReq.squareYardPrice ? 'squareYardPrice' : buyerReq.squareFeetPrice ? 'squareFeetPrice' : null;
      if (priceField && listing[priceField]) {
        if (!rangesOverlapOrUnknown(buyerReq[priceField], listing[priceField])) return false;
      } else if (buyerReq.totalBudget && listing.totalBudget) {
        if (!rangesOverlapOrUnknown(buyerReq.totalBudget, listing.totalBudget)) return false;
      }

      return true;
    };

    const buyers = buyerRequirements
      .map((buyerReq) => {
        const matchedListings = myListings.filter((listing) => matchesListing(buyerReq, listing));
        if (!matchedListings.length) return null;
        return {
          ...buyerReq.toObject(),
          matchedListings: matchedListings.map((listing) => ({
            _id: listing._id,
            projectName: listing.projectName,
            locality: listing.locality,
            city: listing.city
          }))
        };
      })
      .filter(Boolean);

    res.json({ buyers });
  } catch (err) {
    console.error('Prospect buyers error:', err);
    res.status(500).json({ error: 'Failed to fetch prospect buyers' });
  }
});

// GET /api/agents - Public directory of agents (mediator accounts). Never returns phone/email.
router.get('/agents', async (req, res) => {
  try {
    const { state, city, specialization, language, minExperience, maxExperience } = req.query;

    const match = { accountType: 'mediator' };
    if (state) match.state = new RegExp(`^${escapeRegex(String(state))}$`, 'i');
    if (city) match.city = new RegExp(`^${escapeRegex(String(city))}$`, 'i');
    if (specialization) match.agentSpecializations = specialization;
    if (language) match.agentLanguages = language;
    if (minExperience || maxExperience) {
      match.agentExperienceYears = {};
      if (minExperience) match.agentExperienceYears.$gte = Number(minExperience);
      if (maxExperience) match.agentExperienceYears.$lte = Number(maxExperience);
    }

    const agents = await User.find(match)
      .select('firstName lastName city state phone agentCompanyName agentExperienceYears agentLanguages agentSpecializations createdAt')
      .sort({ createdAt: -1 });

    const propertiesCounts = await Promise.all(agents.map((agent) => {
      const ownerMatch = [{ userId: agent._id.toString() }];
      if (agent.phone) ownerMatch.push({ phone: agent.phone });
      return Property.countDocuments({ status: 'approved', $and: [{ $or: ownerMatch }, notExpiredCondition()] });
    }));

    res.json(agents.map((agent, index) => ({
      id: agent._id.toString(),
      firstName: agent.firstName,
      lastName: agent.lastName,
      city: agent.city || '',
      state: agent.state || '',
      agentCompanyName: agent.agentCompanyName || '',
      agentExperienceYears: agent.agentExperienceYears ?? null,
      agentLanguages: agent.agentLanguages || [],
      agentSpecializations: agent.agentSpecializations || [],
      propertiesCount: propertiesCounts[index]
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch agents' });
  }
});

// GET /api/agents/:id - Agent public profile with their approved listings.
// Phone number is only included if the requester has an active membership,
// is the agent themselves, or is an admin.
router.get('/agents/:id', async (req, res) => {
  try {
    const agent = await User.findOne({ _id: req.params.id, accountType: 'mediator' });
    if (!agent) {
      return res.status(404).json({ error: 'Agent not found' });
    }

    let requester = null;
    const token = req.headers.authorization?.split(' ')[1];
    if (token) {
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
        requester = await User.findById(decoded.id);
      } catch {
        requester = null;
      }
    }

    const isSelfOrAdmin = Boolean(requester) && (
      requester._id.toString() === agent._id.toString() ||
      requester.accountType === 'admin' ||
      ADMIN_PHONES.includes(requester.phone) ||
      isAdminEmailMatch(requester)
    );
    const canSeePhone = isSelfOrAdmin || (requester && hasActiveMarketplaceSubscription(requester));

    const ownerMatch = [{ userId: agent._id.toString() }];
    if (agent.phone) ownerMatch.push({ phone: agent.phone });
    const properties = await Property.find({ status: 'approved', $and: [{ $or: ownerMatch }, notExpiredCondition()] }).sort({ createdAt: -1 });

    res.json({
      id: agent._id.toString(),
      firstName: agent.firstName,
      lastName: agent.lastName,
      city: agent.city || '',
      state: agent.state || '',
      agentCompanyName: agent.agentCompanyName || '',
      agentExperienceYears: agent.agentExperienceYears ?? null,
      agentLanguages: agent.agentLanguages || [],
      agentSpecializations: agent.agentSpecializations || [],
      phone: canSeePhone ? agent.phone : '',
      phoneLocked: !canSeePhone,
      properties: properties.map(stripOwnerContact)
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch agent profile' });
  }
});

// DELETE /api/properties/:id - Delete property
router.delete('/properties/:id', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const property = await Property.findOneAndDelete({ 
      _id: req.params.id, 
      phone: user.phone
    });
    
    if (!property) {
      return res.status(404).json({ 
        error: 'Property not found or you do not have permission to delete it' 
      });
    }
    
    console.log(`Property deleted successfully by user: ${user.phone}`);
    
    res.json({ success: true, message: 'Property deleted successfully' });
  } catch (err) {
    console.error('Delete error:', err);
    res.status(500).json({ error: 'Failed to delete property' });
  }
});

// PUT /api/properties/:id - Update property
router.put('/properties/:id', handlePropertyUpload, async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const files = req.files || {};
    const isAdminUser = user.accountType === 'admin' || ADMIN_PHONES.includes(user.phone) || isAdminEmailMatch(user);

    const updates = {
      ...req.body
    };

    const problem = listingProblem(updates, { partial: true, isAdmin: isAdminUser, accountType: user.accountType });
    if (problem) return res.status(400).json({ error: problem });

    if (updates.totalArea !== undefined || updates.areaUnit !== undefined) {
      const normalizedArea = normalizeAreaForStorage(updates.totalArea, updates.areaUnit);
      updates.totalArea = normalizedArea.totalArea;
      updates.areaUnit = normalizedArea.areaUnit;
    }

    if (isAdminUser) {
      delete updates.userId;
      if (updates.contactPhone !== undefined || updates.phone !== undefined) {
        const nextPhone = normalizePhone(updates.contactPhone || updates.phone);
        if (!/^\d{10}$/.test(nextPhone)) {
          return res.status(400).json({ error: 'Owner or mediator contact phone must be 10 digits' });
        }
        updates.contactPhone = nextPhone;
        updates.phone = nextPhone;
      }
      if (updates.contactEmail !== undefined) {
        updates.contactEmail = String(updates.contactEmail || '').trim();
      }
      if (!updates.status) delete updates.status;
    } else {
      delete updates.contactEmail;
      updates.phone = user.phone;
      updates.contactPhone = user.phone;
      updates.status = 'pending';  // Reset to pending when owner edits
    }

    if (typeof updates.selectedAmenities === 'string') {
      try {
        updates.selectedAmenities = JSON.parse(updates.selectedAmenities);
      } catch {
        updates.selectedAmenities = [];
      }
    }

    if (typeof updates.bhkBathrooms === 'string') {
      updates.bhkBathrooms = parseJsonSafe(updates.bhkBathrooms, {});
    }

    const uploadNamingData = {
      listingIntent: updates.listingIntent,
      developmentType: updates.developmentType,
      state: updates.state,
      city: updates.city,
      locality: updates.locality,
      societyName: updates.societyName,
      landmark: updates.landmark
    };

    if (files.image?.[0]) {
      updates.imageUrl = await saveFileToGridFS(files.image[0], uploadNamingData);
    }
    if (files.images?.length) {
      const galleryImageUrls = (
        await Promise.all(files.images.slice(0, 10).map((file) => saveFileToGridFS(file, uploadNamingData)))
      ).filter(Boolean);
      updates.images = galleryImageUrls;
      if (galleryImageUrls[0]) {
        updates.imageUrl = galleryImageUrls[0];
      }
    }
    if (files.plotDiagram?.[0]) {
      updates.plotDiagramUrl = await saveFileToGridFS(files.plotDiagram[0], uploadNamingData);
      if (!updates.imageUrl && isDisplayableImageUpload(files.plotDiagram[0])) {
        const currentProperty = await Property.findById(req.params.id).select('imageUrl');
        if (!currentProperty?.imageUrl) {
          updates.imageUrl = updates.plotDiagramUrl;
        }
      }
    }
    if (files.video?.[0]) {
      updates.videoUrl = await saveFileToGridFS(files.video[0], uploadNamingData);
    }
    if (typeof updates.floorPlanUnits === 'string') {
      const floorPlanUnits = await buildFloorPlanUnits(updates.floorPlanUnits, files.floorPlan || [], uploadNamingData);
      updates.floorPlanUnits = floorPlanUnits;
      updates.floorPlanUrl = floorPlanUnits[0]?.imageUrl || '';
    }
    if (files.propertyForm?.[0]) {
      updates.propertyFormUrl = await saveFileToGridFS(files.propertyForm[0], uploadNamingData);
    }
    if (files.costSheet?.[0]) {
      updates.costSheetUrl = await saveFileToGridFS(files.costSheet[0], uploadNamingData);
    }
    if (files.companyLogo?.[0]) {
      updates.companyLogoUrl = await saveFileToGridFS(files.companyLogo[0], uploadNamingData);
    }
    if (files.projectLogo?.[0]) {
      updates.projectLogoUrl = await saveFileToGridFS(files.projectLogo[0], uploadNamingData);
    }

    const updated = await Property.findOneAndUpdate(
      isAdminUser ? { _id: req.params.id } : { _id: req.params.id, phone: user.phone },
      updates,
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ 
        error: 'Property not found or you do not have permission to update it' 
      });
    }
    
    console.log(`Property updated successfully by user: ${user.phone}`);
    
    res.json({ success: true, updated });
  } catch (err) {
    console.error('Update error:', err);
    res.status(500).json({ error: 'Failed to update property' });
  }
});

// POST /api/shortlist - Save a property to the current user's shortlist
router.post('/shortlist', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const { propertyId } = req.body;
    const property = await Property.findById(propertyId);
    if (!property) return res.status(404).json({ error: 'Property not found' });

    await Shortlist.findOneAndUpdate(
      { userId: user._id.toString(), propertyId },
      { userId: user._id.toString(), propertyId },
      { upsert: true, new: true }
    );

    res.status(200).json({ success: true, shortlisted: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save shortlist' });
  }
});

// DELETE /api/shortlist/:propertyId - Remove a property from the current user's shortlist
router.delete('/shortlist/:propertyId', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    await Shortlist.deleteOne({ userId: user._id.toString(), propertyId: req.params.propertyId });
    res.status(200).json({ success: true, shortlisted: false });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to remove shortlist' });
  }
});

// GET /api/my-shortlist - List the current user's shortlisted properties
router.get('/my-shortlist', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const entries = await Shortlist.find({ userId: user._id.toString() })
      .populate('propertyId')
      .sort({ createdAt: -1 });

    const results = await Promise.all(entries.map(async (entry) => {
      const property = entry.propertyId;
      if (!property) return null;
      const canSeeContact = await canSeePropertyOwnerContact(user, property);
      return {
        _id: entry._id,
        createdAt: entry.createdAt,
        property: canSeeContact ? property : stripOwnerContact(property)
      };
    }));

    res.json(results.filter(Boolean));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch shortlist' });
  }
});

// POST /api/interests - Record interest
router.post('/interests', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const isBuilder = user.accountType === 'builder';
    const isBuyer = ['owner', 'mediator', 'buyer'].includes(user.accountType);
    if (!isBuilder && !isBuyer) {
      return res.status(403).json({ error: 'Only builders, owners, or agents can request owner contact' });
    }
    if (isBuilder && user.builderVerificationStatus !== 'approved') {
      return res.status(403).json({ error: 'Builder verification must be approved before contacting owners' });
    }

    const { propertyId, message } = req.body;
    const property = await Property.findById(propertyId);
    if (!property || property.status !== 'approved') {
      return res.status(404).json({ error: 'Property not found' });
    }
    if (property.userId === user._id.toString()) {
      return res.status(400).json({ error: 'You cannot request contact for your own listing' });
    }

    const paidBuilder = isBuilder && (hasActiveBuilderSubscription(user) || (user.buyerContactCredits || 0) > 0);
    const buyerInstantEligible = isBuyer && (
      hasActiveMarketplaceSubscription(user) || !user.buyerFreeContactUsed || (user.buyerContactCredits || 0) > 0
    );
    const instantUnlockEligible = paidBuilder || buyerInstantEligible;

    let interest = await Interest.findOne({ userId: user._id.toString(), propertyId });
    if (!interest) {
      interest = await Interest.create({
        userId: user._id.toString(),
        ownerId: property.userId,
        propertyId,
        message: message || '',
        status: instantUnlockEligible ? 'accepted' : 'requested',
        respondedAt: instantUnlockEligible ? new Date() : null
      });
    } else if (instantUnlockEligible && (!interest.contactUnlocked || interest.status !== 'accepted')) {
      interest.status = 'accepted';
      interest.respondedAt = interest.respondedAt || new Date();
      if (message) interest.message = message;
      await interest.save();
    }

    let unlock = { unlocked: false };
    if (interest.status === 'accepted') {
      unlock = isBuyer ? await unlockBuyerContact(user, interest) : await unlockBuilderContact(user, interest);
    }

    const freeRemaining = isBuyer
      ? (user.buyerFreeContactUsed ? 0 : 1)
      : Math.max((user.freeContactCredits || 2) - (user.contactUnlocksUsed || 0), 0);

    res.status(200).json({
      message: interest.status === 'accepted'
        ? unlock.unlocked
          ? isBuyer
            ? unlock.via === 'subscription'
              ? 'Marketplace subscription active. Owner contact details are available without owner approval.'
              : unlock.via === 'buyer_free'
                ? 'Your free contact reveal has been used for this property. Contact details are available.'
                : 'A contact-reveal credit was used. Contact details are available.'
            : unlock.via === 'subscription'
              ? 'Paid builder membership active. Owner contact details are available without owner approval.'
              : unlock.via === 'buyer_credit'
                ? 'A contact-reveal credit was used. Contact details are available.'
                : 'Owner approved your request. Contact details are available.'
          : isBuyer
            ? 'Your free reveal and purchased credits are used. Buy a contact pack to unlock more contacts, or wait for the owner to respond.'
            : 'Your free owner-contact credits are used. Buy a contact pack to unlock more contacts, or wait for the owner to respond.'
        : 'Interest sent to owner. Contact details unlock after owner accepts.',
      interest,
      contactUnlocked: interest.status === 'accepted' && unlock.unlocked,
      paymentRequired: interest.status === 'accepted' && Boolean(unlock.paymentRequired),
      subscription: isBuyer ? {
        buyerFreeContactUsed: user.buyerFreeContactUsed,
        buyerContactCredits: user.buyerContactCredits || 0,
        freeRemaining
      } : {
        plan: user.builderSubscriptionPlan,
        expiresAt: user.builderSubscriptionExpiresAt,
        buyerContactCredits: user.buyerContactCredits || 0,
        freeRemaining
      },
      contact: interest.status === 'accepted' && unlock.unlocked ? {
        phone: property.contactPhone || property.phone,
        email: property.contactEmail
      } : null
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save interest' });
  }
});

// GET /api/interests/:userId - Get user's interests
router.get('/interests/:userId', async (req, res) => {
  try {
    // Only your own interests (admins: anyone's).
    const user = await tokenUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in again.' });
    if (!isAdminUser(user) && String(user._id) !== String(req.params.userId)) return res.status(403).json({ error: 'Not allowed' });
    const interests = await Interest.find({ userId: req.params.userId }).populate('propertyId');
    res.json(interests.map((interest) => ({
      ...interest.toObject(),
      propertyId: interest.propertyId ? stripOwnerContact(interest.propertyId) : interest.propertyId
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch interests' });
  }
});

router.get('/my-interests', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const direction = String(req.query.as || '').toLowerCase();
    const ws = await team.workspaceOf(user);
    if (ws.role !== 'owner') {
      // Team member: the builder's Direct Leads they may work on.
      const teamLeads = await Interest.find({ userId: String(ws.builder._id), ...team.visibilityFilter(ws) })
        .populate('propertyId')
        .sort({ timestamp: -1 });
      return res.json(teamLeads.map((interest) => serializeInterestForUser(interest, ws.builder)));
    }
    const query = direction === 'buyer'
      ? { userId: user._id.toString() }
      : direction === 'owner'
        ? { ownerId: user._id.toString() }
        : ['owner', 'mediator'].includes(user.accountType)
          ? { ownerId: user._id.toString() }
          : { userId: user._id.toString() };
    const interests = await Interest.find(query)
      .populate('propertyId')
      .sort({ timestamp: -1 });
    res.json(interests.map((interest) => serializeInterestForUser(interest, user)));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch interests' });
  }
});

const CRM_STAGES = ['new', 'contacted', 'site_visit', 'negotiation', 'won', 'lost'];

// POST /api/interests/assign  { leadIds: [], assignTo: '' | 'owner' | memberId } - Direct Leads
router.post('/interests/assign', async (req, res) => {
  try {
    const { status, ws } = await team.workspaceFromReq(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Unauthorized' : 'User not found' });
    if (!team.canAssign(ws)) return res.status(403).json({ error: 'Only the builder, admin or sales manager can assign leads' });
    const ids = (Array.isArray(req.body.leadIds) ? req.body.leadIds : []).filter((id) => mongoose.Types.ObjectId.isValid(id)).slice(0, 500);
    if (!ids.length) return res.status(400).json({ error: 'Choose leads to assign' });
    const who = await team.resolveAssignee(ws, String(req.body.assignTo || ''));
    if (who.error) return res.status(400).json({ error: who.error });
    const leads = await Interest.find({ _id: { $in: ids }, userId: String(ws.builder._id) });
    for (const lead of leads) {
      if (lead.assignedTo === who.id) continue;
      lead.assignedTo = who.id;
      lead.assignedToName = who.name;
      lead.assignedAt = who.id ? new Date() : null;
      lead.assignedBy = ws.actorName;
      team.logActivity(lead, ws, who.id ? `Assigned to ${who.name}` : 'Unassigned');
      await lead.save();
    }
    const fresh = await Interest.find({ _id: { $in: leads.map((l) => l._id) } }).populate('propertyId');
    res.json({ success: true, interests: fresh.map((i) => serializeInterestForUser(i, ws.builder)) });
  } catch (err) {
    console.error('Direct lead assign error:', err);
    res.status(500).json({ error: 'Failed to assign leads' });
  }
});

// PATCH /api/interests/:id/crm - the requester's own lead-pipeline
// tracking (stage + follow-up reminder) for one of their Interest
// records. Only the requester who created the lead can manage it - this
// is their personal CRM, not something the property owner sees or
// controls, and it never touches the real `status`/contact-unlock logic.
router.patch('/interests/:id/crm', async (req, res) => {
  try {
    const { status, ws } = await team.workspaceFromReq(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Unauthorized' : 'User not found' });
    const user = ws.builder;
    const lead = await Interest.findOne({ _id: req.params.id, userId: String(user._id), ...team.visibilityFilter(ws) }).catch(() => null);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    if (!team.canEditLead(ws, lead)) return res.status(403).json({ error: 'You handed this lead over: you can view it, but only the person it is assigned to can change it' });
    const activity = [];

    const update = {};
    if (req.body.crmStage !== undefined) {
      if (!CRM_STAGES.includes(req.body.crmStage)) {
        return res.status(400).json({ error: 'Invalid CRM stage' });
      }
      if (!team.canSetStage(ws, req.body.crmStage)) {
        return res.status(403).json({ error: `A ${team.ROLE_LABEL[ws.role]} cannot move a lead to this stage` });
      }
      if (lead.crmStage !== req.body.crmStage) activity.push(`Stage: ${req.body.crmStage.replace('_', ' ')}`);
      update.crmStage = req.body.crmStage;
    }
    if (req.body.nextFollowUpAt !== undefined) {
      const parsed = req.body.nextFollowUpAt ? new Date(req.body.nextFollowUpAt) : null;
      if (parsed && Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ error: 'Invalid follow-up date' });
      }
      activity.push(parsed ? `Follow-up: ${parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })}` : 'Follow-up cleared');
      update.nextFollowUpAt = parsed;
    }
    if (req.body.followUpNote !== undefined) {
      update.followUpNote = String(req.body.followUpNote || '').trim().slice(0, 300);
    }
    if (!Object.keys(update).length) {
      return res.status(400).json({ error: 'Nothing to update' });
    }

    if (activity.length) {
      update.$push = { activity: { $each: activity.map((text) => ({ at: new Date(), by: ws.actorName, text })), $slice: -50 } };
    }
    let interest = await Interest.findOneAndUpdate(
      { _id: lead._id },
      update,
      { new: true }
    ).populate('propertyId');
    if (!interest) return res.status(404).json({ error: 'Lead not found' });
    // Builder team: Site Visit goes to a Site Executive (one who works on all projects).
    if (update.crmStage === 'site_visit' && lead.crmStage !== 'site_visit') {
      const fresh = await Interest.findById(lead._id);
      if (await teamFlow.handOverToSiteExecutive(fresh, String(user._id), null).catch(() => '')) {
        await fresh.save();
        interest = await Interest.findById(lead._id).populate('propertyId');
      }
    }

    res.json({ success: true, interest: serializeInterestForUser(interest, user) });
  } catch (err) {
    console.error('CRM update error:', err);
    res.status(500).json({ error: 'Failed to update lead' });
  }
});

// POST /api/interests/:id/notes - append a note to a lead's activity log.
router.post('/interests/:id/notes', async (req, res) => {
  try {
    const { status, ws } = await team.workspaceFromReq(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Unauthorized' : 'User not found' });
    const user = ws.builder;

    const text = String(req.body.text || '').trim();
    if (!text) return res.status(400).json({ error: 'Note text is required' });
    if (text.length > 1000) return res.status(400).json({ error: 'Note is too long (max 1000 characters)' });

    const interest = await Interest.findOneAndUpdate(
      { _id: mongoose.Types.ObjectId.isValid(req.params.id) ? req.params.id : null, userId: user._id.toString(), ...team.editFilter(ws) },
      {
        $push: {
          notes: {
            text,
            createdAt: new Date(),
            createdBy: ws.actorName
          }
        }
      },
      { new: true }
    ).populate('propertyId');
    if (!interest) return res.status(404).json({ error: 'Lead not found' });

    res.json({ success: true, interest: serializeInterestForUser(interest, user) });
  } catch (err) {
    console.error('Add note error:', err);
    res.status(500).json({ error: 'Failed to add note' });
  }
});

router.patch('/interests/:id/respond', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const { status } = req.body;
    if (!['accepted', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Invalid response status' });
    }

    const interest = await Interest.findOneAndUpdate(
      { _id: req.params.id, ownerId: user._id.toString() },
      { status, respondedAt: new Date() },
      { new: true }
    ).populate('propertyId');
    if (!interest) return res.status(404).json({ error: 'Interest not found' });

    let unlock = { unlocked: false };
    if (status === 'accepted') {
      const requester = await User.findById(interest.userId);
      if (requester) {
        unlock = ['owner', 'mediator', 'buyer'].includes(requester.accountType)
          ? await unlockBuyerContact(requester, interest)
          : await unlockBuilderContact(requester, interest);
        await interest.populate('propertyId');
      }
    }

    res.json({
      success: true,
      interest,
      contactUnlocked: Boolean(unlock.unlocked),
      paymentRequired: Boolean(unlock.paymentRequired)
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update interest' });
  }
});

router.get('/chat/:interestId', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    const interest = await Interest.findById(req.params.interestId).populate('propertyId');
    if (!user || !interest) return res.status(404).json({ error: 'Chat not found' });
    if (interest.status !== 'accepted') return res.status(403).json({ error: 'Chat unlocks after mutual interest' });
    if (![interest.userId, interest.ownerId].includes(user._id.toString())) {
      return res.status(403).json({ error: 'Access denied' });
    }
    const messages = await Message.find({ interestId: interest._id }).sort({ createdAt: 1 });
    res.json({ interest, messages });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch chat' });
  }
});

router.post('/chat/:interestId/messages', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    const interest = await Interest.findById(req.params.interestId);
    if (!user || !interest) return res.status(404).json({ error: 'Chat not found' });
    if (interest.status !== 'accepted') return res.status(403).json({ error: 'Chat unlocks after mutual interest' });
    const senderId = user._id.toString();
    if (![interest.userId, interest.ownerId].includes(senderId)) {
      return res.status(403).json({ error: 'Access denied' });
    }
    const recipientId = senderId === interest.userId ? interest.ownerId : interest.userId;
    const message = await Message.create({
      interestId: interest._id,
      propertyId: interest.propertyId,
      senderId,
      recipientId,
      body: req.body.body
    });
    res.status(201).json(message);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

router.post('/contact-inquiries', async (req, res) => {
  try {
    const { name, email, phone, companyName, website, subject, message } = req.body;
    if (!name || !email || !subject || !message) {
      return res.status(400).json({ error: 'Name, email, subject, and message are required' });
    }
    const inquiry = await ContactInquiry.create({ name, email, phone, companyName, website, subject, message });
    res.status(201).json({ success: true, inquiry });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to submit inquiry' });
  }
});

// GET /api/search - Search APPROVED properties only
router.get('/search', async (req, res) => {
  try {
    const { q = '', listingIntent, developmentType, minArea, maxArea, ratio, city, pincode, zoningClassification, minFrontage, maxFrontage, maxOwnerShare, bedrooms, possessionStatus, minBudget, maxBudget } = req.query;
    const escapeRegex = (value = '') => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const locationFields = ['city', 'locality', 'societyName', 'projectName', 'address', 'landmark', 'pincode'];
    const ignoredLocationWords = new Set([
      'india', 'telangana', 'andhra', 'pradesh', 'karnataka', 'tamil', 'nadu',
      'maharashtra', 'west', 'bengal', 'gujarat', 'rajasthan',
      'kerala', 'uttar', 'punjab', 'near', 'road', 'street', 'new'
    ]);
    const queryText = String(q || '').trim();
    const regex = new RegExp(escapeRegex(queryText), 'i');

    const match = { status: 'approved' };  // Only show approved properties
    match.$and = [
      ...(match.$and || []),
      notExpiredCondition()
    ];
    if (listingIntent && listingIntent !== 'All') {
      match.listingIntent = new RegExp(`^${escapeRegex(String(listingIntent))}$`, 'i');
    }
    
    if (queryText) {
      const locationTokens = queryText
        .split(/[\s,|/-]+/)
        .map((token) => token.trim().toLowerCase())
        .filter((token) => token.length > 1 && !ignoredLocationWords.has(token));

      if (locationTokens.length > 1) {
        match.$and = locationTokens.map((token) => ({
          $or: locationFields.map((field) => ({ [field]: new RegExp(escapeRegex(token), 'i') }))
        }));
      } else if (locationTokens.length === 1) {
        const tokenRegex = new RegExp(escapeRegex(locationTokens[0]), 'i');
        match.$or = locationFields.map((field) => ({ [field]: tokenRegex }));
      } else {
        match.$or = locationFields.map((field) => ({ [field]: regex }));
      }
    }

    if (developmentType && developmentType !== 'All') {
      const typeValue = String(developmentType).toLowerCase();
      const developmentTypeAliases = {
        plotted: ['plotted', 'plot', 'development-plot', 'open-plot'],
        'open-plot': ['open-plot', 'plot', 'development-plot', 'plotted'],
        'hmda-layout': ['hmda-layout', 'hmda'],
        'gp-layout': ['gp-layout', 'gp'],
        'dtcp-layout': ['dtcp-layout', 'dtcp'],
        'commercial-plot': ['commercial-plot', 'commercial plot', 'office-space', 'retail', 'hospitality', 'industrial']
      };
      const aliases = developmentTypeAliases[typeValue] || [String(developmentType)];
      match.developmentType = {
        $in: aliases.map((value) => new RegExp(`^${escapeRegex(String(value))}$`, 'i'))
      };
    }
    if (ratio && ratio !== 'All') {
      match.developerRatio = new RegExp(`^${ratio}$`, 'i');
    }
    if (city && city !== 'All') {
      const cityValue = String(city).toLowerCase();
      const cityAliases = {
        hyderabad: [
          'hyderabad',
          'telangana',
          'secunderabad',
          'injapur',
          'miyapur',
          'nadergul',
          'nadargul',
          'maheshwaram',
          'tukkuguda',
          'turkayamjal',
          'bongulur',
          'isnapur',
          'tatti annaram',
          'lb nagar',
          'bowrampet',
          'kandlakoya',
          'mancherial',
          'agriculture colony',
          'avn colony'
        ]
      };
      const aliases = cityAliases[cityValue] || [String(city)];
      const cityRegexes = aliases.map((value) => new RegExp(escapeRegex(String(value)), 'i'));
      match.$and = [
        ...(match.$and || []),
        {
          $or: [
            { city: { $in: cityRegexes } },
            { state: { $in: cityRegexes } },
            { locality: { $in: cityRegexes } },
            { societyName: { $in: cityRegexes } },
            { projectName: { $in: cityRegexes } },
            { address: { $in: cityRegexes } },
            { landmark: { $in: cityRegexes } },
            { pincode: { $in: cityRegexes } }
          ]
        }
      ];
    }
    if (pincode) match.pincode = new RegExp(pincode, 'i');
    if (zoningClassification && zoningClassification !== 'All') {
      match.zoningClassification = new RegExp(`^${zoningClassification}$`, 'i');
    }
    if (bedrooms && bedrooms !== 'All') {
      match.bedrooms = new RegExp(`^${escapeRegex(String(bedrooms))}$`, 'i');
    }
    if (possessionStatus && possessionStatus !== 'All') {
      match.possessionStatus = new RegExp(`^${escapeRegex(String(possessionStatus))}$`, 'i');
    }

    const pipeline = [
      { $match: match },
      {
        $addFields: {
          totalAreaNum: {
            $convert: { input: '$totalArea', to: 'double', onError: null, onNull: null }
          },
          frontageNum: { $convert: { input: '$frontageWidth', to: 'double', onError: null, onNull: null } },
          ownerShareNum: {
            $convert: {
              input: { $arrayElemAt: [{ $split: ['$developerRatio', ':'] }, 1] },
              to: 'double',
              onError: null,
              onNull: null
            }
          },
          totalBudgetNum: {
            $let: {
              vars: {
                budget: { $convert: { input: '$totalBudget', to: 'double', onError: null, onNull: null } },
                sqftPrice: { $convert: { input: '$squareFeetPrice', to: 'double', onError: null, onNull: null } },
                flatSizeNum: { $convert: { input: '$flatSize', to: 'double', onError: null, onNull: null } }
              },
              in: {
                $cond: [
                  { $ne: ['$$budget', null] },
                  '$$budget',
                  {
                    $cond: [
                      { $and: [{ $ne: ['$$sqftPrice', null] }, { $ne: ['$$flatSizeNum', null] }] },
                      { $multiply: ['$$sqftPrice', '$$flatSizeNum'] },
                      null
                    ]
                  }
                ]
              }
            }
          }
        }
      }
    ];

    const and = [];
    if (minArea) and.push({ $gte: ['$totalAreaNum', Number(minArea)] });
    if (maxArea) and.push({ $lte: ['$totalAreaNum', Number(maxArea)] });
    if (minFrontage) and.push({ $gte: ['$frontageNum', Number(minFrontage)] });
    if (maxFrontage) and.push({ $lte: ['$frontageNum', Number(maxFrontage)] });
    if (maxOwnerShare) and.push({ $lte: ['$ownerShareNum', Number(maxOwnerShare)] });
    if (minBudget) and.push({ $gte: ['$totalBudgetNum', Number(minBudget)] });
    if (maxBudget) and.push({ $lte: ['$totalBudgetNum', Number(maxBudget)] });
    if (and.length) pipeline.push({ $match: { $expr: { $and: and } } });

    const results = await Property.aggregate(pipeline);
    res.json(results.map(stripOwnerContact));
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: 'Failed to search properties' });
  }
});

// PATCH /api/properties/:id/close - Close deal
router.patch('/properties/:id/close', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const updated = await Property.findOneAndUpdate(
      { 
        _id: req.params.id, 
        phone: user.phone
      },
      { dealStatus: 'closed' },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ 
        error: 'Property not found or you do not have permission to close this deal' 
      });
    }
    
    console.log(`Deal closed successfully by user: ${user.phone}`);
    
    res.json({ success: true, updated });
  } catch (err) {
    console.error('Close deal error:', err);
    res.status(500).json({ error: 'Failed to close deal' });
  }
});

// used by lib/adProjectMedia (AD Video Maker: pictures saved from other websites)
router.fetchExternalUrlSafely = fetchExternalUrlSafely;
module.exports = router;
