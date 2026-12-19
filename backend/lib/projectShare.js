// Project details for the first "Chat on WhatsApp" message a builder / team
// member sends a customer from their own WhatsApp. Plain WhatsApp text
// (*bold*, one fact per line), kept short enough for a wa.me link.
const { placeName } = require('./placeName');

const SITE = () => (process.env.PUBLIC_SITE_URL || 'https://www.homefeet.in').replace(/\/$/, '');
const SELECT = 'projectName locality city address landmark map coordinates floorPlanUnits totalFloors projectTotalUnits '
  + 'possessionStatus possessionDate reraId selectedAmenities totalBudget totalBudgetOnwards priceRange flatSize flatSizeMin flatSizeMax developmentType '
  + 'imageUrl propertyFormUrl';
// Uploaded files are "/api/files/..." or "/uploads/..." paths on the API server.
const fileUrl = (url) => {
  const v = String(url || '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  return `${(process.env.API_PUBLIC_ORIGIN || 'https://homefeet.onrender.com').replace(/\/$/, '')}${v.startsWith('/') ? '' : '/'}${v}`;
};

// 6500000 -> "₹65 Lakh", 12500000 -> "₹1.25 Cr"; text such as "65 L" stays.
const rupees = (v) => {
  const s = String(v ?? '').trim();
  const n = Number(s.replace(/,/g, ''));
  if (!s || !Number.isFinite(n) || n <= 0) return s;
  if (n >= 1e7) return `₹${+(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${+(n / 1e5).toFixed(2)} Lakh`;
  return `₹${n.toLocaleString('en-IN')}`;
};
const num = (s) => parseFloat(String(s).replace(/[^\d.]/g, '')) || 0;

const unitLines = (units) => {
  const byBhk = new Map();
  for (const u of units || []) {
    const bhk = String(u.bedrooms || '').trim();
    if (!bhk) continue;
    const g = byBhk.get(bhk) || { sizes: new Set(), facings: new Set(), prices: [] };
    if (u.size) g.sizes.add(String(u.size).replace(/\s*(sq\.?\s*ft\.?|sft|square feet)\s*$/i, '').trim());
    for (const f of String(u.unitFacing || '').split(/[,/]| and /i).map((x) => x.trim()).filter(Boolean)) g.facings.add(f);
    if (u.price) g.prices.push(String(u.price));
    byBhk.set(bhk, g);
  }
  return [...byBhk.entries()].sort((a, b) => num(a[0]) - num(b[0])).map(([bhk, g]) => {
    const sizes = [...g.sizes].sort((a, b) => num(a) - num(b));
    const prices = [...g.prices].sort((a, b) => num(a) - num(b));
    const price = prices.length ? (rupees(prices[0]) === rupees(prices[prices.length - 1]) ? rupees(prices[0]) : `${rupees(prices[0])} – ${rupees(prices[prices.length - 1])}`) : '';
    return `• ${bhk}: ${[sizes.length && `${sizes.join(' / ')} sq ft`, g.facings.size && `${[...g.facings].join(' / ')} facing`, price].filter(Boolean).join(', ')}`;
  });
};

const projectShareText = (p, mapsLink) => {
  if (!p) return '';
  const lines = [`*${p.projectName || 'Our project'}*${placeName(p.locality, p.city) ? `, ${placeName(p.locality, p.city)}` : ''}`];
  // The project link comes FIRST: WhatsApp shows a preview card (with the
  // project photo) only for the first link in a message.
  lines.push(`🏠 Photos & full details: ${SITE()}/share/property/${p._id}`);
  const brochure = fileUrl(p.propertyFormUrl);
  if (brochure) lines.push(`📄 Brochure: ${brochure}`);
  const units = unitLines(p.floorPlanUnits);
  if (units.length) lines.push(...units);
  else {
    const size = p.flatSizeMin && p.flatSizeMax ? `${p.flatSizeMin} – ${p.flatSizeMax} sq ft` : p.flatSize ? `${p.flatSize} sq ft` : '';
    const price = p.totalBudget ? `${rupees(p.totalBudget)}${p.totalBudgetOnwards ? ' onwards' : ''}` : p.priceRange || '';
    if (size || price) lines.push(`• ${[size, price].filter(Boolean).join(', ')}`);
  }
  const building = [p.totalFloors && `${p.totalFloors} floors`, p.projectTotalUnits && `${p.projectTotalUnits} units`].filter(Boolean).join(', ');
  if (building) lines.push(`• Building: ${building}`);
  if (p.possessionStatus || p.possessionDate) {
    const d = p.possessionDate && !Number.isNaN(new Date(p.possessionDate).getTime())
      ? new Date(p.possessionDate).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : p.possessionDate;
    lines.push(`• Possession: ${[p.possessionStatus, d].filter(Boolean).join(', ')}`);
  }
  const amen = (p.selectedAmenities || []).slice(0, 6);
  if (amen.length) lines.push(`• Amenities: ${amen.join(', ')}`);
  if (p.reraId) lines.push(`• RERA: ${p.reraId}`);
  const maps = mapsLink ? mapsLink(p) : '';
  if (maps) lines.push(`📍 Location: ${maps}`);
  return lines.join('\n').slice(0, 1500);
};

module.exports = { projectShareText, SELECT, rupees };
