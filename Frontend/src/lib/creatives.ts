// Banner & Brochure Maker — client-side creative compositing.
// Draws project banners (several sizes) and brochure pages onto a canvas from a
// listing's own data, and assembles the brochure pages into a PDF. No server, no
// AI, no external dependency (the PDF is written by hand from JPEG pages).

export type CreativeTheme = 'teal' | 'dark' | 'light';

export type CreativeData = {
  projectName: string;
  locality: string;
  city: string;
  priceText: string;
  bhkText: string;
  highlights: string[];
  localityHighlights: string[];
  units: { bhk: string; size: string; price: string; facing: string }[];
  offer: string;
  contactName: string;
  contactPhone: string;
  siteUrl: string;
  theme: CreativeTheme;
  logo: HTMLImageElement | null;
  photos: HTMLImageElement[];
};

type ThemeColors = { bg: string; accent: string; onAccent: string; text: string; sub: string; chipBg: string; chipText: string };

const THEMES: Record<CreativeTheme, ThemeColors> = {
  teal: { bg: '#0f172a', accent: '#0AA6A6', onAccent: '#ffffff', text: '#ffffff', sub: '#d8e3e3', chipBg: '#0AA6A6', chipText: '#ffffff' },
  dark: { bg: '#0b0b0f', accent: '#e2b857', onAccent: '#1a1a1a', text: '#ffffff', sub: '#d6d6da', chipBg: '#e2b857', chipText: '#1a1a1a' },
  light: { bg: '#f1f5f9', accent: '#0AA6A6', onAccent: '#ffffff', text: '#0f172a', sub: '#475569', chipBg: '#0AA6A6', chipText: '#ffffff' }
};

export const BANNER_SIZES = [
  { key: 'square', label: 'Instagram / FB Square', w: 1080, h: 1080 },
  { key: 'story', label: 'Story / Reel / Status', w: 1080, h: 1920 },
  { key: 'landscape', label: 'Landscape (FB / Web)', w: 1200, h: 628 },
  { key: 'poster', label: 'A4 Poster / Print', w: 1240, h: 1754 }
] as const;
export type BannerSizeKey = typeof BANNER_SIZES[number]['key'];

// ---------- image loading (no CORS taint: fetch -> blob -> object URL) ----------
export type LoadedImage = { img: HTMLImageElement; revoke: () => void };

export const loadImage = async (url: string, auth?: string): Promise<LoadedImage> => {
  try {
    const res = await fetch(url, auth ? { headers: { Authorization: `Bearer ${auth}` } } : {});
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.src = objUrl;
    await img.decode();
    return { img, revoke: () => URL.revokeObjectURL(objUrl) };
  } catch {
    // Fallback: anonymous cross-origin (may taint the canvas, but lets a preview show).
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode().catch(() => {});
    return { img, revoke: () => {} };
  }
};

// ---------- drawing helpers ----------
const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
};

