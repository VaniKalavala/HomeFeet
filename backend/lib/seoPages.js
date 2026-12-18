// Search-engine pages, built on the server so Google can read them without
// running the app:
//   /homes                     - browse homes for sale by city, area and type
//   /homes/<slug>              - e.g. /homes/3-bhk-flats-for-sale-in-kokapet-hyderabad
//   /sitemap.xml               - every page above + every approved listing's public page
// (www.homefeet.in forwards these paths here - see Frontend/vercel.json.)
const Property = require('../models/Property');
const { rupees } = require('./projectShare');
const { looksJunk } = require('./listingChecks');

const SITE = () => (process.env.FRONTEND_ORIGIN || 'https://www.homefeet.in').replace(/\/$/, '');
const CACHE_MS = 10 * 60 * 1000;

const KINDS = {
  flats: { label: 'Flats', one: 'Flat', types: ['apartment', 'standalone', 'high-rise', 'gated-community', 'newly-launched'], bhk: true },
  villas: { label: 'Villas', one: 'Villa', types: ['villa', 'farm-house'], bhk: true },
  houses: { label: 'Independent Houses', one: 'Independent House', types: ['residential-house', 'group-house', 'independent-house'], bhk: true },
  plots: { label: 'Plots', one: 'Plot', types: ['plotted', 'open-plot', 'plot', 'hmda-layout', 'gp-layout', 'dtcp-layout', 'development-plot'] },
  'commercial-space': { label: 'Commercial Space', one: 'Commercial Space', types: ['office-space', 'retail', 'hospitality', 'industrial', 'commercial-plot', 'mixed'] },
  properties: { label: 'Properties', one: 'Property', types: null }
};
const KIND_ORDER = ['flats', 'villas', 'houses', 'plots', 'commercial-space', 'properties'];

const esc = (v = '') => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const slugify = (v = '') => String(v).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const titleCase = (v = '') => String(v).trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

const kindOf = (developmentType = '') => {
  const t = String(developmentType).trim().toLowerCase();
  return KIND_ORDER.find((k) => KINDS[k].types && KINDS[k].types.includes(t)) || '';
};

// "3 BHK", "3BHK", "3" -> "3"; 5 and above -> "5"
const bhkOf = (v) => {
  const m = String(v || '').match(/(\d+(?:\.\d)?)/);
  if (!m) return '';
  const n = Math.floor(Number(m[1]));
  return n >= 1 && n <= 9 ? String(Math.min(n, 5)) : '';
};

const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) && n > 0 ? n : 0; };

// Lowest and highest total price of a listing in rupees (unit types, else project budget).
const pricesOf = (p) => {
  const units = (p.floorPlanUnits || []).map((u) => num(u.price)).filter(Boolean);
  if (units.length) return [Math.min(...units), Math.max(...units)];
  const budget = num(p.totalBudget);
  return budget ? [budget, budget] : [];
};

const priceText = (p) => {
  const [lo, hi] = pricesOf(p);
  if (lo) return `${rupees(lo)}${hi && rupees(hi) !== rupees(lo) ? ` – ${rupees(hi)}` : p.totalBudgetOnwards ? ' onwards' : ''}`;
  if (num(p.squareYardPrice)) return `${rupees(p.squareYardPrice)} / sq yd`;
  if (num(p.squareFeetPrice)) return `${rupees(p.squareFeetPrice)} / sq ft`;
  return 'Price on request';
};

const sizeText = (p) => {
  const units = (p.floorPlanUnits || []).map((u) => num(u.size || u.sqft || u.area)).filter(Boolean);
  if (units.length) { const lo = Math.min(...units), hi = Math.max(...units); return `${lo.toLocaleString('en-IN')}${hi !== lo ? `–${hi.toLocaleString('en-IN')}` : ''} sq ft`; }
  if (num(p.flatSizeMin) && num(p.flatSizeMax)) return `${num(p.flatSizeMin).toLocaleString('en-IN')}–${num(p.flatSizeMax).toLocaleString('en-IN')} sq ft`;
  if (num(p.flatSize)) return `${num(p.flatSize).toLocaleString('en-IN')} sq ft`;
  if (num(p.totalArea)) return `${num(p.totalArea).toLocaleString('en-IN')} ${p.areaUnit || 'Sq Yards'}`;
  return '';
};

