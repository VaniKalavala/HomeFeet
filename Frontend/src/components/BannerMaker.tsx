// Banner & Brochure studio — builders/owners pick a template (built-in or admin),
// then design freely: drag/restyle every element, swap the background behind the
// text, and choose from many themes. Making & previewing is free; downloading is
// free once per plan period for subscribers, else charged to the HomeFeet balance,
// or paid upfront for builders with no plan (see creativePay.ts).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, Download, Megaphone, Palette, Check, ChevronLeft } from 'lucide-react';
import { API_BASE, API_ORIGIN } from '../lib/api';
import {
  drawPage, loadImage, jpegPagesToPdf, canvasToPngBlob, downloadBlob, buildCreativeData,
  BANNER_SIZES, BROCHURE_PAGE, THEMES,
  type BannerSizeKey, type CreativeTemplate, type TemplatePage, type CreativeData, type CreativeImages, type LoadedImage
} from '../lib/creatives';
import { builtinTemplates, mergeTemplates, cloneTemplate, THEME_LIST } from '../lib/creativeTemplates';
import CreativeEditor from './CreativeEditor';
import {
  fetchCreativePrices, fetchCreativePlan, authorizeCreativeDownload, creativePriceLabel,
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
    try { drawPage(c.getContext('2d')!, w, h, p, data, THEMES[template.theme] || THEMES.teal, images); } catch { /* ignore */ }
  }, [template, data, images]);
  return <canvas ref={ref} className="h-auto w-full rounded" />;
}

