// server.js
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const cors = require('cors');
const app = express();
const authRoutes = require('./routes/auth');
const propertyRoutes = require('./routes/property');
const adminRoutes = require('./routes/admin');
const whatsappRoutes = require('./routes/whatsapp');
const builderLogoRoutes = require('./routes/builderLogos');
const analyzeFloorPlanRoute = require('./routes/analyzeFloorPlan');
const Property = require('./models/Property');
const VisitorStats = require('./models/VisitorStats');
const Testimonial = require('./models/Testimonial');

require('./db');
require('./models/Interest');
require('./models/OTP'); // Add OTP model
require('./models/Message');
require('./models/ContactInquiry');
require('./models/MembershipPayment');
require('./models/VisitorStats');
require('./models/WhatsAppIntake');
require('./models/BuilderDigestLog');
require('./models/Testimonial');

const { stripOperators, securityHeaders, allowedOrigin, rateLimit, bodyKey } = require('./lib/security');
app.disable('x-powered-by');
// Query strings are parsed as plain strings (no nested objects), so they
// cannot carry database operators.
app.set('query parser', 'simple');
app.use(securityHeaders);
app.use(cors({ origin: (origin, cb) => cb(null, allowedOrigin(origin)) }));
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});
// rawBody: kept so webhooks can check Meta's signature.
app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(stripOperators);
app.set('trust proxy', true);