const bhksOf = (p) => {
  const list = (p.floorPlanUnits || []).map((u) => bhkOf(u.bedrooms)).filter(Boolean);
  if (!list.length && bhkOf(p.bedrooms)) list.push(bhkOf(p.bedrooms));
  return [...new Set(list)].sort();
};

const imageOf = (p) => {
  const src = p.imageUrl || (p.images || [])[0] || p.plotDiagramUrl || '';
  const m = /^\/api\/files\/([a-f0-9]{24})$/i.exec(String(src));
  if (m) return `${SITE()}/api/files/${m[1]}/preview`;
  return /^https?:\/\//i.test(src) ? src : '';
};

const placeOf = (p) => {
  const city = titleCase(String(p.city || '').split(',')[0]);
  let locality = titleCase(String(p.locality || '').split(',')[0]);
  if (!city || looksJunk(city)) return null;
  if (!locality || looksJunk(locality) || slugify(locality) === slugify(city)) locality = '';
  return { city, locality };
};

const listingTitle = (p, kind) => {
  const bhks = bhksOf(p);
  const what = `${bhks.length ? `${bhks.join(', ')} BHK ` : ''}${KINDS[kind || 'properties'].one}`;
  const name = String(p.projectName || '').trim();
  return name && !looksJunk(name) ? `${name} – ${what}` : `${what} for Sale`;
};

// ---- index of approved sale listings, rebuilt every 10 minutes ----
let cache = { at: 0, data: null, building: null };

const buildIndex = async () => {
  const now = new Date();
  const listings = await Property.find({
    status: 'approved',
    listingIntent: 'sell',
    $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }]
  }).select('projectName companyName developmentType city state locality bedrooms floorPlanUnits totalBudget totalBudgetOnwards squareYardPrice squareFeetPrice totalArea areaUnit flatSize flatSizeMin flatSizeMax possessionStatus possessionDate reraId imageUrl images plotDiagramUrl updatedAt createdAt').sort({ updatedAt: -1 }).limit(5000).lean();

  const pages = new Map(); // slug -> { slug, kind, bhk, city, locality, items: [] }
  const add = (slug, def, item) => {
    if (!pages.has(slug)) pages.set(slug, { slug, ...def, items: [] });
    pages.get(slug).items.push(item);
  };
  const items = [];
  for (const p of listings) {
    const place = placeOf(p);
    if (!place) continue;
    const kind = kindOf(p.developmentType);
    const item = {
      id: String(p._id), kind, bhks: bhksOf(p), prices: pricesOf(p), place,
      title: listingTitle(p, kind), price: priceText(p), size: sizeText(p), image: imageOf(p),
      builder: looksJunk(p.companyName) ? '' : String(p.companyName || '').trim(),
      possession: String(p.possessionStatus || '').replace(/-/g, ' '), rera: String(p.reraId || '').trim(),
      updatedAt: p.updatedAt || p.createdAt
    };
    items.push(item);
    const citySlug = slugify(place.city);
    const locSlug = place.locality ? `${slugify(place.locality)}-${citySlug}` : '';
    for (const k of kind ? [kind, 'properties'] : ['properties']) {
      add(`${k}-for-sale-in-${citySlug}`, { kind: k, bhk: '', city: place.city, locality: '' }, item);
      if (locSlug) add(`${k}-for-sale-in-${locSlug}`, { kind: k, bhk: '', city: place.city, locality: place.locality }, item);
      if (KINDS[k].bhk) {
        for (const b of item.bhks) {
          add(`${b}-bhk-${k}-for-sale-in-${citySlug}`, { kind: k, bhk: b, city: place.city, locality: '' }, item);
          if (locSlug) add(`${b}-bhk-${k}-for-sale-in-${locSlug}`, { kind: k, bhk: b, city: place.city, locality: place.locality }, item);
        }
      }
    }
  }
  return { items, pages, builtAt: new Date() };
};

