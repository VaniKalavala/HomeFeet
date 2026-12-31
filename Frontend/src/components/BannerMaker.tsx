// Banner & Brochure studio — builders/owners pick a template (built-in or admin),
// then design freely: drag/restyle every element, swap the background behind the
// text, and choose from many themes. Making & previewing is free; downloading is
// free once per plan period for subscribers, else charged to the HomeFeet balance,
// or paid upfront for builders with no plan (see creativePay.ts).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, Download, Megaphone, Palette, Check, ChevronLeft } from 'lucide-react';
import { API_BASE, API_ORIGIN } from '../lib/api';
import {
  drawPage, loadImage, jpegPagesToPdf, canvasToPngBlob, downloadBlob, buildCreativeData, ensureFontsFor,
  generateLogo, LOGO_STYLES, BANNER_SIZES, BROCHURE_PAGE, THEMES, extractPalette,
  type BannerSizeKey, type CreativeTemplate, type TemplatePage, type CreativeData, type CreativeImages, type LoadedImage, type LogoStyle, type ThemeColors
} from '../lib/creatives';
import { builtinTemplates, mergeTemplates, cloneTemplate, THEME_LIST, REFERENCE_TEMPLATE_ID } from '../lib/creativeTemplates';
import CreativeEditor from './CreativeEditor';
import { useQrImages } from '../lib/useQrImages';
import {
  fetchCreativePrices, fetchCreativePlan, authorizeCreativeDownload, creativePriceLabel, payForGeneration,
  type CreativeKind, type CreativePlan, type CreativePrices
} from '../lib/creativePay';

const absUrl = (u: string) => (!u ? '' : /^https?:/i.test(u) ? u : `${API_ORIGIN}${u}`);
const slugify = (s: string) => String(s || 'project').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';

const api = async (path: string): Promise<any> => {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API_BASE}/ads${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return res.ok ? res.json().catch(() => ({})) : {};
};

// A small live-rendered thumbnail of a template's first page.
function ThumbCanvas({ template, data, images }: { template: CreativeTemplate; data: CreativeData; images: CreativeImages }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const p = template.pages[0];
    const ratio = p.w / p.h;
    const w = 240, h = Math.round(w / ratio);
    c.width = w; c.height = h;
    try { drawPage(c.getContext('2d')!, w, h, p, data, template.customTheme || THEMES[template.theme] || THEMES.teal, images); } catch { /* ignore */ }
  }, [template, data, images]);
  return <canvas ref={ref} className="h-auto w-full rounded" />;
}

// Auto-save key for an in-progress design, so a page reload doesn't lose it.
// The layout/text/badges/shapes/fonts/theme are restored; uploaded elevation/mask
// images (object URLs) can't survive a reload and fall back to the project photos.
const DRAFT_KEY = 'homefeet.banner.draft.v1';

