// Banner & Brochure design engine — a layer-based renderer.
// A *template* is a list of pages; each page is a background + ordered layers
// positioned in fractions (0..1) of the page, so one layout scales to every
// banner size and to A4. Layers bind to a project's data (name/price/…), hold
// static text, draw the logo/photos, a unit table, a gallery grid, or a shape
// (scrim / pill). The same engine renders live previews, drag editing, exported
// PNGs and brochure PDF pages. No server, no AI, no external dependency.

// ---------- themes ----------
export type ThemeColors = { bg: string; accent: string; onAccent: string; text: string; sub: string; chip: string; chipText: string };

export const THEMES: Record<string, ThemeColors> = {
  teal:        { bg: '#0f172a', accent: '#0AA6A6', onAccent: '#ffffff', text: '#ffffff', sub: '#d8e3e3', chip: '#0AA6A6', chipText: '#ffffff' },
  darkGold:    { bg: '#0b0b0f', accent: '#e2b857', onAccent: '#1a1a1a', text: '#ffffff', sub: '#d6d6da', chip: '#e2b857', chipText: '#1a1a1a' },
  royalBlue:   { bg: '#0b1f3a', accent: '#2f6df6', onAccent: '#ffffff', text: '#ffffff', sub: '#cfe0ff', chip: '#2f6df6', chipText: '#ffffff' },
  emerald:     { bg: '#06281f', accent: '#10b981', onAccent: '#04221a', text: '#ffffff', sub: '#c8f3e3', chip: '#10b981', chipText: '#04221a' },
  sunset:      { bg: '#2a0f1f', accent: '#f97316', onAccent: '#1a1206', text: '#ffffff', sub: '#ffd9c2', chip: '#f97316', chipText: '#1a1206' },
  magenta:     { bg: '#1b0b1f', accent: '#db2777', onAccent: '#ffffff', text: '#ffffff', sub: '#ffd2e7', chip: '#db2777', chipText: '#ffffff' },
  crimson:     { bg: '#1f0a0a', accent: '#dc2626', onAccent: '#ffffff', text: '#ffffff', sub: '#ffd4d4', chip: '#dc2626', chipText: '#ffffff' },
  indigo:      { bg: '#140f2e', accent: '#6366f1', onAccent: '#ffffff', text: '#ffffff', sub: '#d7d9ff', chip: '#6366f1', chipText: '#ffffff' },
  forest:      { bg: '#0c1f14', accent: '#16a34a', onAccent: '#ffffff', text: '#ffffff', sub: '#c9eccf', chip: '#16a34a', chipText: '#ffffff' },
  ocean:       { bg: '#07202a', accent: '#0891b2', onAccent: '#ffffff', text: '#ffffff', sub: '#c4ecf6', chip: '#0891b2', chipText: '#ffffff' },
  plum:        { bg: '#1a1028', accent: '#9333ea', onAccent: '#ffffff', text: '#ffffff', sub: '#e6d2ff', chip: '#9333ea', chipText: '#ffffff' },
  charcoal:    { bg: '#141414', accent: '#caa14a', onAccent: '#141414', text: '#ffffff', sub: '#d4d4d4', chip: '#caa14a', chipText: '#141414' },
  slate:       { bg: '#0f172a', accent: '#64748b', onAccent: '#ffffff', text: '#ffffff', sub: '#cbd5e1', chip: '#334155', chipText: '#ffffff' },
  light:       { bg: '#f1f5f9', accent: '#0AA6A6', onAccent: '#ffffff', text: '#0f172a', sub: '#475569', chip: '#0AA6A6', chipText: '#ffffff' },
  mint:        { bg: '#ecfdf5', accent: '#059669', onAccent: '#ffffff', text: '#064e3b', sub: '#047857', chip: '#059669', chipText: '#ffffff' },
  cream:       { bg: '#faf7f0', accent: '#b45309', onAccent: '#ffffff', text: '#1c1917', sub: '#57534e', chip: '#b45309', chipText: '#ffffff' }
};
export type ThemeKey = keyof typeof THEMES;
export const DEFAULT_THEME: ThemeKey = 'teal';

// Pick white or near-black for best contrast on a hex colour.
const contrastInk = (hex: string): string => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex); if (!m) return '#ffffff';
  const n = parseInt(m[1], 16); const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#111111' : '#ffffff';
};

// Build a ThemeColors palette sampled from a reference image, so a banner started
// from a reference inherits its colours. Finds the most vivid hue for the accent
// and decides a light/dark base from the image's average brightness.
export const extractPalette = (img: HTMLImageElement): ThemeColors | null => {
  try {
    if (!img || !img.naturalWidth) return null;
    const n = 48; const c = document.createElement('canvas'); c.width = n; c.height = n;
    const ctx = c.getContext('2d'); if (!ctx) return null;
    ctx.drawImage(img, 0, 0, n, n);
    const data = ctx.getImageData(0, 0, n, n).data;
    let best = { score: -1, r: 10, g: 166, b: 166 }; let sumL = 0, count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a < 128) continue;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sumL += lum; count++;
      const score = sat * (max / 255) * (1 - Math.abs(lum - 150) / 255); // vivid, not too dark/light
      if (score > best.score) best = { score, r, g, b };
    }
    const avgL = count ? sumL / count : 128;
    const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
    const accent = hex(best.r, best.g, best.b);
    const light = avgL > 140; // light reference -> light base
    const onAccent = contrastInk(accent);
    return light
      ? { bg: '#f5f7fa', accent, onAccent, text: '#111827', sub: '#4b5563', chip: accent, chipText: onAccent }
      : { bg: hex(best.r * 0.18, best.g * 0.18, best.b * 0.18), accent, onAccent, text: '#ffffff', sub: '#e5e7eb', chip: accent, chipText: onAccent };
  } catch { return null; }
};