const getIndex = async () => {
  if (cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  if (!cache.building) {
    cache.building = buildIndex().then((data) => { cache = { at: Date.now(), data, building: null }; return data; })
      .catch((err) => { cache.building = null; throw err; });
  }
  return cache.data || cache.building;
};

// ---- page text ----
const placeText = (pg) => (pg.locality ? `${pg.locality}, ${pg.city}` : pg.city);
const headingOf = (pg) => `${pg.bhk ? `${pg.bhk}${pg.bhk === '5' ? '+' : ''} BHK ` : ''}${KINDS[pg.kind].label} for Sale in ${placeText(pg)}`;

const rangeOf = (items) => {
  const all = items.flatMap((i) => i.prices).filter(Boolean);
  return all.length ? [Math.min(...all), Math.max(...all)] : [];
};

const countBy = (items, fn) => {
  const m = new Map();
  for (const i of items) for (const key of [].concat(fn(i)).filter(Boolean)) m.set(key, (m.get(key) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

const faqsOf = (pg, h1) => {
  const label = KINDS[pg.kind].label.toLowerCase();
  const place = placeText(pg);
  const n = pg.items.length;
  const [lo, hi] = rangeOf(pg.items);
  const faqs = [
    [`How many ${pg.bhk ? `${pg.bhk} BHK ` : ''}${label} are for sale in ${place} on HomeFeet?`,
      `HomeFeet has ${n} verified ${n === 1 ? 'listing' : 'listings'} for ${h1.toLowerCase().replace(' for sale in', ' in')} right now. Every listing is checked by the HomeFeet team before it goes live.`]
  ];
  if (lo) faqs.push([`What is the price of ${label} in ${place}?`, `Prices on HomeFeet start from ${rupees(lo)}${hi > lo ? ` and go up to ${rupees(hi)}` : ''}, depending on size, BHK and project.`]);
  if (!pg.locality) {
    const areas = countBy(pg.items, (i) => i.place.locality).slice(0, 6).map(([a]) => a);
    if (areas.length) faqs.push([`Which areas of ${pg.city} have ${label} for sale?`, `Popular areas on HomeFeet include ${areas.join(', ')}.`]);
  }
  faqs.push(['Do I pay brokerage on HomeFeet?', 'No. HomeFeet connects you directly with property owners and builders, so there is no brokerage commission. Your first owner contact is free; after that you can send a request or buy a small contact pack.']);
  faqs.push([`How do I buy a ${KINDS[pg.kind].one.toLowerCase()} in ${place} through HomeFeet?`, 'Open a listing to see photos, price, size and location, then contact the owner or builder directly to arrange a site visit. You can also post your buyer requirement and let sellers reach you.']);
  return faqs;
};

const STYLE = `
:root{--ink:#0f172a;--muted:#475569;--line:#e2e8f0;--teal:#0d9488;--bg:#f8fafc}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:var(--ink);background:var(--bg);line-height:1.5}
a{color:var(--teal)}header{background:#fff;border-bottom:1px solid var(--line)}
.wrap{max-width:1150px;margin:0 auto;padding:0 16px}.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0}
.logo{display:flex;align-items:center;gap:8px;font-weight:800;font-size:20px;color:#0f766e;text-decoration:none}.logo img{width:36px;height:36px}
.btn{display:inline-block;background:linear-gradient(135deg,#0d9488,#0e7490);color:#fff;text-decoration:none;font-weight:700;padding:10px 16px;border-radius:10px}
.btn.alt{background:#fff;color:#0f766e;border:1px solid #99f6e4}
nav.crumbs{font-size:13px;color:var(--muted);padding:14px 0 0}nav.crumbs a{color:var(--muted)}
h1{font-size:28px;line-height:1.2;margin:10px 0 6px}.lead{color:var(--muted);max-width:820px;margin:0 0 6px}
.pill{display:inline-block;background:#ccfbf1;color:#115e59;font-weight:700;font-size:13px;border-radius:999px;padding:4px 12px;margin:6px 6px 0 0}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}.chips a{background:#fff;border:1px solid var(--line);border-radius:999px;padding:6px 12px;font-size:14px;text-decoration:none;color:var(--ink)}
.chips a:hover{border-color:#5eead4}.chips b{color:var(--teal)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;margin:16px 0 28px}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column;text-decoration:none;color:inherit}
.card:hover{box-shadow:0 8px 24px rgba(15,23,42,.08)}.card img,.card .noimg{width:100%;aspect-ratio:16/10;object-fit:cover;background:#e2e8f0;display:block}
.card .noimg{display:flex;align-items:center;justify-content:center;color:#64748b;font-size:14px}
.card .in{padding:12px 14px 14px}.card h2{font-size:16px;margin:0 0 4px;line-height:1.3}.card .loc{color:var(--muted);font-size:14px;margin:0 0 8px}
.card .price{font-weight:800;font-size:17px;color:#0f766e}.card .meta{font-size:13px;color:var(--muted);margin-top:4px}
section.box{background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin:0 0 20px}section.box h2{font-size:20px;margin:0 0 10px}
details{border-top:1px solid var(--line);padding:10px 0}details:first-of-type{border-top:0}summary{font-weight:700;cursor:pointer}details p{margin:8px 0 0;color:var(--muted)}
.cols{columns:3 220px;font-size:14px}.cols a{display:block;margin:0 0 6px;break-inside:avoid}
footer{border-top:1px solid var(--line);background:#fff;padding:18px 0;color:var(--muted);font-size:13px;margin-top:10px}
`;

const shell = ({ title, description, canonical, robots = 'index,follow,max-image-preview:large', jsonLd = [], body, image }) => `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<meta name="robots" content="${esc(robots)}" />
<link rel="canonical" href="${esc(canonical)}" />
<link rel="icon" type="image/png" href="${SITE()}/HomeFeet_logo.png" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="HomeFeet" />
<meta property="og:locale" content="en_IN" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${esc(canonical)}" />
<meta property="og:image" content="${esc(image || `${SITE()}/HomeFeet_Logo_Name.png`)}" />
<meta name="twitter:card" content="summary_large_image" />
${jsonLd.map((j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n')}
<style>${STYLE}</style>
</head>
<body>
<header><div class="wrap top">
<a class="logo" href="${SITE()}/"><img src="${SITE()}/HomeFeet_logo.png" alt="HomeFeet" width="36" height="36" />HomeFeet</a>
<span><a class="btn alt" href="${SITE()}/buyer-requirement">Post your requirement</a> <a class="btn" href="${SITE()}/properties">Explore all properties</a></span>
</div></header>
<main class="wrap">${body}</main>
<footer><div class="wrap">© HomeFeet · Verified flats, villas, plots and commercial space for sale, direct from owners and builders · <a href="${SITE()}/homes">Browse homes by area</a> · <a href="${SITE()}/about">About</a> · <a href="${SITE()}/contact">Contact</a></div></footer>
</body>
</html>`;

const cardHtml = (i) => `<a class="card" href="${SITE()}/share/property/${i.id}">
${i.image ? `<img src="${esc(i.image)}" alt="${esc(`${i.title}, ${i.place.locality ? `${i.place.locality}, ` : ''}${i.place.city}`)}" loading="lazy" width="400" height="250" />` : '<div class="noimg">Photo coming soon</div>'}
<div class="in"><h2>${esc(i.title)}</h2>
<p class="loc">${esc([i.place.locality, i.place.city].filter(Boolean).join(', '))}${i.builder ? ` · by ${esc(i.builder)}` : ''}</p>
<div class="price">${esc(i.price)}</div>
<div class="meta">${esc([i.size, i.possession && titleCase(i.possession), i.rera ? 'RERA registered' : ''].filter(Boolean).join(' · '))}</div></div></a>`;

const crumbsOf = (pg) => {
  const list = [['Home', `${SITE()}/`], ['Homes for sale', `${SITE()}/homes`]];
  const citySlug = slugify(pg.city);
  list.push([`${KINDS[pg.kind].label} in ${pg.city}`, `${SITE()}/homes/${pg.kind}-for-sale-in-${citySlug}`]);
  if (pg.locality) list.push([`${KINDS[pg.kind].label} in ${pg.locality}`, `${SITE()}/homes/${pg.kind}-for-sale-in-${slugify(pg.locality)}-${citySlug}`]);
  if (pg.bhk) list.push([`${pg.bhk} BHK`, `${SITE()}/homes/${pg.slug}`]);
  // drop repeats (e.g. the page itself)
  return list.filter((c, n) => list.findIndex((x) => x[1] === c[1]) === n);
};

const renderLanding = async (slug) => {
  const { pages } = await getIndex();
  const pg = pages.get(String(slug || '').toLowerCase());
  if (!pg) return null;
  const h1 = headingOf(pg);
  const n = pg.items.length;
  const [lo, hi] = rangeOf(pg.items);
  const label = KINDS[pg.kind].label.toLowerCase();
  const canonical = `${SITE()}/homes/${pg.slug}`;
  const title = `${h1} – No Brokerage | HomeFeet`;
  const description = `${n} verified ${pg.bhk ? `${pg.bhk} BHK ` : ''}${label} for sale in ${placeText(pg)}${lo ? `, ${rupees(lo)}${hi > lo ? ` to ${rupees(hi)}` : ''}` : ''}. Contact owners and builders directly on HomeFeet – no brokerage. Photos, prices, sizes and possession details.`;

  const citySlug = slugify(pg.city);
  const locPart = pg.locality ? `${slugify(pg.locality)}-${citySlug}` : citySlug;
  const linkIf = (s, text) => (pages.has(s) && s !== pg.slug ? `<a href="${SITE()}/homes/${s}">${esc(text)} <b>${pages.get(s).items.length}</b></a>` : '');
  const kindChips = KIND_ORDER.map((k) => linkIf(`${k}-for-sale-in-${locPart}`, `${KINDS[k].label} in ${placeText(pg)}`)).join('');
  const bhkChips = KINDS[pg.kind].bhk ? ['1', '2', '3', '4', '5'].map((b) => linkIf(`${b}-bhk-${pg.kind}-for-sale-in-${locPart}`, `${b}${b === '5' ? '+' : ''} BHK ${KINDS[pg.kind].label}`)).join('') : '';
  const areaChips = pg.locality
    ? linkIf(`${pg.kind}-for-sale-in-${citySlug}`, `All ${KINDS[pg.kind].label} in ${pg.city}`)
    : countBy(pg.items, (i) => i.place.locality).slice(0, 24).map(([a]) => linkIf(`${pg.bhk ? `${pg.bhk}-bhk-` : ''}${pg.kind}-for-sale-in-${slugify(a)}-${citySlug}`, `${a}`)).join('');

  const faqs = faqsOf(pg, h1);
  const crumbs = crumbsOf(pg);
  const shown = pg.items.slice(0, 60);
  const intro = `Find ${n} verified ${pg.bhk ? `${pg.bhk} BHK ` : ''}${label} for sale in ${placeText(pg)} on HomeFeet${lo ? `, priced from ${rupees(lo)}${hi > lo ? ` to ${rupees(hi)}` : ''}` : ''}. Every listing is reviewed by our team, and you talk directly to the owner or builder – no broker in between and no brokerage commission.`;

  const body = `<nav class="crumbs">${crumbs.map(([t, u], k) => (k === crumbs.length - 1 ? esc(t) : `<a href="${u}">${esc(t)}</a>`)).join(' › ')}</nav>
<h1>${esc(h1)}</h1>
<p class="lead">${esc(intro)}</p>
<span class="pill">${n} verified ${n === 1 ? 'listing' : 'listings'}</span><span class="pill">No brokerage</span><span class="pill">Direct from owners &amp; builders</span>
${kindChips || bhkChips ? `<div class="chips">${bhkChips}${kindChips}</div>` : ''}
<div class="grid">${shown.map(cardHtml).join('\n')}</div>
${areaChips ? `<section class="box"><h2>${pg.locality ? 'More in ' + esc(pg.city) : `${esc(KINDS[pg.kind].label)} by area in ${esc(pg.city)}`}</h2><div class="chips">${areaChips}</div></section>` : ''}
<section class="box"><h2>Questions buyers ask</h2>${faqs.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</section>
<section class="box"><h2>Didn't find the right one?</h2><p class="lead">Tell us what you want – type, BHK, area and budget – and owners and builders with matching properties can reach you.</p><p><a class="btn" href="${SITE()}/buyer-requirement">Post your buyer requirement</a></p></section>`;

  const jsonLd = [
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, item], k) => ({ '@type': 'ListItem', position: k + 1, name, item })) },
    { '@context': 'https://schema.org', '@type': 'ItemList', name: h1, numberOfItems: n, itemListElement: shown.map((i, k) => ({ '@type': 'ListItem', position: k + 1, url: `${SITE()}/share/property/${i.id}`, name: i.title })) },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }
  ];
  return shell({ title, description, canonical, jsonLd, body, image: shown.find((i) => i.image)?.image });
};