// Draw an image covering the box (center-crop), like CSS object-fit: cover.
const drawCover = (ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) => {
  if (!img || !img.naturalWidth) { ctx.fillStyle = '#1f2937'; ctx.fillRect(x, y, w, h); return; }
  const ir = img.naturalWidth / img.naturalHeight;
  const br = w / h;
  let sw = img.naturalWidth, sh = img.naturalHeight, sx = 0, sy = 0;
  if (ir > br) { sw = img.naturalHeight * br; sx = (img.naturalWidth - sw) / 2; }
  else { sh = img.naturalWidth / br; sy = (img.naturalHeight - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
};

// Shrink the font until the text fits maxWidth (down to minPx). Returns the size used.
const fitFont = (ctx: CanvasRenderingContext2D, text: string, family: string, startPx: number, minPx: number, maxWidth: number) => {
  let px = startPx;
  while (px > minPx) {
    ctx.font = `${family} ${px}px Arial, sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) break;
    px -= 2;
  }
  ctx.font = `${family} ${px}px Arial, sans-serif`;
  return px;
};

// Word-wrap into up to maxLines lines (last line ellipsised). Does not draw.
const wrapLines = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] => {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !line) { line = test; }
    else { lines.push(line); line = word; if (lines.length === maxLines) break; }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && line && !lines.includes(line)) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 1) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last}…`;
  }
  return lines;
};

// ---------- banner ----------
export const drawBanner = (ctx: CanvasRenderingContext2D, W: number, H: number, data: CreativeData) => {
  const t = THEMES[data.theme] || THEMES.teal;
  const unit = Math.min(W, H) / 100; // responsive unit
  const wide = W / H > 1.4; // landscape
  ctx.clearRect(0, 0, W, H);

  // Background photo (cover) or solid theme bg.
  const photo = data.photos[0];
  if (photo) drawCover(ctx, photo, 0, 0, W, H);
  else { ctx.fillStyle = t.bg; ctx.fillRect(0, 0, W, H); }

  // Scrim for text legibility (stronger at the bottom).
  const grad = ctx.createLinearGradient(0, H * 0.35, 0, H);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.82)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  if (!photo) { ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, 0, W, H); }

  const pad = unit * 6;
  // Logo (top-left).
  if (data.logo && data.logo.naturalWidth) {
    const lh = unit * 12;
    const lw = Math.min(unit * 30, lh * (data.logo.naturalWidth / data.logo.naturalHeight));
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    roundRect(ctx, pad, pad, lw + unit * 3, lh + unit * 3, unit * 2); ctx.fill();
    ctx.drawImage(data.logo, pad + unit * 1.5, pad + unit * 1.5, lw, lh);
    ctx.restore();
  }

  // Offer badge (top-right).
  if (data.offer) {
    ctx.font = `bold ${unit * 5}px Arial, sans-serif`;
    const ow = ctx.measureText(data.offer).width + unit * 8;
    ctx.fillStyle = t.chipBg;
    roundRect(ctx, W - pad - ow, pad, ow, unit * 11, unit * 2); ctx.fill();
    ctx.fillStyle = t.chipText; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(data.offer, W - pad - ow / 2, pad + unit * 5.5);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }

  // Bottom content block.
  const blockW = wide ? W * 0.62 : W - pad * 2;
  let y = H - pad;

  // Contact strip.
  if (data.contactPhone) {
    ctx.font = `bold ${unit * 5}px Arial, sans-serif`;
    const label = `📞 ${data.contactPhone}${data.contactName ? `  ·  ${data.contactName}` : ''}`;
    ctx.fillStyle = t.accent;
    roundRect(ctx, pad, y - unit * 9, Math.min(blockW, ctx.measureText(label).width + unit * 8), unit * 9, unit * 1.8); ctx.fill();
    ctx.fillStyle = t.onAccent; ctx.textBaseline = 'middle';
    ctx.fillText(label, pad + unit * 4, y - unit * 4.5);
    ctx.textBaseline = 'alphabetic';
    y -= unit * 12;
  }

  // Highlights (fewer on wide/short formats).
  const maxH = wide ? 2 : (H / W > 1.5 ? 4 : 3);
  const hl = data.highlights.slice(0, maxH);
  ctx.font = `${unit * 4.2}px Arial, sans-serif`;
  for (let i = hl.length - 1; i >= 0; i--) {
    const text = hl[i];
    ctx.fillStyle = t.accent; ctx.beginPath(); ctx.arc(pad + unit * 1.6, y - unit * 2.2, unit * 1.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = t.text;
    const line = wrapLines(ctx, text, blockW - unit * 6, 1)[0] || text;
    ctx.fillText(line, pad + unit * 5, y - unit * 1);
    y -= unit * 7;
  }
  y -= unit * 1;

  // Price / BHK chip.
  const chipText = [data.bhkText, data.priceText].filter(Boolean).join('  ·  ');
  if (chipText) {
    const cpx = fitFont(ctx, chipText, 'bold', unit * 6, unit * 4, blockW - unit * 6);
    const cw = ctx.measureText(chipText).width + unit * 7;
    ctx.fillStyle = t.chipBg;
    roundRect(ctx, pad, y - unit * (cpx / unit + 4), cw, unit * (cpx / unit + 4), unit * 2); ctx.fill();
    ctx.fillStyle = t.chipText; ctx.textBaseline = 'middle';
    ctx.fillText(chipText, pad + unit * 3.5, y - unit * ((cpx / unit + 4) / 2));
    ctx.textBaseline = 'alphabetic';
    y -= unit * (cpx / unit + 7);
  }

  // Locality.
  if (data.locality || data.city) {
    const loc = [data.locality, data.city].filter(Boolean).join(', ');
    fitFont(ctx, loc, '', unit * 5, unit * 3.5, blockW);
    ctx.fillStyle = t.sub;
    ctx.fillText(loc, pad, y - unit * 1.5);
    y -= unit * 7;
  }

  // Project name (biggest).
  const namePx = fitFont(ctx, data.projectName, 'bold', wide ? unit * 10 : unit * 11, unit * 6, blockW);
  const nameLines = wrapLines(ctx, data.projectName, blockW, 2);
  ctx.fillStyle = t.text;
  for (let i = nameLines.length - 1; i >= 0; i--) {
    ctx.fillText(nameLines[i], pad, y);
    y -= namePx * 1.12;
  }
};

// ---------- brochure pages (A4 portrait) ----------
export type BrochurePageKind = 'cover' | 'highlights' | 'units' | 'gallery' | 'contact';

// Which pages have enough data to be worth rendering.
export const brochurePageList = (data: CreativeData): BrochurePageKind[] => {
  const pages: BrochurePageKind[] = ['cover'];
  if (data.highlights.length || data.localityHighlights.length) pages.push('highlights');
  if (data.units.length) pages.push('units');
  if (data.photos.length > 1) pages.push('gallery');
  pages.push('contact');
  return pages;
};

export const drawBrochurePage = (ctx: CanvasRenderingContext2D, W: number, H: number, kind: BrochurePageKind, data: CreativeData) => {
  const t = THEMES[data.theme] || THEMES.teal;
  const u = W / 100;
  const pad = u * 7;
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);

  const footer = () => {
    ctx.fillStyle = t.accent; ctx.fillRect(0, H - u * 6, W, u * 6);
    ctx.fillStyle = t.onAccent; ctx.font = `bold ${u * 2.6}px Arial, sans-serif`; ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; ctx.fillText(data.projectName || 'Project', pad, H - u * 3);
    ctx.textAlign = 'right';
    ctx.fillText([data.contactPhone, data.siteUrl].filter(Boolean).join('   ·   '), W - pad, H - u * 3);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  };
  const heading = (text: string) => {
    ctx.fillStyle = t.bg; ctx.font = `bold ${u * 6}px Arial, sans-serif`;
    ctx.fillText(text, pad, pad + u * 6);
    ctx.fillStyle = t.accent; ctx.fillRect(pad, pad + u * 8.5, u * 18, u * 1.2);
  };

  if (kind === 'cover') {
    if (data.photos[0]) drawCover(ctx, data.photos[0], 0, 0, W, H * 0.62);
    else { ctx.fillStyle = t.bg; ctx.fillRect(0, 0, W, H * 0.62); }
    // bottom panel
    ctx.fillStyle = t.bg; ctx.fillRect(0, H * 0.62, W, H * 0.38);
    if (data.logo && data.logo.naturalWidth) {
      const lh = u * 12, lw = Math.min(u * 36, lh * (data.logo.naturalWidth / data.logo.naturalHeight));
      ctx.fillStyle = 'rgba(255,255,255,0.95)'; roundRect(ctx, pad, H * 0.62 - lh - u * 5, lw + u * 4, lh + u * 4, u * 2); ctx.fill();
      ctx.drawImage(data.logo, pad + u * 2, H * 0.62 - lh - u * 3, lw, lh);
    }
    let y = H * 0.62 + u * 12;
    const namePx = fitFont(ctx, data.projectName, 'bold', u * 11, u * 6, W - pad * 2);
    for (const line of wrapLines(ctx, data.projectName, W - pad * 2, 2)) { ctx.fillStyle = t.text; ctx.fillText(line, pad, y); y += namePx * 1.1; }
    if (data.locality || data.city) { ctx.font = `${u * 5}px Arial, sans-serif`; ctx.fillStyle = t.sub; ctx.fillText([data.locality, data.city].filter(Boolean).join(', '), pad, y); y += u * 7; }
    const chip = [data.bhkText, data.priceText].filter(Boolean).join('   ·   ');
    if (chip) { ctx.font = `bold ${u * 5.5}px Arial, sans-serif`; ctx.fillStyle = t.accent; ctx.fillText(chip, pad, y + u * 2); }
    footer();
    return;
  }

  if (kind === 'highlights') {
    heading('Highlights');
    let y = pad + u * 16;
    const col = (title: string, items: string[]) => {
      if (!items.length) return;
      ctx.fillStyle = t.accent; ctx.font = `bold ${u * 4.2}px Arial, sans-serif`; ctx.fillText(title, pad, y); y += u * 7;
      ctx.font = `${u * 4}px Arial, sans-serif`;
      for (const it of items.slice(0, 12)) {
        ctx.fillStyle = t.accent; ctx.beginPath(); ctx.arc(pad + u * 1.3, y - u * 1.3, u * 1, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#1f2937';
        for (const line of wrapLines(ctx, it, W - pad * 2 - u * 5, 2)) { ctx.fillText(line, pad + u * 4, y); y += u * 5.4; }
        y += u * 1.2;
      }
      y += u * 4;
    };
    col('Project highlights', data.highlights);
    col('Locality & connectivity', data.localityHighlights);
    footer();
    return;
  }

  if (kind === 'units') {
    heading('Unit plans & pricing');
    let y = pad + u * 16;
    const cols = [{ k: 'bhk', label: 'Type', w: 0.24 }, { k: 'size', label: 'Size (Sq Ft)', w: 0.26 }, { k: 'price', label: 'Price', w: 0.3 }, { k: 'facing', label: 'Facing', w: 0.2 }] as const;
    const rowH = u * 7;
    // header row
    ctx.fillStyle = t.bg; roundRect(ctx, pad, y, W - pad * 2, rowH, u); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = `bold ${u * 3.4}px Arial, sans-serif`; ctx.textBaseline = 'middle';
    let cx = pad + u * 2;
    for (const c of cols) { ctx.fillText(c.label, cx, y + rowH / 2); cx += (W - pad * 2) * c.w; }
    y += rowH + u * 1;
    ctx.font = `${u * 3.4}px Arial, sans-serif`;
    data.units.slice(0, 14).forEach((row, i) => {
      if (i % 2 === 1) { ctx.fillStyle = '#f1f5f9'; roundRect(ctx, pad, y, W - pad * 2, rowH, u * 0.6); ctx.fill(); }
      ctx.fillStyle = '#1f2937'; cx = pad + u * 2;
      const money = (v: string) => (v ? `₹${Number(v).toLocaleString('en-IN')}` : '—');
      const vals = [row.bhk || '—', row.size ? `${row.size}` : '—', money(row.price), row.facing || '—'];
      vals.forEach((v, ci) => { ctx.fillText(v, cx, y + rowH / 2); cx += (W - pad * 2) * cols[ci].w; });
      y += rowH + u * 0.8;
    });
    ctx.textBaseline = 'alphabetic';
    footer();
    return;
  }

  if (kind === 'gallery') {
    heading('Gallery');
    const imgs = data.photos.slice(0, 6);
    const top = pad + u * 16;
    const gcols = 2, grows = Math.ceil(imgs.length / gcols) || 1;
    const gap = u * 3;
    const cw = (W - pad * 2 - gap * (gcols - 1)) / gcols;
    const areaH = H - top - u * 10;
    const chH = (areaH - gap * (grows - 1)) / grows;
    imgs.forEach((im, i) => {
      const gx = pad + (i % gcols) * (cw + gap);
      const gy = top + Math.floor(i / gcols) * (chH + gap);
      ctx.save(); roundRect(ctx, gx, gy, cw, chH, u * 1.5); ctx.clip();
      drawCover(ctx, im, gx, gy, cw, chH); ctx.restore();
    });
    footer();
    return;
  }

  // contact
  ctx.fillStyle = t.bg; ctx.fillRect(0, 0, W, H);
  let y = H * 0.3;
  if (data.logo && data.logo.naturalWidth) {
    const lh = u * 16, lw = Math.min(u * 50, lh * (data.logo.naturalWidth / data.logo.naturalHeight));
    ctx.fillStyle = 'rgba(255,255,255,0.95)'; roundRect(ctx, (W - lw - u * 4) / 2, y - lh - u * 6, lw + u * 4, lh + u * 4, u * 2); ctx.fill();
    ctx.drawImage(data.logo, (W - lw) / 2, y - lh - u * 4, lw, lh);
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = t.text; ctx.font = `bold ${u * 7}px Arial, sans-serif`;
  ctx.fillText('Book a site visit', W / 2, y); y += u * 10;
  ctx.font = `bold ${u * 6}px Arial, sans-serif`; ctx.fillStyle = t.accent;
  if (data.contactPhone) { ctx.fillText(`📞 ${data.contactPhone}`, W / 2, y); y += u * 9; }
  ctx.font = `${u * 4.5}px Arial, sans-serif`; ctx.fillStyle = t.sub;
  if (data.contactName) { ctx.fillText(data.contactName, W / 2, y); y += u * 7; }
  if (data.siteUrl) { ctx.fillText(data.siteUrl, W / 2, y); }
  ctx.textAlign = 'left';
};

// ---------- PDF assembly (no dependency) ----------
type JpegPage = { bytes: Uint8Array; w: number; h: number };

// Build a PDF (one full-A4 page per JPEG) as raw bytes. Pure — testable in Node.
export const buildPdfFromJpegs = (pages: JpegPage[]): Uint8Array => {
  const PW = 595, PH = 842; // A4 points
  const enc = (s: string) => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff; return a; };
  const chunks: Uint8Array[] = [];
  let len = 0;
  const offsets: number[] = [];
  const push = (u: Uint8Array) => { chunks.push(u); len += u.length; };
  const str = (s: string) => push(enc(s));
  const startObj = (num: number) => { offsets[num] = len; str(`${num} 0 obj\n`); };
  const endObj = () => str('endobj\n');

  str('%PDF-1.3\n');
  push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A])); // binary marker

  const n = pages.length;
  startObj(1); str('<< /Type /Catalog /Pages 2 0 R >>\n'); endObj();
  const kids = Array.from({ length: n }, (_, i) => `${3 + i * 3} 0 R`).join(' ');
  startObj(2); str(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>\n`); endObj();

  for (let i = 0; i < n; i++) {
    const pageNum = 3 + i * 3, contentNum = 4 + i * 3, imgNum = 5 + i * 3;
    const { bytes, w, h } = pages[i];
    startObj(pageNum);
    str(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${imgNum} 0 R >> >> /Contents ${contentNum} 0 R >>\n`);
    endObj();
    const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    startObj(contentNum);
    str(`<< /Length ${content.length} >>\nstream\n`); str(content); str('\nendstream\n'); endObj();
    startObj(imgNum);
    str(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
    push(bytes); str('\nendstream\n'); endObj();
  }

  const totalObjs = 2 + n * 3;
  const xrefOffset = len;
  str(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let num = 1; num <= totalObjs; num++) str(`${String(offsets[num] || 0).padStart(10, '0')} 00000 n \n`);
  str(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(len);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
};