// A layer colour is a hex (#...), an rgba(...) string, or a theme token.
const THEME_TOKENS = ['bg', 'accent', 'onAccent', 'text', 'sub', 'chip', 'chipText'] as const;
export type ColorRef = string;
const resolveColor = (ref: ColorRef | undefined, theme: ThemeColors, fallback = ''): string => {
  if (!ref) return fallback;
  if ((THEME_TOKENS as readonly string[]).includes(ref)) return (theme as any)[ref];
  return ref;
};

// ---------- template model ----------
export type TemplateKind = 'banner' | 'brochure';
export type LayerType = 'field' | 'text' | 'shape' | 'logo' | 'photo' | 'unitsTable' | 'photoGrid' | 'qr';
export type QrBind = 'location' | 'details' | 'site' | 'custom';
export type ShapeStyle = 'rect' | 'pill' | 'parallelogram' | 'trapezoid' | 'ribbon' | 'tag' | 'chevron';
export type FieldBind = 'projectName' | 'locality' | 'city' | 'price' | 'bhk' | 'highlights' | 'offer' | 'contact';

export type Layer = {
  id: string;
  type: LayerType;
  label?: string;          // shown in the editor layer list
  bind?: FieldBind;        // for type 'field'
  text?: string;           // for type 'text' (static)
  photoIndex?: number;     // for type 'photo'
  x: number; y: number; w: number; h: number; // fractions 0..1 of the page
  align?: 'left' | 'center' | 'right';
  color?: ColorRef;        // text colour / shape fill (type 'shape')
  fill?: ColorRef;         // pill/scrim behind text (optional)
  fillOpacity?: number;    // 0..1 (shape fill or text pill)
  fontScale?: number;      // font px = fontScale * (min(W,H)/100)
  bold?: boolean;
  italic?: boolean;
  font?: string;           // font family key (see FONT_FAMILIES)
  radius?: number;         // corner radius in page-units (min(W,H)/100)
  gradient?: boolean;      // shape: top-transparent -> colour gradient (scrim)
  mask?: 'rect' | 'circle';// photo: clip shape (circle = masked round tile)
  ringColor?: ColorRef;    // photo: coloured ring around a masked tile
  shapeStyle?: ShapeStyle; // shape/badge outline (rect, pill, parallelogram, ribbon, tag, chevron, trapezoid)
  skew?: number;           // 0..1 taper/slant amount for parallelogram & trapezoid
  qrBind?: QrBind;         // qr: what the code encodes (location/details/site/custom)
  hidden?: boolean;
  z?: number;
};

export type PageBackground = { type: 'photo' | 'image' | 'solid' | 'gradient'; fileId?: string; url?: string; colors?: string[]; scale?: number; offsetX?: number; offsetY?: number };
export type TemplatePage = { w: number; h: number; background: PageBackground; layers: Layer[] };
export type CreativeTemplate = {
  id: string;
  kind: TemplateKind;
  name: string;
  category?: string;
  theme: string;
  customTheme?: ThemeColors; // palette captured from a reference (overrides `theme`)
  pages: TemplatePage[];
  source?: 'builtin' | 'admin';
};

// Resolved project data a template binds to.
export type CreativeData = {
  projectName: string; locality: string; city: string; priceText: string; bhkText: string;
  highlights: string[]; localityHighlights: string[];
  units: { bhk: string; size: string; price: string; facing: string }[];
  offer: string; contactName: string; contactPhone: string; siteUrl: string;
  locationUrl: string; detailsUrl: string;
};
// Images the renderer needs (loaded by the caller, revoked by the caller).
export type CreativeImages = { logo: HTMLImageElement | null; photos: HTMLImageElement[]; background: HTMLImageElement | null; qr?: Record<string, HTMLImageElement | null>; custom?: Record<string, HTMLImageElement | null> };

// QR codes are rendered from a free image service (user-approved); the data they
// encode comes from the project (location map / public details page / website).
export const QR_BINDS: { key: QrBind; label: string }[] = [
  { key: 'location', label: 'Location map' }, { key: 'details', label: 'Project details' },
  { key: 'site', label: 'Website' }, { key: 'custom', label: 'Custom link' }
];
export const qrDataFor = (l: Layer, data: CreativeData): string => {
  if (l.qrBind === 'details') return data.detailsUrl || '';
  if (l.qrBind === 'site') return `https://${String(data.siteUrl || 'www.homefeet.in').replace(/^https?:\/\//, '')}`;
  if (l.qrBind === 'custom') return String(l.text || '').trim();
  return data.locationUrl || '';
};
export const qrImageUrl = (dataStr: string, size = 360): string =>
  `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=1&data=${encodeURIComponent(dataStr)}`;

// ---------- banner sizes ----------
export const BANNER_SIZES = [
  { key: 'square', label: 'Instagram / FB Square', w: 1080, h: 1080 },
  { key: 'story', label: 'Story / Reel / Status', w: 1080, h: 1920 },
  { key: 'landscape', label: 'Landscape (FB / Web)', w: 1200, h: 628 },
  { key: 'poster', label: 'A4 Poster / Print', w: 1240, h: 1754 }
] as const;
export type BannerSizeKey = typeof BANNER_SIZES[number]['key'];
export const BROCHURE_PAGE = { w: 1240, h: 1754 };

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
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode().catch(() => {});
    return { img, revoke: () => {} };
  }
};

