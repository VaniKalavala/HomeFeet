// Request hardening shared by all routes.
//
// - stripOperators: removes MongoDB operator keys ("$ne", "$gt", ...) and
//   dotted keys from request bodies, so a value like {"$ne": "x"} can never
//   reach a database query as an operator.
// - rateLimit: small in-memory limiter (one server instance on Render).
// - securityHeaders: the usual browser protections for API responses.
// - allowedOrigin: which websites may call the API from a browser.

const clean = (value, depth = 0) => {
  if (depth > 20 || value === null || typeof value !== 'object') return value;
  if (Buffer.isBuffer(value)) return value;
  if (Array.isArray(value)) return value.map((v) => clean(v, depth + 1));
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.')) delete value[key];
    else value[key] = clean(value[key], depth + 1);
  }
  return value;
};

const stripOperators = (req, _res, next) => {
  if (req.body && typeof req.body === 'object') clean(req.body);
  next();
};

// key(req) -> string; at most `max` hits per windowMs, then 429.
const buckets = new Map();
const rateLimit = ({ name, windowMs, max, key = (req) => req.ip, message = 'Too many attempts. Please wait a few minutes and try again.' }) => (req, res, next) => {
  const k = `${name}:${key(req) || 'none'}`;
  const now = Date.now();
  let b = buckets.get(k);
  if (!b || b.reset <= now) { b = { count: 0, reset: now + windowMs }; buckets.set(k, b); }
  b.count += 1;
  if (b.count > max) {
    res.set('Retry-After', String(Math.ceil((b.reset - now) / 1000)));
    return res.status(429).json({ error: message, message });
  }
  next();
};
// Forget expired counters now and then.
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);
}, 10 * 60 * 1000).unref();

const securityHeaders = (_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Resource-Policy': 'cross-origin'
  });
  next();
};

// Browsers may call the API only from HomeFeet's own sites (plus local dev,
// Vercel previews and CORS_ORIGINS). Server-to-server calls (webhooks, cron)
// send no Origin and are not affected.
const allowedOrigin = (origin) => {
  if (!origin) return true;
  const extra = String(process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (extra.includes(origin)) return true;
  try {
    const { hostname, protocol } = new URL(origin);
    if (['homefeet.in', 'www.homefeet.in', 'homefeet.onrender.com'].includes(hostname)) return protocol === 'https:';
    if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
    if (/^homefeet[a-z0-9-]*\.vercel\.app$/.test(hostname)) return protocol === 'https:';
  } catch { /* bad origin */ }
  return false;
};

// Phone (10 digits) / email from a request body, for per-account limits.
const bodyKey = (field) => (req) => String(req.body?.[field] ?? '').trim().toLowerCase().slice(0, 100);

module.exports = { stripOperators, rateLimit, securityHeaders, allowedOrigin, bodyKey };