const renderHomesIndex = async () => {
  const { pages, items } = await getIndex();
  const cities = countBy(items, (i) => i.place.city);
  const sections = cities.map(([city]) => {
    const citySlug = slugify(city);
    const kindLinks = KIND_ORDER.map((k) => { const s = `${k}-for-sale-in-${citySlug}`; return pages.has(s) ? `<a href="${SITE()}/homes/${s}">${esc(KINDS[k].label)} for sale in ${esc(city)} <b>${pages.get(s).items.length}</b></a>` : ''; }).join('');
    const bhkLinks = ['flats', 'villas'].flatMap((k) => ['1', '2', '3', '4', '5'].map((b) => { const s = `${b}-bhk-${k}-for-sale-in-${citySlug}`; return pages.has(s) ? `<a href="${SITE()}/homes/${s}">${b}${b === '5' ? '+' : ''} BHK ${esc(KINDS[k].label)} in ${esc(city)} <b>${pages.get(s).items.length}</b></a>` : ''; })).join('');
    const areas = countBy(items.filter((i) => i.place.city === city), (i) => i.place.locality).map(([a, c]) => `<a href="${SITE()}/homes/properties-for-sale-in-${slugify(a)}-${citySlug}">Properties for sale in ${esc(a)} (${c})</a>`).join('');
    return `<section class="box"><h2>${esc(city)}</h2><div class="chips">${kindLinks}${bhkLinks}</div>${areas ? `<div class="cols">${areas}</div>` : ''}</section>`;
  }).join('');
  const body = `<nav class="crumbs"><a href="${SITE()}/">Home</a> › Homes for sale</nav>
<h1>Flats, Villas, Plots and Homes for Sale – Direct from Owners &amp; Builders</h1>
<p class="lead">Browse ${items.length} verified properties for sale on HomeFeet by city, area and type. Talk directly to owners and builders – no broker, no brokerage commission.</p>
${sections || '<p>New listings are on their way.</p>'}`;
  return shell({
    title: 'Flats, Villas & Plots for Sale by Area – No Brokerage | HomeFeet',
    description: `Browse ${items.length} verified flats, villas, plots and commercial spaces for sale by city and area. Contact owners and builders directly on HomeFeet – no brokerage.`,
    canonical: `${SITE()}/homes`,
    body
  });
};