// ---------- logo maker ----------
// For projects (especially new ones) that don't have a logo yet, generate a
// simple monogram / wordmark logo on a transparent canvas so it composites
// cleanly over a photo. Returns a decoded <img> ready to use as images.logo.
export type LogoStyle = 'circle' | 'rounded' | 'square' | 'wordmark';
export const LOGO_STYLES: { key: LogoStyle; label: string }[] = [
  { key: 'circle', label: 'Circle' }, { key: 'rounded', label: 'Rounded' },
  { key: 'square', label: 'Square' }, { key: 'wordmark', label: 'Wordmark' }
];
export const logoInitials = (name: string): string => {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'HF';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
};
export const generateLogo = async (opts: { text: string; style?: LogoStyle; bg?: string; fg?: string }): Promise<HTMLImageElement> => {
  const style = opts.style || 'circle';
  const bg = opts.bg || '#0AA6A6';
  const fg = opts.fg || '#ffffff';
  const name = String(opts.text || '').trim() || 'New Project';
  const S = 600;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

  if (style === 'wordmark') {
    const words = name.split(/\s+/).filter(Boolean).slice(0, 3);
    const line = words.join(' ');
    c.width = 1000; c.height = 360;
    const pad = 40; let fs = 150;
    ctx.font = `800 ${fs}px Georgia, serif`;
    while (ctx.measureText(line).width > c.width - pad * 2 && fs > 40) { fs -= 6; ctx.font = `800 ${fs}px Georgia, serif`; }
    ctx.fillStyle = bg;
    roundRect(ctx, pad, c.height / 2 - fs * 0.78, c.width - pad * 2, fs * 1.56, fs * 0.28); ctx.fill();
    ctx.fillStyle = fg; ctx.font = `800 ${fs}px Georgia, serif`;
    ctx.fillText(line, c.width / 2, c.height / 2 + fs * 0.03);
    const img = new Image(); img.src = c.toDataURL('image/png'); await img.decode().catch(() => {}); return img;
  }

  c.width = S; c.height = S;
  const m = S / 2, r = S * 0.44;
  ctx.fillStyle = bg;
  if (style === 'circle') { ctx.beginPath(); ctx.arc(m, m, r, 0, Math.PI * 2); ctx.fill(); }
  else { roundRect(ctx, m - r, m - r, r * 2, r * 2, style === 'rounded' ? r * 0.3 : r * 0.04); ctx.fill(); }
  const initials = logoInitials(name);
  ctx.fillStyle = fg;
  ctx.font = `800 ${initials.length > 1 ? S * 0.34 : S * 0.44}px Georgia, serif`;
  ctx.fillText(initials, m, m + S * 0.02);
  const img = new Image(); img.src = c.toDataURL('image/png'); await img.decode().catch(() => {}); return img;
};

// ---------- drawing helpers ----------
const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
};

// Styles offered in the editor (label + key) for panels and badges.
export const SHAPE_STYLES: { key: ShapeStyle; label: string }[] = [
  { key: 'rect', label: 'Rounded' },
  { key: 'pill', label: 'Pill' },
  { key: 'parallelogram', label: 'Slant' },
  { key: 'trapezoid', label: 'Taper' },
  { key: 'ribbon', label: 'Ribbon' },
  { key: 'tag', label: 'Tag' },
  { key: 'chevron', label: 'Arrow' }
];

// Build a shape outline as a path on ctx (does not fill). `skew` (0..1) controls how
// much the slant/taper styles lean or narrow; `r` is the corner radius for rect/pill.
const shapePath = (
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  style: ShapeStyle | undefined, r: number, skew?: number
) => {
  const s = Math.max(0, Math.min(1, skew ?? 0.25));
  const off = s * Math.min(w * 0.5, h * 1.5); // horizontal lean/inset
  const notch = Math.min(h * 0.5, w * 0.15);   // ribbon/arrow point depth
  const P = (px: number, py: number, first?: boolean) => (first ? ctx.moveTo(px, py) : ctx.lineTo(px, py));
  switch (style) {
    case 'pill':
      roundRect(ctx, x, y, w, h, h / 2); return;
    case 'parallelogram':
      ctx.beginPath(); P(x + off, y, true); P(x + w, y); P(x + w - off, y + h); P(x, y + h); ctx.closePath(); return;
    case 'trapezoid':
      ctx.beginPath(); P(x + off, y, true); P(x + w - off, y); P(x + w, y + h); P(x, y + h); ctx.closePath(); return;
    case 'ribbon':
      ctx.beginPath(); P(x, y, true); P(x + w, y); P(x + w - notch, y + h / 2); P(x + w, y + h); P(x, y + h); P(x + notch, y + h / 2); ctx.closePath(); return;
    case 'tag':
      ctx.beginPath(); P(x + notch, y, true); P(x + w, y); P(x + w, y + h); P(x + notch, y + h); P(x, y + h / 2); ctx.closePath(); return;
    case 'chevron':
      ctx.beginPath(); P(x, y, true); P(x + w - notch, y); P(x + w, y + h / 2); P(x + w - notch, y + h); P(x, y + h); P(x + notch, y + h / 2); ctx.closePath(); return;
    default:
      roundRect(ctx, x, y, w, h, r); return;
  }
};