// Limits on login, sign-up and paid/AI endpoints. Per account (phone/email)
// and per visitor IP (Render's Cloudflare sets cf-connecting-ip).
const ipKey = (req) => String(req.headers['cf-connecting-ip'] || req.ip || '');
const MIN = 60 * 1000;
const limits = [
  ['/api/send-otp', [{ name: 'otp-phone', windowMs: 15 * MIN, max: 3, key: bodyKey('phone'), message: 'Too many OTP requests for this number. Please wait 15 minutes.' }, { name: 'otp-ip', windowMs: 15 * MIN, max: 10, key: ipKey }]],
  ['/api/verify-otp', [{ name: 'verify-phone', windowMs: 15 * MIN, max: 8, key: bodyKey('phone') }, { name: 'verify-ip', windowMs: 15 * MIN, max: 30, key: ipKey }]],
  ['/api/profile/phone/send-otp', [{ name: 'addphone-otp', windowMs: 15 * MIN, max: 3, key: bodyKey('phone'), message: 'Too many OTP requests for this number. Please wait 15 minutes.' }, { name: 'addphone-ip', windowMs: 15 * MIN, max: 10, key: ipKey }]],
  ['/api/profile/phone/verify', [{ name: 'addphone-verify', windowMs: 15 * MIN, max: 8, key: bodyKey('phone') }, { name: 'addphone-verify-ip', windowMs: 15 * MIN, max: 30, key: ipKey }]],
  ['/api/complete-signup', [{ name: 'signup-ip', windowMs: 15 * MIN, max: 10, key: ipKey }]],
  ['/api/login-email', [{ name: 'login-email', windowMs: 15 * MIN, max: 8, key: bodyKey('email') }, { name: 'login-ip', windowMs: 15 * MIN, max: 30, key: ipKey }]],
  ['/api/register-email', [{ name: 'register-ip', windowMs: 60 * MIN, max: 10, key: ipKey }]],
  ['/api/forgot-password', [{ name: 'forgot-email', windowMs: 60 * MIN, max: 3, key: bodyKey('email') }, { name: 'forgot-ip', windowMs: 60 * MIN, max: 10, key: ipKey }]],
  ['/api/reset-password', [{ name: 'reset-ip', windowMs: 15 * MIN, max: 10, key: ipKey }]],
  ['/api/analyze-floor-plan', [{ name: 'floorplan-ip', windowMs: 60 * MIN, max: 30, key: ipKey }]],
  ['/api/speech', [{ name: 'speech-ip', windowMs: 60 * MIN, max: 60, key: ipKey }]],
  ['/api/contact-inquiries', [{ name: 'contact-ip', windowMs: 60 * MIN, max: 10, key: ipKey }]],
  ['/api/fetch-property-url', [{ name: 'fetchurl-ip', windowMs: 60 * MIN, max: 60, key: ipKey }]],
  ['/api/fetch-property-image', [{ name: 'fetchimg-ip', windowMs: 60 * MIN, max: 120, key: ipKey }]]
];
for (const [route, rules] of limits) {
  for (const rule of rules) app.post(route, rateLimit(rule));
}
app.use('/uploads', express.static('uploads', {
  setHeaders: (res, filePath) => {
    // Old local uploads: anything that is not an image/PDF/video downloads.
    if (!/\.(jpe?g|png|gif|webp|avif|bmp|pdf|mp4|mov|webm)$/i.test(filePath)) {
      res.set('Content-Type', 'application/octet-stream');
      res.set('Content-Disposition', 'attachment');
    }
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  }
}));
app.use('/api/admin', adminRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/ads', require('./routes/ads'));
app.use('/api/builder-logos', builderLogoRoutes);

// Apply routes
app.use('/api', authRoutes);
app.use('/api', require('./routes/team'));
app.use('/api', require('./routes/aiCalls'));
app.use('/api', require('./routes/leadBuyers'));
app.use('/api', require('./routes/billing'));
app.use('/api', propertyRoutes);
app.use('/api', analyzeFloorPlanRoute);

const getIndiaDateKey = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());

  const value = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${value('year')}-${value('month')}-${value('day')}`;
};

const VisitorIp = require('./models/VisitorIp');
// All-time unique visitors. The first time, fill it from the daily lists we already keep.
let visitorIpsFilled = null;
const fillVisitorIps = (stats) => {
  if (!visitorIpsFilled) {
    visitorIpsFilled = (async () => {
      if (!stats || await VisitorIp.estimatedDocumentCount() > 0) return;
      const hashes = [...new Set((stats.dailyCounts || []).flatMap((d) => d.uniqueIpHashes || []))];
      if (hashes.length) await VisitorIp.insertMany(hashes.map((hash) => ({ hash })), { ordered: false }).catch(() => {});
    })().catch((err) => { visitorIpsFilled = null; console.error('Visitor backfill error:', err.message); });
  }
  return visitorIpsFilled;
};

const getVisitorCounts = async (stats) => {
  const today = getIndiaDateKey();
  const todayStats = stats?.dailyCounts?.find((item) => item.date === today);
  const todayCount = todayStats?.count || 0;
  let uniqueTotalCount = 0;
  try {
    await fillVisitorIps(stats);
    uniqueTotalCount = await VisitorIp.estimatedDocumentCount();
  } catch { /* show 0 rather than fail */ }
  return {
    dailyCount: todayCount,
    uniqueDailyCount: todayStats?.uniqueIpHashes?.length || 0,
    uniqueTotalCount,
    totalCount: stats?.totalCount || 0,
    date: today
  };
};

const getClientIpHash = (req) => {
  const forwardedFor = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const rawIp = forwardedFor || req.ip || req.socket?.remoteAddress || 'unknown';
  return crypto
    .createHash('sha256')
    .update(`${rawIp}|${process.env.VISITOR_HASH_SALT || 'homefeet-visitor'}`)
    .digest('hex');
};

app.get('/api/visitors/stats', async (_req, res) => {
  try {
    const stats = await VisitorStats.findOne({ key: 'site' });
    res.json(await getVisitorCounts(stats));
  } catch (error) {
    console.error('Visitor stats error:', error);
    res.json(await getVisitorCounts(null));
  }
});

app.post('/api/visitors/track', async (req, res) => {
  try {
    const today = getIndiaDateKey();
    const ipHash = getClientIpHash(req);
    let updatedStats = await VisitorStats.findOne({ key: 'site' });

    if (!updatedStats) {
      updatedStats = new VisitorStats({
        key: 'site',
        totalCount: 0,
        dailyCounts: []
      });
    }

    updatedStats.totalCount = Number(updatedStats.totalCount || 0) + 1;

    let todayStats = updatedStats.dailyCounts.find((item) => item.date === today);
    if (!todayStats) {
      updatedStats.dailyCounts.push({ date: today, count: 0, uniqueIpHashes: [] });
      todayStats = updatedStats.dailyCounts[updatedStats.dailyCounts.length - 1];
    }

    todayStats.count = Number(todayStats.count || 0) + 1;
    todayStats.uniqueIpHashes = Array.isArray(todayStats.uniqueIpHashes) ? todayStats.uniqueIpHashes : [];
    if (!todayStats.uniqueIpHashes.includes(ipHash)) {
      todayStats.uniqueIpHashes.push(ipHash);
    }

    updatedStats = await updatedStats.save();
    await fillVisitorIps(updatedStats);
    await VisitorIp.updateOne({ hash: ipHash }, { $setOnInsert: { hash: ipHash, firstSeen: new Date() } }, { upsert: true }).catch(() => {});
    // Admin "Site Visits" list: IP, city and page of this visit.
    require('./lib/siteVisits').recordSiteVisit(req);

    res.json(await getVisitorCounts(updatedStats));
  } catch (error) {
    console.error('Visitor tracking error:', error);
    res.json(await getVisitorCounts(null));
  }
});

app.get('/api/testimonials', async (_req, res) => {
  try {
    const testimonials = await Testimonial
      .find({ status: 'approved' })
      .sort({ createdAt: -1 })
      .limit(60)
      .lean();
    res.json({ testimonials });
  } catch (error) {
    console.error('Testimonials fetch error:', error);
    res.status(500).json({ error: 'Unable to load testimonials' });
  }
});

app.post('/api/testimonials', async (req, res) => {
  try {
    const clean = (value = '') => String(value || '').trim();
    const name = clean(req.body.name);
    const role = clean(req.body.role) || 'Owner';
    const city = clean(req.body.city);
    const summary = clean(req.body.summary);
    const allowedRoles = ['Builder', 'Owner', 'Mediator', 'Buyer', 'Land Seeker', 'Other'];

    if (!name || !summary) {
      return res.status(400).json({ error: 'Name and testimonial summary are required' });
    }

    const testimonial = await Testimonial.create({
      name: name.slice(0, 80),
      role: allowedRoles.includes(role) ? role : 'Other',
      city: city.slice(0, 80),
      summary: summary.slice(0, 800),
      status: 'pending'
    });

    res.status(201).json({ testimonial });
  } catch (error) {
    console.error('Testimonials submit error:', error);
    res.status(500).json({ error: 'Unable to submit testimonial' });
  }
});

const escapeHtml = (value = '') =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const cleanType = (value = '') =>
  value ? value.replace(/-/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase()) : 'Property';

const formatMoney = (value = '') => {
  const num = Number(value || 0);
  if (!num) return 'Price on request';
  return `Rs. ${num.toLocaleString('en-IN')}`;
};

const absoluteUrl = (origin, path = '', fallbackOrigin = origin) => {
  if (!path) return `${fallbackOrigin}/HomeFeet_logo.png`;
  if (/^https?:\/\//i.test(path)) return path;
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
};

app.get('/share/property/:id', async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property || property.status !== 'approved') {
      return res.status(404).send('Property not found');
    }

    const apiOrigin = process.env.API_PUBLIC_ORIGIN || `${req.protocol}://${req.get('host')}`;
    const frontendOrigin = (process.env.FRONTEND_ORIGIN || 'https://www.homefeet.in').replace(/\/$/, '');
    const propertyUrl = `${frontendOrigin}/property/${property._id}`;
    // Uploaded photos: the small preview copy (WhatsApp drops large images).
    // Fall back across every image field so a share is never image-less.
    const unitImg = (property.floorPlanUnits || []).map((u) => u.imageUrl || (u.imageUrls || [])[0]).find(Boolean);
    const mainImage = property.imageUrl || (property.images || []).find(Boolean) || property.plotDiagramUrl || unitImg || property.floorPlanUrl || '';
    // Accept a file id whether the image is stored as a relative path (/api/files/<id>) or a full URL.
    const fileMatch = /\/api\/files\/([a-f0-9]{24})/i.exec(String(mainImage || ''));
    if (fileMatch) require('./lib/sharePreview').warmPreview(`/api/files/${fileMatch[1]}`); // ready before WhatsApp asks for it
    const imageUrl = fileMatch ? `${apiOrigin}/api/files/${fileMatch[1]}/preview` : absoluteUrl(apiOrigin, mainImage, frontendOrigin);
    const type = cleanType(property.developmentType);
    const location = require('./lib/placeName').placeName(property.locality, property.city, property.state);
    const plotSize = property.totalArea ? `${property.totalArea} ${property.areaUnit || ''}`.trim() : 'Plot size available';
    // Flats / villas: price from the unit types or the project budget; plots: per square yard.
    const { rupees } = require('./lib/projectShare');
    const unitPrices = (property.floorPlanUnits || []).map((u) => Number(String(u.price || '').replace(/,/g, ''))).filter((n) => n > 0).sort((a, b) => a - b);
    const bhks = [...new Set((property.floorPlanUnits || []).map((u) => String(u.bedrooms || '').trim()).filter(Boolean))];
    const price = unitPrices.length
      ? `${rupees(unitPrices[0])}${unitPrices.length > 1 && unitPrices[unitPrices.length - 1] !== unitPrices[0] ? ` – ${rupees(unitPrices[unitPrices.length - 1])}` : ''}`
      : Number(property.totalBudget) > 0 ? `${rupees(property.totalBudget)}${property.totalBudgetOnwards ? ' onwards' : ''}`
        : formatMoney(property.squareYardPrice || property.goodwill || property.advance);
    const title = property.projectName || `${type} Property in ${property.locality || property.city || 'India'}`;
    const description = bhks.length
      ? `${bhks.join(', ')} | ${price} | ${location || 'Location available'}`
      : `${price} | ${plotSize} | ${location || 'Location available'}`;
    const shareUrl = `${frontendOrigin}/share/property/${property._id}`;
    const landmark = property.landmark ? `Near ${property.landmark}` : '';
    const seo = await require('./lib/seoPages').shareExtras(property, { title, description, imageUrl, price }).catch(() => ({ head: '', body: '', seoTitle: title }));
    const intent = property.listingIntent === 'sell'
      ? 'Sell Plot'
      : property.listingIntent === 'buy'
        ? 'Buy Requirement'
        : 'For Developers';

    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(seo.seoTitle)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    ${seo.head}
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="HomeFeet" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:image" content="${escapeHtml(imageUrl)}" />
    <meta property="og:image:secure_url" content="${escapeHtml(imageUrl)}" />
    <meta property="og:image:type" content="image/jpeg" />
