// Site Visits list for the admin: each visit's IP address, its city / region /
// country, the page, where the visitor came from and their device.
// The place is looked up from the IP (ipapi.co, then ipwho.is as a fallback),
// once per IP, in the background so the visitor is never kept waiting.
const axios = require('axios');
const jwt = require('jsonwebtoken');
const SiteVisit = require('../models/SiteVisit');
const IpLocation = require('../models/IpLocation');

const clientIp = (req) => {
  const raw = String(req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || req.ip || req.socket?.remoteAddress || '').trim();
  return raw.replace(/^::ffff:/, '').slice(0, 64);
};

const isPrivateIp = (ip) => !ip || ip === '::1' || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(ip) || /^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip);

const deviceOf = (ua = '') => {
  const os = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /Windows/.test(ua) ? 'Windows' : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /FBAN|FBAV|FB_IAB/.test(ua) ? 'Facebook app' : /Instagram/.test(ua) ? 'Instagram app' : /WhatsApp/.test(ua) ? 'WhatsApp'
    : /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
      : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [os, browser].filter(Boolean).join(' · ') || 'Unknown';
};

const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|monitor|preview|curl|wget|python|axios|node-fetch/i;

const clean = (v, max) => String(v || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

// Only the address part of a referrer, never its ?query (it can carry ids).
const cleanUrl = (v) => {
  try { const u = new URL(String(v || '')); return /^https?:$/.test(u.protocol) ? `${u.host}${u.pathname}`.slice(0, 200) : ''; } catch { return ''; }
};

const userIdFrom = (req) => {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  try { const p = jwt.verify(token, process.env.JWT_SECRET || 'secret'); return p?.id || p?.userId || null; } catch { return null; }
};

const fetchPlace = async (ip) => {
  try {
    const { data } = await axios.get(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, { timeout: 5000, headers: { 'User-Agent': 'homefeet-site-visits' } });
    if (data && !data.error && (data.city || data.country_name)) return { city: data.city || '', region: data.region || '', country: data.country_name || '' };
  } catch { /* try the next one */ }
  try {
    const { data } = await axios.get(`https://ipwho.is/${encodeURIComponent(ip)}`, { timeout: 5000 });
    if (data && data.success !== false && (data.city || data.country)) return { city: data.city || '', region: data.region || '', country: data.country || '' };
  } catch { /* not found */ }
  return null;
};

const pending = new Map(); // IP -> lookup in progress, so two quick visits share one lookup
const placeOf = async (ip) => {
  if (isPrivateIp(ip)) return { city: '', region: '', country: '', found: false, skip: true };
  if (pending.has(ip)) return pending.get(ip);
  const job = (async () => {
    const known = await IpLocation.findOne({ ip }).lean();
    if (known) return known;
    const place = await fetchPlace(ip);
    const row = { ip, ...(place || { city: '', region: '', country: '' }), found: Boolean(place), lookedUpAt: new Date() };
    await IpLocation.updateOne({ ip }, { $set: row }, { upsert: true }).catch(() => {});
    return row;
  })().finally(() => pending.delete(ip));
  pending.set(ip, job);
  return job;
};

const locateVisit = async (visit) => {
  const place = await placeOf(visit.ip);
  await SiteVisit.updateOne({ _id: visit._id }, { $set: { city: place.city || '', region: place.region || '', country: place.country || '', located: true } });
  return place;
};

// Called from POST /api/visitors/track. Never throws.
const recordSiteVisit = async (req) => {
  try {
    const userAgent = clean(req.headers['user-agent'], 400);
    if (BOT_UA.test(userAgent)) return null;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const path = clean(body.path, 200).split('?')[0] || '/';
    const visit = await SiteVisit.create({
      ip: clientIp(req),
      path: path.startsWith('/') ? path : `/${path}`,
      source: clean(body.source, 60),
      referrer: cleanUrl(body.referrer),
      device: deviceOf(userAgent),
      userAgent,
      userId: userIdFrom(req)
    });
    locateVisit(visit).catch((err) => console.error('Site visit location error:', err.message));
    return visit;
  } catch (err) {
    console.error('Site visit record error:', err.message);
    return null;
  }
};

const indiaDayStart = (dateKey) => new Date(`${dateKey}T00:00:00+05:30`);

// Admin list. range: today | 7 | 30 | 90 | all, or date=YYYY-MM-DD.
const listSiteVisits = async ({ range = '7', date = '', q = '', limit = 500 } = {}) => {
  const filter = {};
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const start = indiaDayStart(date);
    filter.visitedAt = { $gte: start, $lt: new Date(start.getTime() + 24 * 3600 * 1000) };
  } else if (range === 'today') {
    filter.visitedAt = { $gte: indiaDayStart(new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)) };
  } else if (range !== 'all') {
    const days = [7, 30, 90].includes(Number(range)) ? Number(range) : 7;
    filter.visitedAt = { $gte: new Date(Date.now() - days * 24 * 3600 * 1000) };
  }
  const text = clean(q, 60);
  if (text) {
    const rx = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ ip: rx }, { city: rx }, { region: rx }, { country: rx }, { path: rx }, { source: rx }, { referrer: rx }, { device: rx }];
  }

  // Fill places that were missed (lookup failed or server restarted mid-way).
  const missing = await SiteVisit.find({ ...filter, located: false }).sort({ visitedAt: -1 }).limit(15);
  await Promise.all(missing.map((v) => locateVisit(v).catch(() => null)));

  const max = Math.min(Math.max(Number(limit) || 500, 1), 1000);
  const [visits, total, uniqueIps, cities] = await Promise.all([
    SiteVisit.find(filter).sort({ visitedAt: -1 }).limit(max).populate('userId', 'firstName lastName phone accountType builderCompanyName').lean(),
    SiteVisit.countDocuments(filter),
    SiteVisit.distinct('ip', filter),
    SiteVisit.aggregate([
      { $match: filter },
      { $group: { _id: { city: '$city', region: '$region', country: '$country' }, visits: { $sum: 1 }, ips: { $addToSet: '$ip' } } },
      { $project: { _id: 0, city: '$_id.city', region: '$_id.region', country: '$_id.country', visits: 1, visitors: { $size: '$ips' } } },
      { $sort: { visits: -1 } },
      { $limit: 50 }
    ])
  ]);
  return {
    total,
    uniqueVisitors: uniqueIps.length,
    cities,
    visits: visits.map((v) => ({
      id: String(v._id), ip: v.ip, city: v.city, region: v.region, country: v.country, located: v.located,
      path: v.path, source: v.source, referrer: v.referrer, device: v.device, userAgent: v.userAgent, visitedAt: v.visitedAt,
      user: v.userId ? { name: [v.userId.firstName, v.userId.lastName].filter(Boolean).join(' '), phone: v.userId.phone || '', accountType: v.userId.accountType || '', company: v.userId.builderCompanyName || '' } : null
    }))
  };
};

module.exports = { recordSiteVisit, listSiteVisits, clientIp, deviceOf, isPrivateIp, cleanUrl, placeOf };