export default function BannerMaker({ properties }: { properties: any[] }) {
  const listings = useMemo(() => (properties || []).filter((p) => p && (p.projectName || p.societyName)), [properties]);

  const [selectedId, setSelectedId] = useState('');
  const selected = useMemo(() => listings.find((p) => String(p._id || p.id) === selectedId) || null, [listings, selectedId]);

  // project images
  const loadedRef = useRef<LoadedImage[]>([]);
  const bgCache = useRef<Map<string, LoadedImage>>(new Map());
  const [photos, setPhotos] = useState<HTMLImageElement[]>([]);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [bgImg, setBgImg] = useState<HTMLImageElement | null>(null);
  const [imgVersion, setImgVersion] = useState(0);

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
  const [working, setWorking] = useState<CreativeTemplate | null>(null); // the template being edited (a clone)
  const [sizeKey, setSizeKey] = useState<BannerSizeKey>('square');
  const [pageIdx, setPageIdx] = useState(0);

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

  // Load the project's photos + logo when the project changes.
  useEffect(() => {
    if (!selected) return;
    const d = buildCreativeData(selected, {});
    setName(d.projectName); setPriceText(d.priceText); setOffer('');
    setContactName(localStorage.getItem('name') || ''); setContactPhone(localStorage.getItem('phone') || '');
    setWorking(null);

    let cancelled = false;
    const gallery: string[] = (Array.isArray(selected.images) && selected.images.length ? selected.images : (selected.imageUrl ? [selected.imageUrl] : []))
      .map((u: string) => absUrl(u)).filter(Boolean).slice(0, 8);
    const logoUrl = absUrl(selected.companyLogoUrl || '');
    loadedRef.current.forEach((l) => l.revoke()); loadedRef.current = [];
    setPhotos([]); setLogo(null);
    (async () => {
      const ps: HTMLImageElement[] = [];
      for (const url of gallery) { try { const li = await loadImage(url); if (cancelled) { li.revoke(); return; } loadedRef.current.push(li); ps.push(li.img); } catch { /* skip */ } }
      let lg: HTMLImageElement | null = null;
      if (logoUrl) { try { const li = await loadImage(logoUrl); if (!cancelled) { loadedRef.current.push(li); lg = li.img; } } catch { /* skip */ } }
      if (cancelled) return;
      setPhotos(ps); setLogo(lg); setImgVersion((v) => v + 1);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  useEffect(() => () => { loadedRef.current.forEach((l) => l.revoke()); bgCache.current.forEach((l) => l.revoke()); }, []);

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

  const images: CreativeImages = { logo, photos, background: bgImg };
  const thumbImages: CreativeImages = { logo, photos, background: null };

  const pageDims = () => (kind === 'banner'
    ? (BANNER_SIZES.find((s) => s.key === sizeKey) || BANNER_SIZES[0])
    : BROCHURE_PAGE);

  const openTemplate = (t: CreativeTemplate) => {
    const clone = cloneTemplate(t);
    setWorking(clone); setPageIdx(0);
    if (t.kind === 'banner') setSizeKey(t.pages[0].w >= t.pages[0].h * 1.3 ? 'landscape' : t.pages[0].h > t.pages[0].w ? (t.pages[0].h / t.pages[0].w > 1.5 ? 'story' : 'poster') : 'square');
  };

  const updatePage = (p: TemplatePage) => {
    if (!working) return;
    const pages = working.pages.map((pg, i) => (i === Math.min(pageIdx, working.pages.length - 1) ? p : pg));
    setWorking({ ...working, pages });
  };
  const setTheme = (themeKey: string) => { if (working) setWorking({ ...working, theme: themeKey }); };

  const onUploadBackground = async (file: File): Promise<string> => URL.createObjectURL(file);

  // ---- rendering a page to an offscreen canvas (with its own background) ----
  const renderPage = async (page: TemplatePage, W: number, H: number): Promise<HTMLCanvasElement> => {
    const bg = page.background?.type === 'image' ? await ensureBg(page.background.url) : page.background?.type === 'photo' ? photos[0] : null;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    drawPage(c.getContext('2d')!, W, H, page, data, THEMES[working!.theme] || THEMES.teal, { logo, photos, background: bg });
    return c;
  };

  const authorize = (k: CreativeKind) => authorizeCreativeDownload(k, { onNote: setNote }).then((ok) => { refreshPlan(); return ok; });
  const run = async (label: string, fn: () => Promise<void>) => { setErr(''); setNote(''); setBusy(label); try { await fn(); } catch (e: any) { if (e?.message) setErr(e.message); } finally { setBusy(''); } };

  const downloadOne = () => run('one', async () => {
    if (!working) return;
    if (!(await authorize(kind === 'banner' ? 'banner' : 'brochure'))) return;
    if (kind === 'banner') {
      const s = pageDims();
      const c = await renderPage(working.pages[0], s.w, s.h);
      const blob = await canvasToPngBlob(c); if (blob) downloadBlob(blob, `${slugify(name)}-${sizeKey}.png`);
    } else {
      const canvases: HTMLCanvasElement[] = [];
      for (const pg of working.pages) canvases.push(await renderPage(pg, BROCHURE_PAGE.w, BROCHURE_PAGE.h));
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

          {/* Reference inspiration — admin-uploaded finished designs to copy with your own photos */}
          {references.filter((r) => r.kind === kind).length > 0 && (
            <div className="mt-5 border-t border-slate-200 pt-4">
              <p className="text-sm font-black text-slate-900">Reference {kind}s for inspiration</p>
              <p className="mb-2 text-xs text-slate-500">Open one to see the look, then pick a style above and recreate it with your own background and project photos.</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {references.filter((r) => r.kind === kind).map((r) => (
                  <button key={r.id} type="button" onClick={() => setRefView(r)}
                    className="group overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-left transition hover:border-[#0AA6A6]">
                    <img src={absUrl(r.url)} alt={r.title || 'Reference'} className="h-32 w-full object-cover" />
                    {r.title && <p className="truncate px-2 py-1 text-[11px] font-semibold text-slate-700">{r.title}</p>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        // editor
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setWorking(null)} className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700"><ChevronLeft size={15} /> Styles</button>
            <span className="text-sm font-semibold text-slate-700">{working.name}</span>
            {kind === 'banner' ? (
              <div className="ml-auto flex flex-wrap gap-1">
                {BANNER_SIZES.map((s) => (
                  <button key={s.key} type="button" onClick={() => setSizeKey(s.key)}
                    className={`rounded-lg border px-2 py-1 text-xs font-semibold ${sizeKey === s.key ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>{s.label}</button>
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

          {err && <p className="mb-2 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
          {note && <p className="mb-2 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{note}</p>}

          {currentPage && (
            <CreativeEditor
              page={currentPage} W={pageDims().w} H={pageDims().h}
              data={data} images={images} themeKey={working.theme}
              onChange={updatePage} onUploadBackground={onUploadBackground} imgVersion={imgVersion}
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
              <button type="button" onClick={() => setRefView(null)} className="ml-auto rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold text-slate-600">Close</button>
            </div>
            <img src={absUrl(refView.url)} alt={refView.title || 'Reference'} className="mx-auto max-h-[70vh] w-auto rounded" />
            {refView.note && <p className="mt-2 text-xs text-slate-500">{refView.note}</p>}
            <p className="mt-2 text-xs text-slate-400">Pick a style above and use “Upload image” or “Project photo” as the background to recreate this look.</p>
          </div>
        </div>
      )}
    </div>
  );
}