export default function BannerMaker({ properties }: { properties: any[] }) {
  const listings = useMemo(() => (properties || []).filter((p) => p && (p.projectName || p.societyName)), [properties]);

  const [selectedId, setSelectedId] = useState('');
  const selected = useMemo(() => listings.find((p) => String(p._id || p.id) === selectedId) || null, [listings, selectedId]);
  const restoringRef = useRef(false); // true while re-applying a saved draft (don't reset working)

  // project images
  const loadedRef = useRef<LoadedImage[]>([]);
  const bgCache = useRef<Map<string, LoadedImage>>(new Map());
  const customRef = useRef<Record<string, LoadedImage>>({});
  const [photos, setPhotos] = useState<HTMLImageElement[]>([]);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [bgImg, setBgImg] = useState<HTMLImageElement | null>(null);
  const [customImgs, setCustomImgs] = useState<Record<string, HTMLImageElement | null>>({});
  const [imgVersion, setImgVersion] = useState(0);

  // Logo source: the saved company logo, an uploaded file, or a generated monogram.
  const [logoSource, setLogoSource] = useState<'saved' | 'upload' | 'made' | 'none'>('none');
  const [logoText, setLogoText] = useState('');
  const [logoStyle, setLogoStyle] = useState<LogoStyle>('circle');
  const [logoBg, setLogoBg] = useState('#0AA6A6');
  const [logoFg, setLogoFg] = useState('#ffffff');
  const [showLogoMaker, setShowLogoMaker] = useState(false);
  const uploadedLogoRef = useRef<LoadedImage | null>(null);
  const logoFileRef = useRef<HTMLInputElement>(null);
  const savedLogoRef = useRef<HTMLImageElement | null>(null); // the company logo from the project, if any

  // editable project-level fields
  const [name, setName] = useState('');
  const [priceText, setPriceText] = useState('');
  const [offer, setOffer] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactName, setContactName] = useState('');

  const [kind, setKind] = useState<'banner' | 'brochure'>('banner');
  const [adminTemplates, setAdminTemplates] = useState<CreativeTemplate[]>([]);
  const [references, setReferences] = useState<Array<{ id: string; kind: string; title?: string; note?: string; url: string }>>([]);
  const [refView, setRefView] = useState<{ title?: string; note?: string; url: string } | null>(null);
  const [guideRef, setGuideRef] = useState<{ url: string; title?: string } | null>(null); // reference image to match while editing
  const [showGuide, setShowGuide] = useState(true);

  // An elevation / main image the builder uploads for this banner (used as the
  // first project photo, so the reference-style template's Elevation shows it).
  const [elevation, setElevation] = useState<HTMLImageElement | null>(null);
  const elevationRef = useRef<LoadedImage | null>(null);
  const elevationFileRef = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState<CreativeTemplate | null>(null); // the template being edited (a clone)
  const [sizeKey, setSizeKey] = useState<BannerSizeKey>('square');
  const [pageIdx, setPageIdx] = useState(0);
  // When a banner is started from a reference, design it at the reference's exact
  // dimensions. `refSize` holds those dims; `customSize` is the active override
  // (equals refSize while the Reference size tab is chosen, null for a stock size).
  const [refSize, setRefSize] = useState<{ w: number; h: number } | null>(null);
  const [customSize, setCustomSize] = useState<{ w: number; h: number } | null>(null);

  const [plan, setPlan] = useState<CreativePlan | null>(null);
  const [prices, setPrices] = useState<CreativePrices | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  const data: CreativeData = useMemo(() => {
    const base = selected ? buildCreativeData(selected, { contactName, contactPhone }) : buildCreativeData({});
    return { ...base, projectName: name || base.projectName, priceText, offer: offer.trim(), contactPhone, contactName };
  }, [selected, name, priceText, offer, contactPhone, contactName]);

  const galleryTemplates = useMemo(
    () => mergeTemplates(builtinTemplates(kind), adminTemplates.filter((t) => t.kind === kind)),
    [kind, adminTemplates]
  );

  useEffect(() => {
    fetchCreativePrices().then(setPrices).catch(() => {}); refreshPlan();
    api('/creative-templates').then((d) => setAdminTemplates(Array.isArray(d.templates) ? d.templates : [])).catch(() => {});
    api('/creative-references').then((d) => setReferences(Array.isArray(d.references) ? d.references : [])).catch(() => {});
  }, []);
  const refreshPlan = async () => { try { setPlan(await fetchCreativePlan('banner')); } catch { setPlan(null); } };

  // Restore an in-progress design saved before a reload (runs once on mount).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (!d || !d.working) return;
      setKind(d.kind === 'brochure' ? 'brochure' : 'banner');
      setSizeKey(d.sizeKey || 'square'); setPageIdx(d.pageIdx || 0);
      setName(d.name || ''); setPriceText(d.priceText || ''); setOffer(d.offer || '');
      setContactName(d.contactName || ''); setContactPhone(d.contactPhone || '');
      setGuideRef(d.guideRef || null); setShowGuide(true);
      setRefSize(d.refSize || null); setCustomSize(d.customSize || null);
      setWorking(d.working);
      if (d.projectId) { restoringRef.current = true; setSelectedId(d.projectId); }
    } catch { /* ignore a corrupt draft */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist the in-progress design so a reload keeps it; overwritten when a new
  // template is started (that is "starting a new banner"), so the latest wins.
  useEffect(() => {
    if (!working || restoringRef.current) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        projectId: selectedId, kind, sizeKey, pageIdx, working,
        name, priceText, offer, contactName, contactPhone, guideRef, refSize, customSize
      }));
    } catch { /* storage full / unavailable — ignore */ }
  }, [working, selectedId, kind, sizeKey, pageIdx, name, priceText, offer, contactName, contactPhone, guideRef, refSize, customSize]);

  // Load the project's photos + logo when the project changes.
  useEffect(() => {
    if (!selected) return;
    const d = buildCreativeData(selected, {});
    const restoring = restoringRef.current;
    if (!restoring) {
      setName(d.projectName); setPriceText(d.priceText); setOffer('');
      setContactName(localStorage.getItem('name') || ''); setContactPhone(localStorage.getItem('phone') || '');
      setWorking(null); setGuideRef(null);
    }
    setLogoText(d.projectName); setShowLogoMaker(false);
    if (restoring) restoringRef.current = false;
    elevationRef.current?.revoke(); elevationRef.current = null; setElevation(null);

    let cancelled = false;
    const gallery: string[] = (Array.isArray(selected.images) && selected.images.length ? selected.images : (selected.imageUrl ? [selected.imageUrl] : []))
      .map((u: string) => absUrl(u)).filter(Boolean).slice(0, 8);
    const logoUrl = absUrl(selected.projectLogoUrl || selected.companyLogoUrl || '');
    loadedRef.current.forEach((l) => l.revoke()); loadedRef.current = [];
    setPhotos([]); setLogo(null);
    (async () => {
      const ps: HTMLImageElement[] = [];
      for (const url of gallery) { try { const li = await loadImage(url); if (cancelled) { li.revoke(); return; } loadedRef.current.push(li); ps.push(li.img); } catch { /* skip */ } }
      let lg: HTMLImageElement | null = null;
      if (logoUrl) { try { const li = await loadImage(logoUrl); if (!cancelled) { loadedRef.current.push(li); lg = li.img; } } catch { /* skip */ } }
      if (cancelled) return;
      savedLogoRef.current = lg;
      setPhotos(ps); setLogo(lg); setLogoSource(lg ? 'saved' : 'none'); setImgVersion((v) => v + 1);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  useEffect(() => () => { loadedRef.current.forEach((l) => l.revoke()); bgCache.current.forEach((l) => l.revoke()); Object.values(customRef.current).forEach((l) => l.revoke()); uploadedLogoRef.current?.revoke(); elevationRef.current?.revoke(); if (userRefUrlRef.current) URL.revokeObjectURL(userRefUrlRef.current); }, []);

  // ---- logo source handlers ----
  const applyLogo = (img: HTMLImageElement | null, source: 'saved' | 'upload' | 'made' | 'none') => {
    setLogo(img); setLogoSource(source); setImgVersion((v) => v + 1);
  };
  const useSavedLogo = () => applyLogo(savedLogoRef.current, 'saved');
  const clearLogo = () => applyLogo(null, 'none');
  const onUploadLogo = async (file?: File) => {
    if (!file) return;
    try {
      const url = URL.createObjectURL(file);
      const img = new Image(); img.src = url; await img.decode();
      uploadedLogoRef.current?.revoke();
      uploadedLogoRef.current = { img, revoke: () => URL.revokeObjectURL(url) };
      applyLogo(img, 'upload');
    } catch { setErr('Could not open that logo. Use a PNG or JPG.'); }
  };
  // Live-regenerate the monogram logo while the maker is the chosen source.
  useEffect(() => {
    if (logoSource !== 'made') return;
    let cancelled = false;
    generateLogo({ text: logoText || name, style: logoStyle, bg: logoBg, fg: logoFg })
      .then((img) => { if (!cancelled) { setLogo(img); setImgVersion((v) => v + 1); } }).catch(() => {});
    return () => { cancelled = true; };
  }, [logoSource, logoText, logoStyle, logoBg, logoFg, name]);

  // Pick a reference → start a reference-style banner for this project, with the
  // reference shown as a guide. The builder then adds their elevation & details.
  const recreateFromReference = async (ref: { url: string; title?: string }) => {
    const targetKind: 'banner' | 'brochure' = kind === 'brochure' ? 'brochure' : 'banner';
    // Banner -> the reference-style banner template; brochure -> a single-page brochure base.
    let tpl: CreativeTemplate | undefined;
    if (targetKind === 'banner') tpl = builtinTemplates('banner').find((t) => t.id === REFERENCE_TEMPLATE_ID);
    else { const b = builtinTemplates('brochure')[0]; if (b) tpl = { ...b, pages: b.pages.slice(0, 1) }; }
    setKind(targetKind); setRefView(null); setGuideRef({ url: ref.url, title: ref.title }); setShowGuide(true);
    // Measure the reference so the design is built at the same shape/size, and
    // sample its colours so the design inherits the reference's palette.
    let dims: { w: number; h: number } | null = null;
    let palette: ThemeColors | undefined;
    try {
      const li = await loadImage(absUrl(ref.url));
      const w0 = li.img.naturalWidth, h0 = li.img.naturalHeight;
      if (w0 && h0) { const s = 1350 / Math.max(w0, h0); dims = { w: Math.max(200, Math.round(w0 * s)), h: Math.max(200, Math.round(h0 * s)) }; }
      palette = extractPalette(li.img) || undefined;
      li.revoke();
    } catch { /* fall back to the template's own size/colours */ }
    setRefSize(dims);
    if (tpl) openTemplate(tpl, { dims, palette });
  };

  // Let the user upload their OWN reference banner and design to match it instantly.
  const userRefInputRef = useRef<HTMLInputElement>(null);
  const userRefUrlRef = useRef<string | null>(null);
  const onUploadReference = (file?: File) => {
    if (!file) return;
    if (userRefUrlRef.current) URL.revokeObjectURL(userRefUrlRef.current);
    const url = URL.createObjectURL(file);
    userRefUrlRef.current = url;
    recreateFromReference({ url, title: file.name || 'My reference' });
  };
  const onUploadElevation = async (file?: File) => {
    if (!file) return;
    try {
      const url = URL.createObjectURL(file);
      const img = new Image(); img.src = url; await img.decode();
      elevationRef.current?.revoke();
      elevationRef.current = { img, revoke: () => URL.revokeObjectURL(url) };
      setElevation(img); setImgVersion((v) => v + 1);
    } catch { setErr('Could not open that image.'); }
  };

  const ensureBg = async (url?: string): Promise<HTMLImageElement | null> => {
    if (!url) return null;
    const cached = bgCache.current.get(url);
    if (cached) return cached.img;
    try { const li = await loadImage(url); bgCache.current.set(url, li); return li.img; } catch { return null; }
  };

  const currentPage: TemplatePage | null = working ? working.pages[Math.min(pageIdx, working.pages.length - 1)] : null;

  // Load the current page's background image (when it's an uploaded/admin image).
  useEffect(() => {
    let cancelled = false;
    const bg = currentPage?.background;
    if (bg?.type === 'image' && bg.url) { ensureBg(bg.url).then((img) => { if (!cancelled) { setBgImg(img); setImgVersion((v) => v + 1); } }); }
    else { setBgImg(null); }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage?.background?.url, currentPage?.background?.type, pageIdx, working?.id]);

  const effPhotos = useMemo(() => (elevation ? [elevation, ...photos] : photos), [elevation, photos]);
  const qrImgs = useQrImages(working, data, () => setImgVersion((v) => v + 1));
  const images: CreativeImages = { logo, photos: effPhotos, background: bgImg, qr: qrImgs, custom: customImgs };
  const thumbImages: CreativeImages = { logo, photos: effPhotos, background: null, qr: qrImgs };

  // Upload a custom image into a specific photo mask (amenities, floor plan, etc.);
  // pass null to clear it and fall back to the project gallery photo.
  const onLayerImage = async (layerId: string, file: File | null) => {
    const prev = customRef.current[layerId];
    if (prev) { prev.revoke(); delete customRef.current[layerId]; }
    if (!file) { setCustomImgs((m) => { const n = { ...m }; delete n[layerId]; return n; }); setImgVersion((v) => v + 1); return; }
    try {
      const li = await loadImage(URL.createObjectURL(file));
      customRef.current[layerId] = li;
      setCustomImgs((m) => ({ ...m, [layerId]: li.img }));
      setImgVersion((v) => v + 1);
    } catch { /* ignore bad image */ }
  };

  const pageDims = (): { w: number; h: number } => (kind === 'banner'
    ? (customSize || BANNER_SIZES.find((s) => s.key === sizeKey) || BANNER_SIZES[0])
    : (customSize || BROCHURE_PAGE));

  const openTemplate = (t: CreativeTemplate, opts?: { dims?: { w: number; h: number } | null; palette?: ThemeColors }) => {
    const clone = cloneTemplate(t);
    const dims = opts?.dims;
    // When built from a reference, lock the first page to the reference's shape.
    if (dims) clone.pages = clone.pages.map((p, i) => (i === 0 ? { ...p, w: dims.w, h: dims.h } : p));
    if (opts?.palette) clone.customTheme = opts.palette; // inherit the reference's colours
    setWorking(clone); setPageIdx(0);
    if (dims) setCustomSize(dims);
    else {
      setCustomSize(null); setRefSize(null);
      if (t.kind === 'banner') setSizeKey(t.pages[0].w >= t.pages[0].h * 1.3 ? 'landscape' : t.pages[0].h > t.pages[0].w ? (t.pages[0].h / t.pages[0].w > 1.5 ? 'story' : 'poster') : 'square');
    }
  };

  const updatePage = (p: TemplatePage) => {
    if (!working) return;
    const pages = working.pages.map((pg, i) => (i === Math.min(pageIdx, working.pages.length - 1) ? p : pg));
    setWorking({ ...working, pages });
  };
  const setTheme = (themeKey: string) => { if (working) setWorking({ ...working, theme: themeKey, customTheme: undefined }); };

  const onUploadBackground = async (file: File): Promise<string> => URL.createObjectURL(file);

  // ---- rendering a page to an offscreen canvas (with its own background) ----
  const renderPage = async (page: TemplatePage, W: number, H: number): Promise<HTMLCanvasElement> => {
    const bg = page.background?.type === 'image' ? await ensureBg(page.background.url) : page.background?.type === 'photo' ? effPhotos[0] : null;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    drawPage(c.getContext('2d')!, W, H, page, data, working!.customTheme || THEMES[working!.theme] || THEMES.teal, { logo, photos: effPhotos, background: bg, qr: qrImgs, custom: customImgs });
    return c;
  };

  const authorize = (k: CreativeKind) => authorizeCreativeDownload(k, { onNote: setNote }).then((ok) => { refreshPlan(); return ok; });
  const run = async (label: string, fn: () => Promise<void>) => { setErr(''); setNote(''); setBusy(label); try { await ensureFontsFor(working ? working.pages.flatMap((p) => p.layers.map((l) => l.font)) : []); await fn(); } catch (e: any) { if (e?.message) setErr(e.message); } finally { setBusy(''); } };

  // ---- AI: match the reference banner's layout ----
  const ink = (hex?: string): string => {
    const m = hex && /^#([0-9a-f]{6})$/i.exec(hex); if (!m) return '#ffffff';
    const n = parseInt(m[1], 16); return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150 ? '#111111' : '#ffffff';
  };
  const roleToLayer = (e: any, i: number): any => {
    const common = { id: `m${Date.now().toString(36)}${i}`, x: e.x, y: e.y, w: e.w, h: e.h, align: e.align || 'center', color: e.color, fill: e.fill, fontScale: e.fontScale, bold: e.bold, shapeStyle: e.shapeStyle, z: i + 1 };
    switch (e.role) {
      case 'projectName': return { ...common, type: 'field', bind: 'projectName', label: 'Project name', bold: true };
      case 'price': return { ...common, type: 'field', bind: 'price', label: 'Price' };
      case 'bhk': return { ...common, type: 'field', bind: 'bhk', label: 'BHK' };
      case 'contact': return { ...common, type: 'field', bind: 'contact', label: 'Contact' };
      case 'offer': return { ...common, type: 'field', bind: 'offer', label: 'Offer' };
      case 'features': return { ...common, type: 'field', bind: 'highlights', label: 'Features' };
      case 'logo': return { ...common, type: 'logo', label: 'Logo' };
      case 'photo': return { ...common, type: 'photo', label: 'Photo', photoIndex: 0 };
      default: return { ...common, type: 'text', text: e.text || '', label: e.text ? String(e.text).slice(0, 18) : 'Text' };
    }
  };
  const applyLayout = (layout: any) => {
    if (!working || !layout) return;
    const idx = Math.min(pageIdx, working.pages.length - 1);
    const layers = (Array.isArray(layout.elements) ? layout.elements : []).map(roleToLayer).filter(Boolean);
    if (!layers.length) throw new Error('The AI could not read that banner. Try a clearer reference.');
    const bg = layout.background || {};
    const newBg = bg.type === 'gradient'
      ? { type: 'gradient' as const, colors: (bg.colors && bg.colors.length ? bg.colors : ['#111827', '#0AA6A6']) }
      : bg.type === 'photo' ? { type: 'photo' as const } : { type: 'solid' as const, colors: [bg.colors?.[0] || '#ffffff'] };
    const p = layout.palette || {};
    const customTheme = (p.accent || p.bg || p.text)
      ? { bg: p.bg || '#0f172a', accent: p.accent || '#0AA6A6', onAccent: ink(p.accent), text: p.text || '#ffffff', sub: '#cbd5e1', chip: p.accent || '#0AA6A6', chipText: ink(p.accent) }
      : working.customTheme;
    setWorking({ ...working, customTheme, pages: working.pages.map((pg, i) => (i === idx ? { ...pg, background: newBg, layers } : pg)) });
  };
  const getReferenceBlob = async (): Promise<Blob | null> => {
    const url = userRefUrlRef.current || (guideRef ? absUrl(guideRef.url) : '');
    if (!url) return null;
    try { const r = await fetch(url); return r.ok ? await r.blob() : null; } catch { return null; }
  };
  const matchFromReference = () => run('match', async () => {
    if (!working) return;
    const blob = await getReferenceBlob();
    if (!blob) { setErr('Upload or pick a reference banner first.'); return; }
    const pay = await payForGeneration('match', { onNote: setNote });
    if (!pay.ok) return;
    const fd = new FormData();
    fd.append('file', blob, 'reference.png');
    Object.entries(pay.fields).forEach(([k, v]) => fd.append(k, v as any));
    const res = await fetch(`${API_BASE}/ads/creative/match-reference`, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }, body: fd });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Could not match the reference. Try again.');
    applyLayout(d.layout);
    setNote('Layout matched from your reference — tweak anything you like, then download.');
    refreshPlan();
  });

  // AI: generate a styled background from the reference; the elevation photo + all
  // text stay on top as editable layers.
  const aiBackgroundFromReference = () => run('aibg', async () => {
    if (!working) return;
    const blob = await getReferenceBlob();
    if (!blob) { setErr('Upload or pick a reference banner first.'); return; }
    const s = pageDims();
    const orientation = s.w >= s.h * 1.25 ? 'landscape' : Math.abs(s.w - s.h) < s.w * 0.1 ? 'square' : 'portrait';
    const pay = await payForGeneration('aibg', { onNote: setNote });
    if (!pay.ok) return;
    const fd = new FormData();
    fd.append('file', blob, 'reference.png');
    fd.append('orientation', orientation);
    Object.entries(pay.fields).forEach(([k, v]) => fd.append(k, v as any));
    const res = await fetch(`${API_BASE}/ads/creative/reference-background`, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }, body: fd });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Could not generate the background. Try again.');
    const idx = Math.min(pageIdx, working.pages.length - 1);
    setWorking({ ...working, pages: working.pages.map((pg, i) => (i === idx ? { ...pg, background: { type: 'image', url: absUrl(d.url) } } : pg)) });
    setNote('AI background ready. Upload your elevation image and edit the text on top.');
    refreshPlan();
  });

  const downloadOne = () => run('one', async () => {
    if (!working) return;
    if (!(await authorize(kind === 'banner' ? 'banner' : 'brochure'))) return;
    if (kind === 'banner') {
      const s = pageDims();
      const c = await renderPage(working.pages[0], s.w, s.h);
      const blob = await canvasToPngBlob(c); if (blob) downloadBlob(blob, `${slugify(name)}-${customSize ? 'reference' : sizeKey}.png`);
    } else {
      const bDims = customSize || BROCHURE_PAGE; // a reference-built brochure uses the reference's size
      const canvases: HTMLCanvasElement[] = [];
      for (const pg of working.pages) canvases.push(await renderPage(pg, bDims.w, bDims.h));
      downloadBlob(await jpegPagesToPdf(canvases, 0.85), `${slugify(name)}-brochure.pdf`);
    }
  });

  const downloadAllSizes = () => run('all', async () => {
    if (!working) return;
    if (!(await authorize('banner'))) return;
    for (const s of BANNER_SIZES) {
      const c = await renderPage(working.pages[0], s.w, s.h);
      const blob = await canvasToPngBlob(c); if (blob) downloadBlob(blob, `${slugify(name)}-${s.key}.png`);
    }
  });

  // ---------- UI ----------
  if (!listings.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h1 className="text-2xl font-black text-slate-950">Banner & Brochure Studio</h1>
        <p className="mt-2 text-sm text-slate-600">Post a project first — then design banners and a brochure from its photos and details here.</p>
      </div>
    );
  }

  const dlKind: CreativeKind = kind === 'banner' ? 'banner' : 'brochure';

  return (
    <div>
      <h1 className="flex items-center gap-2 text-2xl font-black text-slate-950"><Megaphone size={22} className="text-[#0AA6A6]" /> Banner & Brochure Studio</h1>
      <p className="mb-4 mt-1 text-sm text-slate-600">
        Pick a style, then drag the text, change the background and colours to design it your way. Previewing is free.{' '}
        {plan?.mode === 'free' && 'Your plan includes one free download this period.'}
        {plan?.mode === 'balance' && 'Downloads are charged to your HomeFeet balance.'}
        {plan?.mode === 'razorpay' && 'Pay per download (or start a Social Media Marketing plan for a free one).'}
      </p>

      {/* project picker */}
      <div className="mb-4 flex flex-wrap gap-2">
        {listings.map((p) => {
          const id = String(p._id || p.id);
          const thumb = absUrl((Array.isArray(p.images) && p.images[0]) || p.imageUrl || '');
          const active = id === selectedId;
          return (
            <button key={id} type="button" onClick={() => setSelectedId(id)}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition ${active ? 'border-[#0AA6A6] bg-[#0AA6A6]/10 text-slate-900' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}>
              {thumb ? <img src={thumb} alt="" className="h-8 w-8 rounded object-cover" /> : <ImageIcon size={18} className="text-slate-400" />}
              <span className="max-w-[12rem] truncate font-semibold">{p.projectName || p.societyName}</span>
              {active && <Check size={16} className="text-[#0AA6A6]" />}
            </button>
          );
        })}
      </div>

      {!selected ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-500">Pick a project above to start.</div>
      ) : !working ? (
        // template gallery
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            {(['banner', 'brochure'] as const).map((k) => (
              <button key={k} type="button" onClick={() => setKind(k)}
                className={`rounded-lg px-3 py-1.5 text-sm font-bold ${kind === k ? 'bg-[#0AA6A6] text-white' : 'bg-slate-100 text-slate-600'}`}>{k === 'banner' ? 'Banners' : 'Brochures'}</button>
            ))}
            <span className="ml-auto text-xs text-slate-400">Choose a style to start</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {galleryTemplates.map((t) => (
              <button key={t.id} type="button" onClick={() => openTemplate(t)}
                className="group overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-2 text-left transition hover:border-[#0AA6A6]">
                <div className="overflow-hidden rounded bg-slate-200"><ThumbCanvas template={t} data={data} images={thumbImages} /></div>
                <p className="mt-1.5 truncate text-xs font-semibold text-slate-700">{t.name}</p>
                <p className="text-[10px] text-slate-400">{t.source === 'admin' ? 'HomeFeet library' : t.category || 'Starter'}</p>
              </button>
            ))}
          </div>

          {/* Reference-driven design — upload your own, or pick a HomeFeet reference */}
          <div className="mt-5 border-t border-slate-200 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <div>
                <p className="text-sm font-black text-slate-900">Design from a reference {kind}</p>
                <p className="text-xs text-slate-500">Upload any {kind} you like — the new design copies its size &amp; colours. Then add your images &amp; details{kind === 'banner' ? '' : ' (single-page brochure)'}.</p>
              </div>
              <input ref={userRefInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => { onUploadReference(e.target.files?.[0]); e.currentTarget.value = ''; }} />
              <button type="button" onClick={() => userRefInputRef.current?.click()} className="ml-auto rounded-lg bg-[#0AA6A6] px-3 py-1.5 text-sm font-bold text-white">Upload your reference</button>
            </div>
          </div>

          {/* HomeFeet reference inspiration — admin-uploaded finished designs to copy */}
          {references.filter((r) => r.kind === kind).length > 0 && (
            <div className="mt-5 border-t border-slate-200 pt-4">
              <p className="text-sm font-black text-slate-900">Reference {kind}s for inspiration</p>
              <p className="mb-2 text-xs text-slate-500">Pick one to start a banner for this project in that style — then add your elevation image and details.</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {references.filter((r) => r.kind === kind).map((r) => (
                  <div key={r.id} className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                    <button type="button" onClick={() => recreateFromReference(r)} title="Use this reference for your project"
                      className="block w-full text-left transition hover:opacity-90">
                      <img src={absUrl(r.url)} alt={r.title || 'Reference'} className="h-36 w-full bg-slate-100 object-contain" />
                    </button>
                    <div className="flex items-center gap-1 px-2 py-1">
                      <span className="truncate text-[11px] font-semibold text-slate-700">{r.title || 'Reference'}</span>
                      <button type="button" onClick={() => setRefView(r)} className="ml-auto shrink-0 text-[11px] font-semibold text-[#0AA6A6]">View</button>
                    </div>
                    <button type="button" onClick={() => recreateFromReference(r)}
                      className="w-full rounded-b-lg bg-[#0AA6A6] px-2 py-1 text-[11px] font-bold text-white">Use for my project</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        // editor
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => { setWorking(null); setGuideRef(null); }} className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700"><ChevronLeft size={15} /> Styles</button>
            <span className="text-sm font-semibold text-slate-700">{working.name}</span>
            {kind === 'banner' ? (
              <div className="ml-auto flex flex-wrap gap-1">
                {refSize && (
                  <button type="button" onClick={() => setCustomSize(refSize)}
                    className={`rounded-lg border px-2 py-1 text-xs font-semibold ${customSize ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>Reference size</button>
                )}
                {BANNER_SIZES.map((s) => (
                  <button key={s.key} type="button" onClick={() => { setCustomSize(null); setSizeKey(s.key); }}
                    className={`rounded-lg border px-2 py-1 text-xs font-semibold ${!customSize && sizeKey === s.key ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>{s.label}</button>
                ))}
              </div>
            ) : (
              <div className="ml-auto flex flex-wrap gap-1">
                {working.pages.map((_, i) => (
                  <button key={i} type="button" onClick={() => setPageIdx(i)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${pageIdx === i ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>Page {i + 1}</button>
                ))}
              </div>
            )}
          </div>

          {/* project-level fields */}
          <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input value={priceText} onChange={(e) => setPriceText(e.target.value)} placeholder="Price text (₹85 L*)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input value={offer} onChange={(e) => setOffer(e.target.value)} placeholder="Offer (optional)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="Contact phone" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>

          {/* reference guide — the banner the builder is recreating */}
          {guideRef && (
            <div className="mb-3 flex items-start gap-3 rounded-lg border border-[#0AA6A6]/40 bg-[#0AA6A6]/5 p-2">
              {showGuide && <img src={absUrl(guideRef.url)} alt="Reference" className="h-24 w-auto rounded border border-slate-200" />}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-700">Recreating: {guideRef.title || `reference ${kind}`}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">Add your elevation image below, edit the title/price/features, drag anything to match the reference, then download. Or tap “AI: match this layout” to auto-build it.</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => setShowGuide((s) => !s)} className="text-[11px] font-semibold text-[#0AA6A6]">{showGuide ? 'Hide reference' : 'Show reference'}</button>
                  <button type="button" disabled={busy === 'match'} onClick={matchFromReference}
                    className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-60">
                    {busy === 'match' ? 'Matching…' : '✨ AI: match this layout'}
                  </button>
                  <button type="button" disabled={busy === 'aibg'} onClick={aiBackgroundFromReference}
                    className="rounded-lg bg-[#7c3aed] px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-60">
                    {busy === 'aibg' ? 'Generating…' : '🎨 AI: generate background'}
                  </button>
                  <span className="text-[10px] text-slate-500">Layout {creativePriceLabel(plan, prices, 'match')} · Background {creativePriceLabel(plan, prices, 'aibg')}</span>
                </div>
              </div>
            </div>
          )}

          {/* elevation / main image upload — becomes the first project photo */}
          <div className="mb-3 rounded-lg border border-slate-200 p-2">
            <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><ImageIcon size={13} /> Elevation / main image</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => elevationFileRef.current?.click()} className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-bold text-white">Upload elevation image</button>
              <input ref={elevationFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { onUploadElevation(e.target.files?.[0]); e.target.value = ''; }} />
              {elevation && <button type="button" onClick={() => { elevationRef.current?.revoke(); elevationRef.current = null; setElevation(null); setImgVersion((v) => v + 1); }} className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-600">Remove</button>}
              <span className="text-[11px] text-slate-400">{elevation ? 'Using your uploaded image.' : 'Uses the project’s first photo until you upload one.'}</span>
            </div>
          </div>

          {/* theme switcher */}
          <div className="mb-3">
            <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><Palette size={13} /> Theme</p>
            <div className="flex flex-wrap gap-1.5">
              {THEME_LIST.map((t) => (
                <button key={t.key} type="button" onClick={() => setTheme(t.key)} title={t.label}
                  className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${working.theme === t.key ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200'}`}>
                  <span className="h-3 w-3 rounded-full" style={{ background: t.swatch }} /> {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* logo source — use the saved company logo, upload one, or create a monogram */}
          <div className="mb-3 rounded-lg border border-slate-200 p-2">
            <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><ImageIcon size={13} /> Logo</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {savedLogoRef.current && (
                <button type="button" onClick={() => { setShowLogoMaker(false); useSavedLogo(); }}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${logoSource === 'saved' ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>Saved logo</button>
              )}
              <button type="button" onClick={() => { setShowLogoMaker(false); logoFileRef.current?.click(); }}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${logoSource === 'upload' ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>Upload logo</button>
              <input ref={logoFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { onUploadLogo(e.target.files?.[0]); e.target.value = ''; }} />
              <button type="button" onClick={() => { const th = THEMES[working.theme]; if (th) { setLogoBg(th.accent); setLogoFg(th.onAccent || '#ffffff'); } setShowLogoMaker(true); setLogoSource('made'); }}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${logoSource === 'made' ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>Create a logo</button>
              <button type="button" onClick={() => { setShowLogoMaker(false); clearLogo(); }}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${logoSource === 'none' ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>No logo</button>
              {!savedLogoRef.current && <span className="text-[11px] text-slate-400">No saved logo — create one for this project.</span>}
            </div>

            {showLogoMaker && (
              <div className="mt-2 grid gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-[1fr_auto]">
                <div className="space-y-2">
                  <input value={logoText} onChange={(e) => setLogoText(e.target.value)} placeholder="Logo text (project / company)" className="w-full rounded border border-slate-300 px-2 py-1 text-xs" />
                  <div className="flex flex-wrap gap-1">
                    {LOGO_STYLES.map((s) => (
                      <button key={s.key} type="button" onClick={() => setLogoStyle(s.key)}
                        className={`rounded border px-2 py-1 text-[11px] font-semibold ${logoStyle === s.key ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>{s.label}</button>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-600">
                    <label className="flex items-center gap-1">Shape<input type="color" value={logoBg} onChange={(e) => setLogoBg(e.target.value)} className="h-6 w-8 rounded border border-slate-300" /></label>
                    <label className="flex items-center gap-1">Letters<input type="color" value={logoFg} onChange={(e) => setLogoFg(e.target.value)} className="h-6 w-8 rounded border border-slate-300" /></label>
                  </div>
                  <p className="text-[11px] text-slate-400">Drag the logo on the picture to place it; resize it with the Logo element.</p>
                </div>
                {logo && (
                  <div className="flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2">
                    <img src={logo.src} alt="Logo preview" className="h-20 w-20 object-contain" />
                  </div>
                )}
              </div>
            )}
          </div>

          {err && <p className="mb-2 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
          {note && <p className="mb-2 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{note}</p>}

          {currentPage && (
            <CreativeEditor
              page={currentPage} W={pageDims().w} H={pageDims().h}
              data={data} images={images} themeKey={working.theme} customTheme={working.customTheme}
              onChange={updatePage} onUploadBackground={onUploadBackground} onLayerImage={onLayerImage} imgVersion={imgVersion}
            />
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" disabled={!!busy} onClick={downloadOne}
              className="flex items-center gap-1.5 rounded-lg bg-[#0AA6A6] px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
              <Download size={16} /> {busy === 'one' ? 'Working…' : kind === 'banner' ? 'Download this size' : 'Download brochure PDF'}
            </button>
            {kind === 'banner' && (
              <button type="button" disabled={!!busy} onClick={downloadAllSizes}
                className="rounded-lg border border-[#0AA6A6] px-4 py-2 text-sm font-bold text-[#0AA6A6] disabled:opacity-60">
                {busy === 'all' ? 'Working…' : 'Download all 4 sizes'}
              </button>
            )}
            <span className="text-xs text-slate-500">{creativePriceLabel(plan, prices, dlKind)}</span>
          </div>
        </div>
      )}

      {/* Reference viewer / "browser" lightbox */}
      {refView && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setRefView(null)}>
          <div className="max-h-full w-full max-w-3xl overflow-auto rounded-xl bg-white p-3" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center gap-2">
              <p className="truncate text-sm font-bold text-slate-900">{refView.title || 'Reference'}</p>
              <button type="button" onClick={() => recreateFromReference(refView!)} className="ml-auto rounded-lg bg-[#0AA6A6] px-3 py-1 text-xs font-bold text-white">Use for my project</button>
              <button type="button" onClick={() => setRefView(null)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold text-slate-600">Close</button>
            </div>
            <img src={absUrl(refView.url)} alt={refView.title || 'Reference'} className="mx-auto max-h-[70vh] w-auto rounded" />
            {refView.note && <p className="mt-2 text-xs text-slate-500">{refView.note}</p>}
            <p className="mt-2 text-xs text-slate-400">“Use for my project” starts a banner in this style with your details — then add your elevation image and recolour it.</p>
          </div>
        </div>
      )}
    </div>
  );
}
