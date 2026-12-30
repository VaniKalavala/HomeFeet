// Banner & Brochure Maker — builders/owners make social banners and a brochure
// PDF for their own projects from the listing's data. Making and previewing is
// free; a download is free once per plan period for subscribers, then charged to
// their HomeFeet balance, and paid upfront (Razorpay) for builders with no plan.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, FileText, Download, Megaphone, Palette, Check } from 'lucide-react';
import { API_ORIGIN } from '../lib/api';
import {
  BANNER_SIZES, type BannerSizeKey, type CreativeTheme, type CreativeData,
  buildCreativeData, loadImage, type LoadedImage,
  drawBanner, drawBrochurePage, brochurePageList, jpegPagesToPdf, canvasToPngBlob, downloadBlob
} from '../lib/creatives';
import {
  fetchCreativePrices, fetchCreativePlan, authorizeCreativeDownload, creativePriceLabel,
  type CreativeKind, type CreativePlan, type CreativePrices
} from '../lib/creativePay';

const absUrl = (u: string) => (!u ? '' : /^https?:/i.test(u) ? u : `${API_ORIGIN}${u}`);
const slugify = (s: string) => String(s || 'project').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';

const THEME_OPTS: { key: CreativeTheme; label: string; swatch: string }[] = [
  { key: 'teal', label: 'Teal', swatch: '#0AA6A6' },
  { key: 'dark', label: 'Gold on dark', swatch: '#e2b857' },
  { key: 'light', label: 'Light', swatch: '#0f172a' }
];