const drawCover = (
  ctx: CanvasRenderingContext2D, img: HTMLImageElement | null, x: number, y: number, w: number, h: number,
  opts?: { scale?: number; ox?: number; oy?: number }
) => {
  if (!img || !img.naturalWidth) { ctx.fillStyle = '#1f2937'; ctx.fillRect(x, y, w, h); return; }
  const scale = Math.max(1, opts?.scale ?? 1); // >=1 zooms in (crops tighter)
  const ir = img.naturalWidth / img.naturalHeight;
  const br = w / h;
  let sw = img.naturalWidth, sh = img.naturalHeight;
  if (ir > br) sw = img.naturalHeight * br; else sh = img.naturalWidth / br;
  sw /= scale; sh /= scale;
  // Centre, then pan within the leftover source margin (ox/oy in -1..1).
  const sx = Math.max(0, Math.min(img.naturalWidth - sw, (img.naturalWidth - sw) / 2 * (1 + (opts?.ox ?? 0))));
  const sy = Math.max(0, Math.min(img.naturalHeight - sh, (img.naturalHeight - sh) / 2 * (1 + (opts?.oy ?? 0))));
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
};

// Font families. Web-safe ones (no `web`) always render; the `web` ones are Google
// Fonts loaded on demand (ensureFont / ensureFontsFor) before drawing so canvas
// exports match the preview. `cat` groups them in the picker (Photoshop-like list).
export type FontFamily = { key: string; label: string; stack: string; web?: string; cat: string };
export const FONT_FAMILIES: FontFamily[] = [
  // Basic (web-safe, always available)
  { key: 'sans', label: 'Sans', stack: 'Arial, sans-serif', cat: 'Basic' },
  { key: 'serif', label: 'Serif', stack: 'Georgia, serif', cat: 'Basic' },
  { key: 'slab', label: 'Times', stack: '"Times New Roman", serif', cat: 'Basic' },
  { key: 'rounded', label: 'Rounded', stack: '"Trebuchet MS", "Segoe UI", sans-serif', cat: 'Basic' },
  { key: 'wide', label: 'Wide', stack: 'Verdana, Geneva, sans-serif', cat: 'Basic' },
  { key: 'impact', label: 'Impact', stack: 'Impact, "Arial Black", sans-serif', cat: 'Basic' },
  { key: 'mono', label: 'Mono', stack: '"Courier New", monospace', cat: 'Basic' },
  { key: 'brush', label: 'Brush', stack: '"Brush Script MT", "Segoe Script", cursive', cat: 'Basic' },
  // Sans serif
  { key: 'poppins', label: 'Poppins', stack: '"Poppins", sans-serif', web: 'Poppins:wght@400;600;700', cat: 'Sans serif' },
  { key: 'montserrat', label: 'Montserrat', stack: '"Montserrat", sans-serif', web: 'Montserrat:wght@400;600;700', cat: 'Sans serif' },
  { key: 'roboto', label: 'Roboto', stack: '"Roboto", sans-serif', web: 'Roboto:wght@400;700', cat: 'Sans serif' },
  { key: 'opensans', label: 'Open Sans', stack: '"Open Sans", sans-serif', web: 'Open+Sans:wght@400;700', cat: 'Sans serif' },
  { key: 'lato', label: 'Lato', stack: '"Lato", sans-serif', web: 'Lato:wght@400;700', cat: 'Sans serif' },
  { key: 'inter', label: 'Inter', stack: '"Inter", sans-serif', web: 'Inter:wght@400;700', cat: 'Sans serif' },
  { key: 'raleway', label: 'Raleway', stack: '"Raleway", sans-serif', web: 'Raleway:wght@400;700', cat: 'Sans serif' },
  { key: 'nunito', label: 'Nunito', stack: '"Nunito", sans-serif', web: 'Nunito:wght@400;700', cat: 'Sans serif' },
  { key: 'worksans', label: 'Work Sans', stack: '"Work Sans", sans-serif', web: 'Work+Sans:wght@400;700', cat: 'Sans serif' },
  { key: 'rubik', label: 'Rubik', stack: '"Rubik", sans-serif', web: 'Rubik:wght@400;700', cat: 'Sans serif' },
  { key: 'kanit', label: 'Kanit', stack: '"Kanit", sans-serif', web: 'Kanit:wght@400;700', cat: 'Sans serif' },
  { key: 'barlow', label: 'Barlow', stack: '"Barlow", sans-serif', web: 'Barlow:wght@400;700', cat: 'Sans serif' },
  { key: 'josefin', label: 'Josefin Sans', stack: '"Josefin Sans", sans-serif', web: 'Josefin+Sans:wght@400;700', cat: 'Sans serif' },
  { key: 'quicksand', label: 'Quicksand', stack: '"Quicksand", sans-serif', web: 'Quicksand:wght@400;700', cat: 'Sans serif' },
  { key: 'archivo', label: 'Archivo', stack: '"Archivo", sans-serif', web: 'Archivo:wght@400;700', cat: 'Sans serif' },
  // Headline / condensed
  { key: 'oswald', label: 'Oswald', stack: '"Oswald", sans-serif', web: 'Oswald:wght@400;600;700', cat: 'Headline' },
  { key: 'bebas', label: 'Bebas Neue', stack: '"Bebas Neue", sans-serif', web: 'Bebas+Neue', cat: 'Headline' },
  { key: 'anton', label: 'Anton', stack: '"Anton", sans-serif', web: 'Anton', cat: 'Headline' },
  { key: 'teko', label: 'Teko', stack: '"Teko", sans-serif', web: 'Teko:wght@400;700', cat: 'Headline' },
  { key: 'fjalla', label: 'Fjalla One', stack: '"Fjalla One", sans-serif', web: 'Fjalla+One', cat: 'Headline' },
  { key: 'passion', label: 'Passion One', stack: '"Passion One", sans-serif', web: 'Passion+One:wght@400;700', cat: 'Headline' },
  // Serif
  { key: 'playfair', label: 'Playfair Display', stack: '"Playfair Display", serif', web: 'Playfair+Display:wght@400;700', cat: 'Serif' },
  { key: 'merriweather', label: 'Merriweather', stack: '"Merriweather", serif', web: 'Merriweather:wght@400;700', cat: 'Serif' },
  { key: 'lora', label: 'Lora', stack: '"Lora", serif', web: 'Lora:wght@400;700', cat: 'Serif' },
  { key: 'ptserif', label: 'PT Serif', stack: '"PT Serif", serif', web: 'PT+Serif:wght@400;700', cat: 'Serif' },
  { key: 'cormorant', label: 'Cormorant', stack: '"Cormorant Garamond", serif', web: 'Cormorant+Garamond:wght@400;700', cat: 'Serif' },
  { key: 'ebgaramond', label: 'EB Garamond', stack: '"EB Garamond", serif', web: 'EB+Garamond:wght@400;700', cat: 'Serif' },
  { key: 'baskerville', label: 'Libre Baskerville', stack: '"Libre Baskerville", serif', web: 'Libre+Baskerville:wght@400;700', cat: 'Serif' },
  { key: 'bitter', label: 'Bitter', stack: '"Bitter", serif', web: 'Bitter:wght@400;700', cat: 'Serif' },
  { key: 'cinzel', label: 'Cinzel', stack: '"Cinzel", serif', web: 'Cinzel:wght@400;700', cat: 'Serif' },
  // Display
  { key: 'abril', label: 'Abril Fatface', stack: '"Abril Fatface", serif', web: 'Abril+Fatface', cat: 'Display' },
  { key: 'alfaslab', label: 'Alfa Slab One', stack: '"Alfa Slab One", serif', web: 'Alfa+Slab+One', cat: 'Display' },
  { key: 'righteous', label: 'Righteous', stack: '"Righteous", sans-serif', web: 'Righteous', cat: 'Display' },
  { key: 'bungee', label: 'Bungee', stack: '"Bungee", sans-serif', web: 'Bungee', cat: 'Display' },
  { key: 'comfortaa', label: 'Comfortaa', stack: '"Comfortaa", sans-serif', web: 'Comfortaa:wght@400;700', cat: 'Display' },
  // Script / handwriting
  { key: 'pacifico', label: 'Pacifico', stack: '"Pacifico", cursive', web: 'Pacifico', cat: 'Script' },
  { key: 'lobster', label: 'Lobster', stack: '"Lobster", cursive', web: 'Lobster', cat: 'Script' },
  { key: 'dancing', label: 'Dancing Script', stack: '"Dancing Script", cursive', web: 'Dancing+Script:wght@400;700', cat: 'Script' },
  { key: 'greatvibes', label: 'Great Vibes', stack: '"Great Vibes", cursive', web: 'Great+Vibes', cat: 'Script' },
  { key: 'satisfy', label: 'Satisfy', stack: '"Satisfy", cursive', web: 'Satisfy', cat: 'Script' },
  { key: 'sacramento', label: 'Sacramento', stack: '"Sacramento", cursive', web: 'Sacramento', cat: 'Script' },
  { key: 'caveat', label: 'Caveat', stack: '"Caveat", cursive', web: 'Caveat:wght@400;700', cat: 'Script' },
  { key: 'parisienne', label: 'Parisienne', stack: '"Parisienne", cursive', web: 'Parisienne', cat: 'Script' },
  { key: 'allura', label: 'Allura', stack: '"Allura", cursive', web: 'Allura', cat: 'Script' },
  { key: 'yellowtail', label: 'Yellowtail', stack: '"Yellowtail", cursive', web: 'Yellowtail', cat: 'Script' },
  { key: 'marker', label: 'Permanent Marker', stack: '"Permanent Marker", cursive', web: 'Permanent+Marker', cat: 'Script' },
  { key: 'courgette', label: 'Courgette', stack: '"Courgette", cursive', web: 'Courgette', cat: 'Script' },
  { key: 'shadows', label: 'Shadows Into Light', stack: '"Shadows Into Light", cursive', web: 'Shadows+Into+Light', cat: 'Script' },
  // Mono
  { key: 'robotomono', label: 'Roboto Mono', stack: '"Roboto Mono", monospace', web: 'Roboto+Mono:wght@400;700', cat: 'Mono' }
];
const fontStack = (key?: string) => (FONT_FAMILIES.find((f) => f.key === key)?.stack) || 'Arial, sans-serif';