const notFoundPage = () => shell({
  title: 'Page not found | HomeFeet', description: 'This page has no listings right now.', canonical: `${SITE()}/homes`, robots: 'noindex,follow',
  body: `<h1>No listings here right now</h1><p class="lead">Browse <a href="${SITE()}/homes">homes for sale by area</a> or <a href="${SITE()}/properties">explore all properties</a>.</p>`
});

// Public SPA pages worth indexing (no login needed).
const STATIC_PATHS = [['/', '1.0', 'daily'], ['/homes', '0.9', 'daily'], ['/properties', '0.9', 'daily'], ['/properties-map', '0.6', 'daily'], ['/buyer-requirement', '0.7', 'monthly'],
  ['/find-an-agent', '0.6', 'weekly'], ['/subscription-plans', '0.5', 'monthly'], ['/about', '0.5', 'monthly'], ['/testimonials', '0.4', 'monthly'], ['/contact', '0.4', 'monthly'],
  ['/terms-and-conditions', '0.2', 'yearly'], ['/privacy-policy', '0.2', 'yearly'], ['/refund-and-cancellation', '0.2', 'yearly']];

const renderSitemap = async () => {
  const { pages, builtAt } = await getIndex();
  const day = (d) => new Date(d || builtAt).toISOString().slice(0, 10);
  const urls = STATIC_PATHS.map(([path, priority, freq]) => ({ loc: `${SITE()}${path}`, lastmod: day(), freq, priority }));
  for (const pg of pages.values()) {
    const newest = pg.items.reduce((m, i) => (new Date(i.updatedAt) > m ? new Date(i.updatedAt) : m), new Date(0));
    urls.push({ loc: `${SITE()}/homes/${pg.slug}`, lastmod: day(newest), freq: 'daily', priority: pg.bhk ? '0.7' : pg.locality ? '0.7' : '0.8' });
  }
  // Every approved listing's public page (sale, lease and for-developers; not buyer requirements).
  const listings = await Property.find({ status: 'approved', listingIntent: { $in: ['sell', 'lease', 'development'] }, $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }] })
    .select('_id updatedAt').sort({ updatedAt: -1 }).limit(40000).lean();
  for (const p of listings) urls.push({ loc: `${SITE()}/share/property/${p._id}`, lastmod: day(p.updatedAt), freq: 'weekly', priority: '0.6' });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${esc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><changefreq>${u.freq}</changefreq><priority>${u.priority}</priority></url>`).join('\n')}
</urlset>
`;
};