export default function BannerMaker({ properties }: { properties: any[] }) {
  const listings = useMemo(
    () => (properties || []).filter((p) => p && (p.projectName || p.societyName)),
    [properties]
  );

  const [selectedId, setSelectedId] = useState<string>('');
  const selected = useMemo(() => listings.find((p) => String(p._id || p.id) === selectedId) || null, [listings, selectedId]);

  // Loaded images for the selected project (revoked on change / unmount).
  const loadedRef = useRef<LoadedImage[]>([]);
  const [photos, setPhotos] = useState<HTMLImageElement[]>([]);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [imgVersion, setImgVersion] = useState(0);
  const [loadingImgs, setLoadingImgs] = useState(false);

  // Editable fields.
  const [name, setName] = useState('');
  const [priceText, setPriceText] = useState('');
  const [offer, setOffer] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactName, setContactName] = useState('');
  const [theme, setTheme] = useState<CreativeTheme>('teal');
  const [bgIndex, setBgIndex] = useState(0);
  const [usePhoto, setUsePhoto] = useState<boolean[]>([]);
  const [useHl, setUseHl] = useState<boolean[]>([]);

  const [sizeKey, setSizeKey] = useState<BannerSizeKey>('square');
  const [view, setView] = useState<'banners' | 'brochure'>('banners');
  const [brochurePreview, setBrochurePreview] = useState<string[]>([]);

  const [plan, setPlan] = useState<CreativePlan | null>(null);
  const [prices, setPrices] = useState<CreativePrices | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  const bannerRef = useRef<HTMLCanvasElement>(null);

  // Base creative data from the listing (no images).
  const base = useMemo(
    () => (selected ? buildCreativeData(selected, { contactName, contactPhone, theme }) : null),
    [selected, contactName, contactPhone, theme]
  );

  // Pricing + what the next download will do (mode is the same across kinds).
  useEffect(() => { fetchCreativePrices().then(setPrices).catch(() => {}); }, []);
  const refreshPlan = async () => { try { setPlan(await fetchCreativePlan('banner')); } catch { setPlan(null); } };
  useEffect(() => { refreshPlan(); }, []);

  // When a project is selected, seed editable fields and load its images.
  useEffect(() => {
    if (!selected) return;
    const d = buildCreativeData(selected, {});
    setName(d.projectName);
    setPriceText(d.priceText);
    setOffer('');
    setTheme('teal');
    setBgIndex(0);
    setContactName(localStorage.getItem('name') || '');
    setContactPhone(localStorage.getItem('phone') || '');
    setUseHl(d.highlights.map(() => true));
    setBrochurePreview([]);

    let cancelled = false;
    const gallery: string[] = (Array.isArray(selected.images) && selected.images.length ? selected.images : (selected.imageUrl ? [selected.imageUrl] : []))
      .map((u: string) => absUrl(u)).filter(Boolean).slice(0, 8);
    const logoUrl = absUrl(selected.companyLogoUrl || '');

    loadedRef.current.forEach((l) => l.revoke());
    loadedRef.current = [];
    setPhotos([]); setLogo(null); setUsePhoto([]);
    setLoadingImgs(true);

    (async () => {
      const loadedPhotos: HTMLImageElement[] = [];
      for (const url of gallery) {
        try { const li = await loadImage(url); if (cancelled) { li.revoke(); return; } loadedRef.current.push(li); loadedPhotos.push(li.img); } catch { /* skip */ }
      }
      let logoImg: HTMLImageElement | null = null;
      if (logoUrl) {
        try { const li = await loadImage(logoUrl); if (!cancelled) { loadedRef.current.push(li); logoImg = li.img; } } catch { /* skip */ }
      }
      if (cancelled) return;
      setPhotos(loadedPhotos);
      setUsePhoto(loadedPhotos.map(() => true));
      setLogo(logoImg);
      setLoadingImgs(false);
      setImgVersion((v) => v + 1);
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  useEffect(() => () => { loadedRef.current.forEach((l) => l.revoke()); }, []);

  // The effective creative, with chosen photos (background first) and highlights.
  const effective = (): CreativeData | null => {
    if (!base) return null;
    const chosen = photos.filter((_, i) => usePhoto[i]);
    const bg = photos[bgIndex];
    const ordered = bg && usePhoto[bgIndex] ? [bg, ...chosen.filter((p) => p !== bg)] : chosen;
    return {
      ...base,
      projectName: name || base.projectName,
      priceText,
      offer: offer.trim(),
      contactPhone,
      contactName,
      theme,
      highlights: base.highlights.filter((_, i) => useHl[i]),
      photos: ordered,
      logo
    };
  };

  // Redraw the banner preview on any change.
  useEffect(() => {
    if (view !== 'banners') return;
    const c = bannerRef.current; const data = effective();
    if (!c || !data) return;
    const size = BANNER_SIZES.find((s) => s.key === sizeKey)!;
    c.width = size.w; c.height = size.h;
    const ctx = c.getContext('2d'); if (!ctx) return;
    try { drawBanner(ctx, size.w, size.h, data); } catch { /* ignore draw errors */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, sizeKey, name, priceText, offer, contactPhone, contactName, theme, bgIndex, imgVersion,
      JSON.stringify(usePhoto), JSON.stringify(useHl)]);

  const renderBrochureCanvases = (): HTMLCanvasElement[] => {
    const data = effective(); if (!data) return [];
    return brochurePageList(data).map((kind) => {
      const c = document.createElement('canvas');
      c.width = 1240; c.height = 1754;
      const ctx = c.getContext('2d')!;
      drawBrochurePage(ctx, c.width, c.height, kind, data);
      return c;
    });
  };

  const showBrochurePreview = () => {
    setErr('');
    try {
      const urls = renderBrochureCanvases().map((c) => c.toDataURL('image/jpeg', 0.8));
      setBrochurePreview(urls);
    } catch (e: any) { setErr(e?.message || 'Could not build the brochure preview.'); }
  };

  const authorize = (kind: CreativeKind) =>
    authorizeCreativeDownload(kind, { onNote: setNote }).then((ok) => { refreshPlan(); return ok; });

  const run = async (label: string, fn: () => Promise<void>) => {
    setErr(''); setNote(''); setBusy(label);
    try { await fn(); } catch (e: any) { if (e?.message) setErr(e.message); }
    finally { setBusy(''); }
  };

  const downloadOneBanner = () => run('banner', async () => {
    if (!(await authorize('banner'))) return;
    const c = bannerRef.current; if (!c) return;
    const blob = await canvasToPngBlob(c);
    if (!blob) throw new Error('Could not export the banner. Try again.');
    downloadBlob(blob, `${slugify(name)}-${sizeKey}.png`);
  });

  const downloadAllBanners = () => run('all', async () => {
    if (!(await authorize('banner'))) return;
    const data = effective(); if (!data) return;
    for (const size of BANNER_SIZES) {
      const c = document.createElement('canvas');
      c.width = size.w; c.height = size.h;
      drawBanner(c.getContext('2d')!, size.w, size.h, data);
      const blob = await canvasToPngBlob(c);
      if (blob) downloadBlob(blob, `${slugify(name)}-${size.key}.png`);
    }
  });

  const downloadBrochure = () => run('brochure', async () => {
    const canvases = renderBrochureCanvases();
    if (!canvases.length) throw new Error('Nothing to put in the brochure yet.');
    if (!(await authorize('brochure'))) return;
    const blob = await jpegPagesToPdf(canvases, 0.85);
    downloadBlob(blob, `${slugify(name)}-brochure.pdf`);
  });

  // ---------- UI ----------
  if (!listings.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h1 className="text-2xl font-black text-slate-950">Banner & Brochure Maker</h1>
        <p className="mt-2 text-sm text-slate-600">
          Post a project first — then make Instagram/Facebook banners and a brochure from its photos and details here.
        </p>
      </div>
    );
  }

  return (
    <div>
      <h1 className="flex items-center gap-2 text-2xl font-black text-slate-950"><Megaphone size={22} className="text-[#0AA6A6]" /> Banner & Brochure Maker</h1>
      <p className="mb-4 mt-1 text-sm text-slate-600">
        Make social banners and a brochure for your project from its own photos and details. Previewing is free.{' '}
        {plan?.mode === 'free' && 'Your plan includes one free download this period.'}
        {plan?.mode === 'balance' && 'Downloads are charged to your HomeFeet balance.'}
        {plan?.mode === 'razorpay' && 'Pay per download (or start a Social Media Marketing plan for a free one).'}
      </p>

      {/* Project picker */}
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
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-500">
          Pick a project above to start.
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
          {/* Controls */}
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
            <label className="block text-sm">
              <span className="font-semibold text-slate-700">Headline / project name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-slate-700">Price text</span>
              <input value={priceText} onChange={(e) => setPriceText(e.target.value)} placeholder="e.g. ₹85 L*" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-slate-700">Offer badge <span className="font-normal text-slate-400">(optional)</span></span>
              <input value={offer} onChange={(e) => setOffer(e.target.value)} placeholder="e.g. Pre-launch offer" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-slate-700">Contact phone</span>
              <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>

            <div className="text-sm">
              <span className="flex items-center gap-1 font-semibold text-slate-700"><Palette size={15} /> Theme</span>
              <div className="mt-1 flex gap-2">
                {THEME_OPTS.map((t) => (
                  <button key={t.key} type="button" onClick={() => setTheme(t.key)}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${theme === t.key ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200'}`}>
                    <span className="h-3.5 w-3.5 rounded-full" style={{ background: t.swatch }} /> {t.label}
                  </button>
                ))}
              </div>
            </div>

            {base && base.highlights.length > 0 && (
              <div className="text-sm">
                <span className="font-semibold text-slate-700">Highlights on the banner</span>
                <div className="mt-1 space-y-1">
                  {base.highlights.map((h, i) => (
                    <label key={i} className="flex items-start gap-2 text-xs text-slate-600">
                      <input type="checkbox" checked={!!useHl[i]} onChange={(e) => setUseHl((a) => a.map((v, j) => (j === i ? e.target.checked : v)))} className="mt-0.5" />
                      <span className="line-clamp-2">{h}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {loadingImgs ? (
              <p className="text-xs text-slate-400">Loading project photos…</p>
            ) : photos.length > 0 ? (
              <div className="text-sm">
                <span className="font-semibold text-slate-700">Photos</span>
                <p className="text-xs text-slate-400">Tick to include; click a photo to use it as the background.</p>
                <div className="mt-1 grid grid-cols-4 gap-1.5">
                  {photos.map((p, i) => (
                    <div key={i} className="relative">
                      <button type="button" onClick={() => { setBgIndex(i); setUsePhoto((a) => a.map((v, j) => (j === i ? true : v))); }}
                        className={`block overflow-hidden rounded border-2 ${bgIndex === i ? 'border-[#0AA6A6]' : 'border-transparent'}`}>
                        <img src={p.src} alt="" className="h-12 w-full object-cover" />
                      </button>
                      <label className="absolute left-0.5 top-0.5 rounded bg-white/85 p-0.5">
                        <input type="checkbox" checked={!!usePhoto[i]} onChange={(e) => setUsePhoto((a) => a.map((v, j) => (j === i ? e.target.checked : v)))} className="h-3 w-3 align-middle" />
                      </label>
                      {bgIndex === i && <span className="absolute bottom-0.5 right-0.5 rounded bg-[#0AA6A6] px-1 text-[9px] font-bold text-white">BG</span>}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-amber-600">No photos on this listing — banners use a plain themed background.</p>
            )}
          </div>

          {/* Preview + downloads */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-3 flex items-center gap-2">
              <button type="button" onClick={() => setView('banners')}
                className={`rounded-lg px-3 py-1.5 text-sm font-bold ${view === 'banners' ? 'bg-[#0AA6A6] text-white' : 'bg-slate-100 text-slate-600'}`}>Banners</button>
              <button type="button" onClick={() => { setView('brochure'); if (!brochurePreview.length) showBrochurePreview(); }}
                className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-bold ${view === 'brochure' ? 'bg-[#0AA6A6] text-white' : 'bg-slate-100 text-slate-600'}`}><FileText size={15} /> Brochure</button>
            </div>

            {err && <p className="mb-2 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
            {note && <p className="mb-2 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{note}</p>}

            {view === 'banners' ? (
              <>
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {BANNER_SIZES.map((s) => (
                    <button key={s.key} type="button" onClick={() => setSizeKey(s.key)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${sizeKey === s.key ? 'border-[#0AA6A6] bg-[#0AA6A6]/10 text-slate-900' : 'border-slate-200 text-slate-600'}`}>
                      {s.label}<span className="ml-1 text-slate-400">{s.w}×{s.h}</span>
                    </button>
                  ))}
                </div>
                <div className="flex justify-center rounded-lg bg-slate-100 p-3">
                  <canvas ref={bannerRef} className="w-auto max-w-full rounded shadow" style={{ maxHeight: 460 }} />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" disabled={!!busy} onClick={downloadOneBanner}
                    className="flex items-center gap-1.5 rounded-lg bg-[#0AA6A6] px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
                    <Download size={16} /> {busy === 'banner' ? 'Working…' : 'Download this size'}
                  </button>
                  <button type="button" disabled={!!busy} onClick={downloadAllBanners}
                    className="rounded-lg border border-[#0AA6A6] px-4 py-2 text-sm font-bold text-[#0AA6A6] disabled:opacity-60">
                    {busy === 'all' ? 'Working…' : 'Download all 4 sizes'}
                  </button>
                  <span className="text-xs text-slate-500">{creativePriceLabel(plan, prices, 'banner')}</span>
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-col items-center gap-3 rounded-lg bg-slate-100 p-3">
                  {brochurePreview.length ? brochurePreview.map((u, i) => (
                    <img key={i} src={u} alt={`Brochure page ${i + 1}`} className="w-auto max-w-full rounded shadow" style={{ maxHeight: 520 }} />
                  )) : <p className="py-10 text-sm text-slate-500">Building preview…</p>}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={showBrochurePreview} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700">Refresh preview</button>
                  <button type="button" disabled={!!busy} onClick={downloadBrochure}
                    className="flex items-center gap-1.5 rounded-lg bg-[#0AA6A6] px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
                    <Download size={16} /> {busy === 'brochure' ? 'Working…' : 'Download brochure PDF'}
                  </button>
                  <span className="text-xs text-slate-500">{creativePriceLabel(plan, prices, 'brochure')}</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