// Inject the Google Fonts stylesheet (all families, one request) once; the browser
// fetches each face lazily when used. ensureFont forces a specific face to load so
// a canvas draw/export uses it instead of a fallback.
let linkInjected = false;
const fontPromises = new Map<string, Promise<void>>();
const injectFontsLink = () => {
  if (linkInjected || typeof document === 'undefined') return;
  linkInjected = true;
  const web = FONT_FAMILIES.filter((f) => f.web);
  if (!web.length) return;
  const href = `https://fonts.googleapis.com/css2?${web.map((f) => `family=${f.web}`).join('&')}&display=swap`;
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = href; document.head.appendChild(link);
};
export const ensureFont = (key?: string): Promise<void> => {
  injectFontsLink();
  const f = FONT_FAMILIES.find((x) => x.key === key);
  const anyDoc = typeof document !== 'undefined' ? (document as any) : null;
  if (!f?.web || !anyDoc?.fonts?.load) return Promise.resolve();
  const name = f.stack.match(/"([^"]+)"/)?.[1]; if (!name) return Promise.resolve();
  if (!fontPromises.has(f.key)) {
    fontPromises.set(f.key, Promise.all([anyDoc.fonts.load(`400 24px "${name}"`), anyDoc.fonts.load(`700 24px "${name}"`)]).then(() => {}).catch(() => {}));
  }
  return fontPromises.get(f.key)!;
};
export const ensureFontsFor = (keys: (string | undefined)[]): Promise<void> =>
  Promise.all([...new Set(keys)].map(ensureFont)).then(() => {});