// For a listing's public share page: area links, breadcrumbs and listing data for Google.
const shareExtras = async (property, { title, description, imageUrl, price }) => {
  const place = placeOf(property);
  const kind = kindOf(property.developmentType) || 'properties';
  const shareUrl = `${SITE()}/share/property/${property._id}`;
  const links = [];
  if (place && property.listingIntent === 'sell') {
    try {
      const { pages } = await getIndex();
      const citySlug = slugify(place.city);
      const cands = [
        place.locality && [`${kind}-for-sale-in-${slugify(place.locality)}-${citySlug}`, `More ${KINDS[kind].label.toLowerCase()} for sale in ${place.locality}`],
        [`${kind}-for-sale-in-${citySlug}`, `${KINDS[kind].label} for sale in ${place.city}`],
        place.locality && kind !== 'properties' && [`properties-for-sale-in-${slugify(place.locality)}-${citySlug}`, `All properties for sale in ${place.locality}`]
      ].filter(Boolean);
      for (const [s, t] of cands) if (pages.has(s)) links.push([`${SITE()}/homes/${s}`, t]);
    } catch { /* links are optional */ }
  }
  const [lo] = pricesOf(property);
  const jsonLd = [{
    '@context': 'https://schema.org', '@type': 'RealEstateListing', name: title, description, url: shareUrl,
    ...(imageUrl ? { image: imageUrl } : {}),
    datePosted: new Date(property.createdAt || Date.now()).toISOString().slice(0, 10),
    ...(lo ? { offers: { '@type': 'Offer', price: lo, priceCurrency: 'INR', availability: 'https://schema.org/InStock' } } : {}),
    ...(place ? { contentLocation: { '@type': 'Place', name: [place.locality, place.city].filter(Boolean).join(', '), address: { '@type': 'PostalAddress', addressLocality: place.locality || place.city, addressRegion: titleCase(property.state || ''), addressCountry: 'IN' } } } : {})
  }];
  if (links.length) {
    jsonLd.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [['Home', `${SITE()}/`], ['Homes for sale', `${SITE()}/homes`], ...links.slice(0, 1).map(([u, t]) => [t, u]).reverse(), [title, shareUrl]].map(([name, item], k) => ({ '@type': 'ListItem', position: k + 1, name, item })) });
  }
  const head = `<link rel="canonical" href="${esc(shareUrl)}" />
    <meta name="robots" content="${property.listingIntent === 'buy' ? 'noindex,follow' : 'index,follow,max-image-preview:large'}" />
    ${jsonLd.map((j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n    ')}`;
  const body = links.length
    ? `<nav style="max-width:980px;margin:18px auto 30px;padding:0 16px;font:14px system-ui,sans-serif;display:flex;flex-wrap:wrap;gap:8px">${links.map(([u, t]) => `<a href="${esc(u)}" style="background:#fff;border:1px solid #dbe4ee;border-radius:999px;padding:6px 12px;color:#0f766e;text-decoration:none">${esc(t)}</a>`).join('')}<a href="${SITE()}/homes" style="background:#fff;border:1px solid #dbe4ee;border-radius:999px;padding:6px 12px;color:#0f766e;text-decoration:none">Browse homes by area</a></nav>`
    : '';
  return { head, body, seoTitle: place ? `${title} – ${KINDS[kind].one} for Sale in ${[place.locality, place.city].filter(Boolean).join(', ')}${price && price !== 'Price on request' ? ` | ${price}` : ''} | HomeFeet` : `${title} | HomeFeet` };
};

module.exports = { renderLanding, renderHomesIndex, renderSitemap, notFoundPage, shareExtras, getIndex, slugify, kindOf, bhkOf, _reset: () => { cache = { at: 0, data: null, building: null }; } };