${fileMatch ? '    <meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="630" />\n' : ''}    <meta property="og:image:alt" content="${escapeHtml(title)}" />
    <meta property="og:url" content="${escapeHtml(shareUrl)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(title)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${escapeHtml(imageUrl)}" />
    <style>
      :root {
        color-scheme: light;
        --ink: #020617;
        --muted: #475569;
        --line: #dbe4ee;
        --brand: #0072ce;
        --teal: #0f8a83;
        --bg: #f4f8fb;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 28px;
        background: radial-gradient(circle at top, #ffffff 0, var(--bg) 52%, #eaf2f8 100%);
        color: var(--ink);
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .card {
        width: min(920px, 100%);
        overflow: hidden;
        border: 1px solid var(--line);
        border-radius: 18px;
        background: #ffffff;
        box-shadow: 0 24px 70px rgba(15, 23, 42, 0.14);
      }
      .media {
        position: relative;
        min-height: 290px;
        background: #dbe4ee;
      }
      .media img {
        width: 100%;
        height: 360px;
        display: block;
        object-fit: cover;
      }
      .badge-row {
        position: absolute;
        left: 18px;
        top: 18px;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .badge {
        border-radius: 999px;
        background: rgba(255,255,255,.94);
        padding: 7px 11px;
        color: var(--teal);
        font-size: 12px;
        font-weight: 800;
        letter-spacing: .02em;
      }
      .body { padding: 26px; }
      .eyebrow {
        margin: 0 0 8px;
        color: var(--brand);
        font-size: 13px;
        font-weight: 900;
        letter-spacing: .06em;
        text-transform: uppercase;
      }
      h1 {
        margin: 0;
        font-size: clamp(30px, 5vw, 52px);
        line-height: .98;
        letter-spacing: 0;
      }
      .location {
        margin: 14px 0 0;
        color: var(--muted);
        font-size: 16px;
        line-height: 1.6;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 12px;
        margin-top: 22px;
      }
      .fact {
        min-height: 86px;
        border-radius: 12px;
        background: #f8fafc;
        border: 1px solid #edf2f7;
        padding: 14px;
      }
      .fact span {
        display: block;
        color: #64748b;
        font-size: 12px;
        font-weight: 700;
        text-transform: uppercase;
      }
      .fact strong {
        display: block;
        margin-top: 7px;
        color: var(--ink);
        font-size: 16px;
      }
      .summary {
        margin-top: 20px;
        color: var(--muted);
        line-height: 1.7;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        margin-top: 24px;
        border-top: 1px solid var(--line);
        padding-top: 20px;
      }
      .brand {
        color: var(--brand);
        font-weight: 900;
      }
      .button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 46px;
        border-radius: 10px;
        background: var(--teal);
        padding: 0 22px;
        color: #ffffff;
        font-weight: 900;
        text-decoration: none;
      }
      @media (max-width: 720px) {
        body { padding: 14px; align-items: start; }
        .media img { height: 260px; }
        .body { padding: 20px; }
        .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .actions { align-items: stretch; }
        .button { width: 100%; }
      }
    </style>
  </head>
  <body>
    <main class="card">
      <section class="media">
        <img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(title)}" />
        <div class="badge-row">
          <span class="badge">Verified Listing</span>
          <span class="badge">${escapeHtml(intent)}</span>
        </div>
      </section>
      <section class="body">
        <p class="eyebrow">HomeFeet Listing</p>
        <h1>${escapeHtml(title)}</h1>
        <p class="location">${escapeHtml(location || 'Location available')}${landmark ? ` · ${escapeHtml(landmark)}` : ''}</p>
        <div class="grid">
          <div class="fact"><span>Property Type</span><strong>${escapeHtml(type)}</strong></div>
          <div class="fact"><span>Area</span><strong>${escapeHtml(plotSize)}</strong></div>
          <div class="fact"><span>Facing</span><strong>${escapeHtml(property.facing || 'Available')}</strong></div>
          <div class="fact"><span>Price</span><strong>${escapeHtml(price)}</strong></div>
        </div>
        ${property.description ? `<p class="summary">${escapeHtml(property.description).slice(0, 260)}${property.description.length > 260 ? '...' : ''}</p>` : ''}
        <div class="actions">
          <span>Shared from <span class="brand">HomeFeet</span></span>
          <a class="button" href="${escapeHtml(propertyUrl)}">View full listing</a>
        </div>
      </section>
    </main>
    ${seo.body}
  </body>
</html>`);
  } catch (err) {
    console.error('Share preview error:', err);
    res.status(500).send('Unable to create property preview');
  }
});

// Search-engine pages (www.homefeet.in forwards /homes and /sitemap.xml here).
const seoSend = (res, html, status = 200) => {
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=300, s-maxage=600');
  res.status(status).send(html);
};
app.get('/homes', async (_req, res) => {
  try { seoSend(res, await require('./lib/seoPages').renderHomesIndex()); }
  catch (err) { console.error('SEO homes error:', err); res.status(500).send('Please try again shortly'); }
});
app.get('/homes/:slug', async (req, res) => {
  try {
    const seo = require('./lib/seoPages');
    const html = await seo.renderLanding(req.params.slug);
    if (html) seoSend(res, html); else seoSend(res, seo.notFoundPage(), 404);
  } catch (err) { console.error('SEO landing error:', err); res.status(500).send('Please try again shortly'); }
});
app.get('/sitemap.xml', async (_req, res) => {
  try {
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=1800, s-maxage=3600');
    res.send(await require('./lib/seoPages').renderSitemap());
  } catch (err) { console.error('Sitemap error:', err); res.status(500).send('Sitemap unavailable'); }
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

const PORT = process.env.PORT || 5174;
// Every 30 min: re-import leads sheets and WhatsApp new leads (projects that opted in).
require('./lib/marketingLeadWhatsApp').startAutoWhatsAppScheduler();
require('./lib/aiCalls').startAiCallScheduler();
// Every hour: buyer accounts for people who enquired through marketing leads.
require('./lib/leadBuyers').startLeadBuyerSync();
// Free trial is now 30 days (was 15): extend running trials once.
require('./lib/campaignPlans').extendTrialsTo30Once().catch((err) => console.error('[campaign plans] trial extension:', err.message));

app.listen(PORT, '0.0.0.0', () => {
  console.log('🚀 Server running on http://localhost:5174');
  console.log('📱 Phone OTP authentication enabled');
});

module.exports = app;