// Back-compat: inject the link (so selections render as faces fetch).
export const loadStudioFonts = async (): Promise<void> => { injectFontsLink(); };
const setFont = (ctx: CanvasRenderingContext2D, px: number, bold?: boolean, font?: string, italic?: boolean) => {
  ctx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${Math.max(6, Math.round(px))}px ${fontStack(font)}`;
};

const wrapLines = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] => {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !line) line = test;
    else { lines.push(line); line = word; if (lines.length === maxLines) break; }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && line && lines[lines.length - 1] !== line && !lines.includes(line)) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 1) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last}…`;
  }
  return lines;
};

// Text block inside a box, wrapped + aligned, with an optional pill behind it.
const drawTextBlock = (
  ctx: CanvasRenderingContext2D, text: string, bx: number, by: number, bw: number, bh: number,
  o: { px: number; bold?: boolean; italic?: boolean; font?: string; color: string; align: 'left' | 'center' | 'right'; fill?: string; fillOpacity?: number; radius: number; unit: number; shapeStyle?: ShapeStyle; skew?: number }
) => {
  if (!text) return;
  const pointy = o.fill && o.shapeStyle && o.shapeStyle !== 'rect' && o.shapeStyle !== 'pill';
  const padX = o.fill ? o.unit * (pointy ? 4.5 : 2.5) : 0;
  const maxLines = Math.max(1, Math.floor(bh / (o.px * 1.18)));
  setFont(ctx, o.px, o.bold, o.font, o.italic);
  const lines = wrapLines(ctx, text, bw - padX * 2, maxLines);
  const lineH = o.px * 1.18;
  const totalH = lines.length * lineH;
  if (o.fill) {
    const widest = Math.min(bw, Math.max(...lines.map((l) => ctx.measureText(l).width)) + padX * 2);
    const fx = o.align === 'center' ? bx + (bw - widest) / 2 : o.align === 'right' ? bx + bw - widest : bx;
    ctx.save();
    ctx.globalAlpha = o.fillOpacity ?? 1;
    ctx.fillStyle = o.fill;
    shapePath(ctx, fx, by + (bh - totalH) / 2 - o.unit, widest, totalH + o.unit * 2, o.shapeStyle, o.radius, o.skew);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = o.color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = o.align;
  const ax = o.align === 'center' ? bx + bw / 2 : o.align === 'right' ? bx + bw - padX : bx + padX;
  let y = by + (bh - totalH) / 2 + lineH / 2;
  for (const l of lines) { ctx.fillText(l, ax, y); y += lineH; }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
};

// Bulleted list inside a box (for highlights).
const drawBullets = (
  ctx: CanvasRenderingContext2D, items: string[], bx: number, by: number, bw: number, bh: number,
  o: { px: number; color: string; accent: string; unit: number }
) => {
  if (!items.length) return;
  setFont(ctx, o.px);
  const lineH = o.px * 1.5;
  const max = Math.max(1, Math.floor(bh / lineH));
  let y = by + lineH / 2;
  for (const it of items.slice(0, max)) {
    ctx.fillStyle = o.accent;
    ctx.beginPath(); ctx.arc(bx + o.unit * 1.2, y, o.unit * 1, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = o.color; ctx.textBaseline = 'middle';
    const line = wrapLines(ctx, it, bw - o.unit * 4, 1)[0] || it;
    ctx.fillText(line, bx + o.unit * 3.5, y);
    y += lineH;
  }
  ctx.textBaseline = 'alphabetic';
};

// ---------- field resolution ----------
const fieldText = (bind: FieldBind, d: CreativeData): string => {
  switch (bind) {
    case 'projectName': return d.projectName;
    case 'locality': return [d.locality, d.city].filter(Boolean).join(', ');
    case 'city': return d.city;
    case 'price': return d.priceText;
    case 'bhk': return d.bhkText;
    case 'offer': return d.offer;
    case 'contact': return [d.contactPhone ? `📞 ${d.contactPhone}` : '', d.contactName].filter(Boolean).join('  ·  ');
    default: return '';
  }
};

// ---------- page renderer ----------
export const drawPage = (
  ctx: CanvasRenderingContext2D, W: number, H: number,
  page: TemplatePage, data: CreativeData, theme: ThemeColors, images: CreativeImages
) => {
  const unit = Math.min(W, H) / 100;
  ctx.clearRect(0, 0, W, H);

  // Background.
  const bg = page.background || { type: 'solid' };
  const bgFit = { scale: bg.scale, ox: bg.offsetX, oy: bg.offsetY };
  if (bg.type === 'photo') drawCover(ctx, images.photos[0] || images.background, 0, 0, W, H, bgFit);
  else if (bg.type === 'image') drawCover(ctx, images.background, 0, 0, W, H, bgFit);
  else if (bg.type === 'gradient') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    const c = bg.colors && bg.colors.length ? bg.colors : [theme.bg, theme.accent];
    g.addColorStop(0, c[0]); g.addColorStop(1, c[1] || c[0]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else { ctx.fillStyle = (bg.colors && bg.colors[0]) || theme.bg; ctx.fillRect(0, 0, W, H); }

  const layers = [...(page.layers || [])].filter((l) => !l.hidden).sort((a, b) => (a.z || 0) - (b.z || 0));
  for (const l of layers) {
    const x = l.x * W, y = l.y * H, w = l.w * W, h = l.h * H;
    const radius = (l.radius ?? 2) * unit;

    if (l.type === 'shape') {
      ctx.save();
      ctx.globalAlpha = l.fillOpacity ?? 1;
      if (l.gradient) {
        const g = ctx.createLinearGradient(x, y, x, y + h);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, resolveColor(l.color, theme, 'rgba(0,0,0,0.82)'));
        ctx.fillStyle = g;
      } else ctx.fillStyle = resolveColor(l.color, theme, theme.accent);
      shapePath(ctx, x, y, w, h, l.shapeStyle, radius, l.skew); ctx.fill();
      ctx.restore();
      continue;
    }
    if (l.type === 'logo') {
      const logo = images.logo;
      if (logo && logo.naturalWidth) {
        const lw = Math.min(w, h * (logo.naturalWidth / logo.naturalHeight));
        const lh = lw / (logo.naturalWidth / logo.naturalHeight);
        if (l.fill) { ctx.save(); ctx.globalAlpha = l.fillOpacity ?? 0.92; ctx.fillStyle = resolveColor(l.fill, theme, '#ffffff'); roundRect(ctx, x - unit, y - unit, lw + unit * 2, lh + unit * 2, radius); ctx.fill(); ctx.restore(); }
        ctx.drawImage(logo, x, y, lw, lh);
      }
      continue;
    }
    if (l.type === 'photo') {
      // A custom image uploaded into this specific mask wins; else the project gallery photo.
      const pic = (l.id && images.custom?.[l.id]) || images.photos[l.photoIndex || 0];
      if (l.mask === 'circle') {
        const cx = x + w / 2, cy = y + h / 2, rad = Math.min(w, h) / 2;
        if (l.ringColor) { ctx.save(); ctx.fillStyle = resolveColor(l.ringColor, theme, theme.accent); ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
        const inset = l.ringColor ? unit * 1.2 : 0;
        ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, rad - inset, 0, Math.PI * 2); ctx.clip();
        drawCover(ctx, pic, cx - (rad - inset), cy - (rad - inset), (rad - inset) * 2, (rad - inset) * 2); ctx.restore();
      } else {
        ctx.save(); roundRect(ctx, x, y, w, h, radius); ctx.clip(); drawCover(ctx, pic, x, y, w, h); ctx.restore();
      }
      continue;
    }
    if (l.type === 'photoGrid') {
      const imgs = images.photos.slice(0, 6); const cols = 2; const rows = Math.ceil(imgs.length / cols) || 1;
      const gap = unit * 2; const cw = (w - gap * (cols - 1)) / cols; const ch = (h - gap * (rows - 1)) / rows;
      imgs.forEach((im, i) => { const gx = x + (i % cols) * (cw + gap); const gy = y + Math.floor(i / cols) * (ch + gap); ctx.save(); roundRect(ctx, gx, gy, cw, ch, unit * 1.2); ctx.clip(); drawCover(ctx, im, gx, gy, cw, ch); ctx.restore(); });
      continue;
    }
    if (l.type === 'unitsTable') { drawUnitsTable(ctx, x, y, w, h, data.units, theme, unit); continue; }
    if (l.type === 'qr') {
      // White backing so the code always scans, then the QR image centred.
      ctx.save(); ctx.fillStyle = '#ffffff'; roundRect(ctx, x, y, w, h, l.radius ? l.radius * unit : unit); ctx.fill(); ctx.restore();
      const img = images.qr?.[qrDataFor(l, data)];
      if (img && img.naturalWidth) {
        const s = Math.min(w, h) - unit * 1.4; const ix = x + (w - s) / 2, iy = y + (h - s) / 2;
        ctx.drawImage(img, ix, iy, s, s);
      }
      continue;
    }

    // text / field
    const color = resolveColor(l.color, theme, theme.text);
    const fill = l.fill ? resolveColor(l.fill, theme, theme.chip) : undefined;
    const align = l.align || 'left';
    const px = (l.fontScale || 5) * unit;
    if (l.type === 'field' && l.bind === 'highlights' && !(l.text && l.text.trim())) {
      drawBullets(ctx, data.highlights, x, y, w, h, { px, color, accent: theme.accent, unit });
    } else {
      // A field layer's own `text` (if set) overrides the bound project value, so any
      // field can be edited directly in the studio.
      const text = l.type === 'field' && l.bind ? (l.text && l.text.trim() ? l.text : fieldText(l.bind, data)) : (l.text || '');
      drawTextBlock(ctx, text, x, y, w, h, { px, bold: l.bold, italic: l.italic, font: l.font, color: fill && !l.fillOpacity ? (resolveColor('chipText', theme)) : color, align, fill, fillOpacity: l.fillOpacity, radius, unit, shapeStyle: l.shapeStyle, skew: l.skew });
    }
  }
};

const drawUnitsTable = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, units: CreativeData['units'], theme: ThemeColors, unit: number) => {
  const cols = [{ k: 'bhk', label: 'Type', w: 0.24 }, { k: 'size', label: 'Size (Sq Ft)', w: 0.26 }, { k: 'price', label: 'Price', w: 0.3 }, { k: 'facing', label: 'Facing', w: 0.2 }] as const;
  const rows = Math.min(units.length, Math.max(1, Math.floor(h / (unit * 7)) - 1));
  const rowH = unit * 7;
  ctx.fillStyle = theme.bg; roundRect(ctx, x, y, w, rowH, unit); ctx.fill();
  ctx.fillStyle = '#ffffff'; setFont(ctx, unit * 3.4, true); ctx.textBaseline = 'middle';
  let cx = x + unit * 2;
  for (const c of cols) { ctx.fillText(c.label, cx, y + rowH / 2); cx += w * c.w; }
  let ry = y + rowH + unit;
  setFont(ctx, unit * 3.4);
  const money = (v: string) => (v ? `₹${Number(v).toLocaleString('en-IN')}` : '—');
  units.slice(0, rows).forEach((row, i) => {
    if (i % 2 === 1) { ctx.fillStyle = 'rgba(148,163,184,0.18)'; roundRect(ctx, x, ry, w, rowH, unit * 0.6); ctx.fill(); }
    ctx.fillStyle = theme.text; cx = x + unit * 2;
    const vals = [row.bhk || '—', row.size || '—', money(row.price), row.facing || '—'];
    vals.forEach((v, ci) => { ctx.fillText(v, cx, ry + rowH / 2); cx += w * cols[ci].w; });
    ry += rowH + unit * 0.8;
  });
  ctx.textBaseline = 'alphabetic';
};

// ---------- hit testing (for the editor) ----------
export const layerPixelBox = (layer: Layer, W: number, H: number) => ({ x: layer.x * W, y: layer.y * H, w: layer.w * W, h: layer.h * H });
export const hitTestLayer = (page: TemplatePage, px: number, py: number, W: number, H: number): Layer | null => {
  // Topmost-first: text/badges on top of a panel are picked before the panel, but
  // clicking the panel's empty area selects it so it can be dragged like anything else.
  const layers = [...(page.layers || [])].filter((l) => !l.hidden).sort((a, b) => (b.z || 0) - (a.z || 0));
  for (const l of layers) { const b = layerPixelBox(l, W, H); if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return l; }
  return null;
};

// ---------- PDF assembly (no dependency) ----------
type JpegPage = { bytes: Uint8Array; w: number; h: number };
export const buildPdfFromJpegs = (pages: JpegPage[]): Uint8Array => {
  const PW = 595, PH = 842;
  const enc = (s: string) => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff; return a; };
  const chunks: Uint8Array[] = [];
  let len = 0;
  const offsets: number[] = [];
  const push = (u: Uint8Array) => { chunks.push(u); len += u.length; };
  const str = (s: string) => push(enc(s));
  const startObj = (num: number) => { offsets[num] = len; str(`${num} 0 obj\n`); };
  const endObj = () => str('endobj\n');
  str('%PDF-1.3\n');
  push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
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

export const canvasToPngBlob = (c: HTMLCanvasElement): Promise<Blob | null> => new Promise((res) => c.toBlob(res, 'image/png'));
export const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

// ---------- derive CreativeData from a listing ----------
const splitList = (v: string): string[] => String(v || '').split(/[\n,;•]+/).map((s) => s.trim()).filter(Boolean);
const formatPrice = (price: unknown): string => {
  const num = parseInt(String(price ?? '').replace(/[^\d]/g, ''), 10);
  if (!num) return '';
  if (num >= 10000000) return `₹${(num / 10000000).toFixed(2).replace(/\.00$/, '')} Cr`;
  if (num >= 100000) return `₹${(num / 100000).toFixed(2).replace(/\.00$/, '')} L`;
  return `₹${num.toLocaleString('en-IN')}`;
};

export const buildCreativeData = (
  property: any,
  opts: { contactName?: string; contactPhone?: string; siteUrl?: string } = {}
): CreativeData => {
  const units = (property.floorPlanUnits || []).map((u: any) => ({
    bhk: String(u.bedrooms || '').trim(),
    size: String(u.size || '').replace(/[^\d]/g, ''),
    price: String(u.price || '').replace(/[^\d]/g, ''),
    facing: String(u.unitFacing || '').trim()
  }));
  const bhks = [...new Set(units.map((u: any) => u.bhk).filter(Boolean))];
  const priceText = formatPrice(property.totalBudget) || (property.squareFeetPrice ? formatPrice(`${property.squareFeetPrice}`) : '');
  const id = property._id || property.id || '';
  const coords = String(property.coordinates || '').trim();
  const addr = [property.locality, property.city].filter(Boolean).join(', ');
  const locationUrl = /^-?\d/.test(coords) && coords.includes(',')
    ? `https://www.google.com/maps?q=${encodeURIComponent(coords)}`
    : (property.mapLink ? String(property.mapLink) : (addr ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}` : ''));
  const detailsUrl = id ? `https://www.homefeet.in/share/property/${id}` : 'https://www.homefeet.in';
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
    locationUrl, detailsUrl
  };
};

// Sample data so the admin builder (and empty previews) show something real.
export const SAMPLE_DATA: CreativeData = {
  projectName: 'Skyline Residences', locality: 'Gachibowli', city: 'Hyderabad',
  priceText: '₹1.25 Cr*', bhkText: '2, 3 BHK',
  highlights: ['Clubhouse & gym', 'Kids play area', '24×7 security', 'Rooftop infinity pool'],
  localityHighlights: ['5 min to ORR', 'Close to IT parks', 'Top schools nearby'],
  units: [
    { bhk: '2 BHK', size: '1180', price: '9500000', facing: 'East' },
    { bhk: '3 BHK', size: '1650', price: '13500000', facing: 'West' }
  ],
  offer: 'Pre-launch offer', contactName: 'Sales Team', contactPhone: '90140 11885', siteUrl: 'www.homefeet.in',
  locationUrl: 'https://www.google.com/maps/search/?api=1&query=Gachibowli%2C+Hyderabad', detailsUrl: 'https://www.homefeet.in'
};