export const jpegPagesToPdf = async (canvases: HTMLCanvasElement[], quality = 0.85): Promise<Blob> => {
  const pages: JpegPage[] = [];
  for (const c of canvases) {
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', quality));
    if (!blob) continue;
    pages.push({ bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height });
  }
  return new Blob([buildPdfFromJpegs(pages) as BlobPart], { type: 'application/pdf' });
};

export const canvasToPngBlob = (c: HTMLCanvasElement): Promise<Blob | null> =>
  new Promise((res) => c.toBlob(res, 'image/png'));

export const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

// ---------- derive CreativeData from a listing ----------
const splitList = (v: string): string[] =>
  String(v || '').split(/[\n,;•]+/).map((s) => s.trim()).filter(Boolean);

const formatPrice = (price: unknown): string => {
  const num = parseInt(String(price ?? '').replace(/[^\d]/g, ''), 10);
  if (!num) return '';
  if (num >= 10000000) return `₹${(num / 10000000).toFixed(2).replace(/\.00$/, '')} Cr`;
  if (num >= 100000) return `₹${(num / 100000).toFixed(2).replace(/\.00$/, '')} L`;
  return `₹${num.toLocaleString('en-IN')}`;
};

export const buildCreativeData = (
  property: any,
  opts: { theme?: CreativeTheme; contactName?: string; contactPhone?: string; siteUrl?: string } = {}
): Omit<CreativeData, 'logo' | 'photos'> => {
  const units = (property.floorPlanUnits || []).map((u: any) => ({
    bhk: String(u.bedrooms || '').trim(),
    size: String(u.size || '').replace(/[^\d]/g, ''),
    price: String(u.price || '').replace(/[^\d]/g, ''),
    facing: String(u.unitFacing || '').trim()
  }));
  const bhks = [...new Set(units.map((u: any) => u.bhk).filter(Boolean))];
  const priceText = formatPrice(property.totalBudget) || formatPrice(property.squareFeetPrice && `${property.squareFeetPrice}`) || '';
  return {
    projectName: String(property.projectName || property.societyName || 'New Project').trim(),
    locality: String(property.locality || '').trim(),
    city: String(property.city || '').trim(),
    priceText: priceText ? (property.totalBudget ? `${priceText}*` : `${priceText}/Sq Ft`) : '',
    bhkText: bhks.length ? bhks.join(', ') : '',
    highlights: splitList(property.projectHighlights),
    localityHighlights: splitList(property.localityHighlights),
    units,
    offer: '',
    contactName: opts.contactName || '',
    contactPhone: opts.contactPhone || '',
    siteUrl: opts.siteUrl || 'www.homefeet.in',
    theme: opts.theme || 'teal'
  };
};
