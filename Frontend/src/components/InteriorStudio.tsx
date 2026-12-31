// Interior Design & Walkthrough studio. From a project's floor/flat plan image the
// builder can generate AI interior-design renders (Gemini) and an AI walkthrough
// video (Veo) — metered like other creatives — or use the FREE versions: a styled
// plan preview and an in-browser slideshow walkthrough (no AI cost).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Sofa, Film, Download, Image as ImageIcon, Sparkles, Check } from 'lucide-react';
import { API_BASE, API_ORIGIN } from '../lib/api';
import { loadImage, downloadBlob } from '../lib/creatives';
import { fetchCreativePrices, fetchCreativePlan, payForGeneration, authorizeCreativeDownload, creativePriceLabel, type CreativePlan, type CreativePrices } from '../lib/creativePay';

const absUrl = (u: string) => (!u ? '' : /^https?:|^blob:/i.test(u) ? u : `${API_ORIGIN}${u}`);
const slug = (s: string) => String(s || 'home').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'home';

const STYLES = [
  { key: 'modern', label: 'Modern' }, { key: 'minimal', label: 'Minimalist' }, { key: 'luxury', label: 'Luxury' },
  { key: 'scandinavian', label: 'Scandinavian' }, { key: 'indian', label: 'Modern Indian' },
  { key: 'industrial', label: 'Industrial' }, { key: 'classic', label: 'Classic' }, { key: 'cozy', label: 'Cozy' }
];
const ROOMS = [
  { key: 'living', label: 'Living room' }, { key: 'bedroom', label: 'Bedroom' }, { key: 'kitchen', label: 'Kitchen' },
  { key: 'dining', label: 'Dining' }, { key: 'bathroom', label: 'Bathroom' }, { key: 'balcony', label: 'Balcony' }, { key: 'full', label: 'Whole home' }
];
const STYLE_PALETTE: Record<string, [string, string]> = {
  modern: ['#0f766e', '#f0fdfa'], minimal: ['#334155', '#f8fafc'], luxury: ['#7c2d12', '#fff7ed'],
  scandinavian: ['#1d4ed8', '#eff6ff'], indian: ['#b45309', '#fffbeb'], industrial: ['#111827', '#f3f4f6'],
  classic: ['#4c1d95', '#f5f3ff'], cozy: ['#9a3412', '#fff7ed']
};

const pickMime = () => {
  if (typeof MediaRecorder === 'undefined') return '';
  return ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m)) || '';
};
const drawCoverZoom = (ctx: CanvasRenderingContext2D, img: HTMLImageElement, W: number, H: number, zoom: number) => {
  if (!img?.naturalWidth) { ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, W, H); return; }
  const ir = img.naturalWidth / img.naturalHeight, br = W / H;
  let sw = img.naturalWidth, sh = img.naturalHeight;
  if (ir > br) sw = img.naturalHeight * br; else sh = img.naturalWidth / br;
  const zw = sw / zoom, zh = sh / zoom;
  const sx = (img.naturalWidth - zw) / 2, sy = (img.naturalHeight - zh) / 2;
  ctx.drawImage(img, sx, sy, zw, zh, 0, 0, W, H);
};

export default function InteriorStudio({ properties }: { properties: any[] }) {
  const listings = useMemo(() => (properties || []).filter((p) => p && (p.projectName || p.societyName)), [properties]);
  const [selectedId, setSelectedId] = useState('');
  const selected = useMemo(() => listings.find((p) => String(p._id || p.id) === selectedId) || null, [listings, selectedId]);

  const planImages: string[] = useMemo(() => {
    if (!selected) return [];
    const plans = (selected.floorPlanUnits || []).map((u: any) => u.imageUrl).filter(Boolean);
    const extra = [selected.floorPlanUrl, selected.plotDiagramUrl].filter(Boolean);
    return [...new Set([...plans, ...extra])].map((u: string) => absUrl(u)).slice(0, 12);
  }, [selected]);

  const [planUrl, setPlanUrl] = useState('');
  const uploadRef = useRef<HTMLInputElement>(null);
  const uploadedBlobRef = useRef<string>('');
  const [style, setStyle] = useState('modern');
  const [room, setRoom] = useState('living');
  const [notes, setNotes] = useState('');

  const [interiors, setInteriors] = useState<{ url: string; ai: boolean; paid?: boolean }[]>([]);
  const [walkUrl, setWalkUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [prices, setPrices] = useState<CreativePrices | null>(null);
  const [interiorPlan, setInteriorPlan] = useState<CreativePlan | null>(null);
  const [walkPlan, setWalkPlan] = useState<CreativePlan | null>(null);

  useEffect(() => {
    fetchCreativePrices().then(setPrices).catch(() => {});
    fetchCreativePlan('interior').then(setInteriorPlan).catch(() => {});
    fetchCreativePlan('walkthrough').then(setWalkPlan).catch(() => {});
  }, []);
  useEffect(() => { setPlanUrl(planImages[0] || ''); setInteriors([]); setWalkUrl(''); }, [selectedId]);
  useEffect(() => () => { if (uploadedBlobRef.current) URL.revokeObjectURL(uploadedBlobRef.current); }, []);
  const refreshPlans = () => { fetchCreativePlan('interior').then(setInteriorPlan).catch(() => {}); fetchCreativePlan('walkthrough').then(setWalkPlan).catch(() => {}); };

  // Designing AI interiors is free; the charge is one-time, at download.
  const interiorDownloadLabel = useMemo(() => {
    if (!interiorPlan) return 'Free to design — charged once when you download';
    if (interiorPlan.mode === 'free') return 'Free to design — free download with your plan';
    const amount = prices?.interior ?? interiorPlan.price;
    return `Free to design — ₹${amount} once when you download`;
  }, [interiorPlan, prices]);

  const onUploadPlan = (file?: File) => {
    if (!file) return;
    if (uploadedBlobRef.current) URL.revokeObjectURL(uploadedBlobRef.current);
    const url = URL.createObjectURL(file); uploadedBlobRef.current = url; setPlanUrl(url);
  };
  const planBlob = async (): Promise<Blob> => {
    const res = await fetch(planUrl); if (!res.ok) throw new Error('Could not read the plan image.'); return res.blob();
  };

  const run = async (label: string, fn: () => Promise<void>) => { setErr(''); setNote(''); setBusy(label); try { await fn(); } catch (e: any) { if (e?.message) setErr(e.message); } finally { setBusy(''); } };

  // ---- interior ----
  const freeInterior = () => run('free-int', async () => {
    if (!planUrl) throw new Error('Choose or upload a plan image first.');
    const li = await loadImage(planUrl);
    const W = 1080, H = 1080, c = document.createElement('canvas'); c.width = W; c.height = H;
    const ctx = c.getContext('2d')!; const [accent, bg] = STYLE_PALETTE[style] || STYLE_PALETTE.modern;
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.beginPath(); ctx.rect(60, 150, W - 120, H - 320); ctx.clip(); drawCoverZoom(ctx, li.img, W, H, 1.02); ctx.restore();
    li.revoke();
    ctx.fillStyle = accent; ctx.fillRect(0, 0, W, 120);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 54px Arial'; ctx.textBaseline = 'middle';
    ctx.fillText(`${(ROOMS.find((r) => r.key === room)?.label) || 'Interior'} · ${(STYLES.find((s) => s.key === style)?.label) || ''}`, 60, 60);
    ctx.fillStyle = accent; ctx.font = 'bold 40px Arial';
    ctx.fillText(selected?.projectName || selected?.societyName || 'Your project', 60, H - 100);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, 'image/png'));
    if (blob) { const url = URL.createObjectURL(blob); setInteriors((x) => [{ url, ai: false }, ...x]); setNote('Free styled preview added.'); }
  });

  // Generating AI interiors is free; the single charge is at download (like the
  // Banner & Brochure studio) — so builders can try several looks without paying.
  const aiInterior = () => run('ai-int', async () => {
    if (!planUrl) throw new Error('Choose or upload a plan image first.');
    const fd = new FormData();
    fd.append('file', await planBlob(), 'plan.png');
    fd.append('style', style); fd.append('room', room); fd.append('notes', notes);
    const res = await fetch(`${API_BASE}/ads/interior`, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }, body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not generate the interior.');
    setInteriors((x) => [{ url: absUrl(data.url), ai: true }, ...x]);
    setNote('AI interior render ready — you are only charged once, when you download it.');
  });

  // Download an interior. Free styled previews are free; an AI render is charged
  // once (the first time it is downloaded), then that same render stays free.
  const downloadInterior = (idx: number) => run(`dl-${idx}`, async () => {
    const it = interiors[idx]; if (!it) return;
    if (it.ai && !it.paid) {
      if (!(await authorizeCreativeDownload('interior', { onNote: setNote }))) return;
      setInteriors((x) => x.map((v, i) => (i === idx ? { ...v, paid: true } : v)));
      refreshPlans();
    }
    const blob = await (await fetch(it.url)).blob();
    downloadBlob(blob, `${slug(selected?.projectName || 'home')}-interior-${(ROOMS.find((r) => r.key === room)?.key) || 'room'}.png`);
  });

  // ---- walkthrough ----
  const freeWalk = () => run('free-walk', async () => {
    const urls = [planUrl, ...interiors.map((i) => i.url)].filter(Boolean);
    if (!urls.length) throw new Error('Add a plan image or generate some interiors first.');
    const imgs = (await Promise.all(urls.map((u) => loadImage(u).catch(() => null)))).filter(Boolean) as { img: HTMLImageElement; revoke: () => void }[];
    const W = 1080, H = 1080, c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d')!;
    const fps = 30, perSec = 3, mime = pickMime();
    const stream = (c as any).captureStream(fps);
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: BlobPart[] = []; rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise<void>((r) => { rec.onstop = () => r(); });
    const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    rec.start();
    for (const li of imgs) {
      const frames = perSec * fps;
      for (let f = 0; f < frames; f++) { ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, W, H); drawCoverZoom(ctx, li.img, W, H, 1 + 0.14 * (f / frames)); await nextFrame(); }
    }
    rec.stop(); await stopped; imgs.forEach((li) => li.revoke());
    const blob = new Blob(chunks, { type: mime || 'video/webm' });
    downloadBlob(blob, `${slug(selected?.projectName || 'home')}-walkthrough.${mime.includes('mp4') ? 'mp4' : 'webm'}`);
    setNote('Free slideshow walkthrough downloaded.');
  });

  const aiWalk = () => run('ai-walk', async () => {
    if (!planUrl) throw new Error('Choose or upload a plan image first.');
    const pay = await payForGeneration('walkthrough', { onNote: setNote });
    if (!pay.ok) return;
    const seed = interiors[0]?.url || planUrl;
    const fd = new FormData();
    try { fd.append('file', await (await fetch(seed)).blob(), 'seed.png'); } catch { /* seed optional */ }
    fd.append('style', style); fd.append('notes', notes); fd.append('aspect', 'landscape');
    Object.entries(pay.fields).forEach(([k, v]) => fd.append(k, v));
    const res = await fetch(`${API_BASE}/ads/walkthrough/start`, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }, body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not start the walkthrough.');
    refreshPlans();
    // poll (Veo takes a couple of minutes)
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 6000));
      setNote(`Generating AI walkthrough… (${i * 6}s)`);
      const pr = await fetch(`${API_BASE}/ads/walkthrough/poll?op=${encodeURIComponent(data.op)}`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
      const pd = await pr.json().catch(() => ({}));
      if (!pr.ok) throw new Error(pd.error || 'Walkthrough failed.');
      if (pd.done) { setWalkUrl(absUrl(pd.url)); setNote('AI walkthrough ready.'); return; }
    }
    throw new Error('The walkthrough is taking longer than expected — try again shortly.');
  });

  if (!listings.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h1 className="text-2xl font-black text-slate-950">Interior Design & Walkthrough</h1>
        <p className="mt-2 text-sm text-slate-600">Post a project with a floor/flat plan first — then generate interior designs and a walkthrough here.</p>
      </div>
    );
  }

  return (
    <div>
      <h1 className="flex items-center gap-2 text-2xl font-black text-slate-950"><Sofa size={22} className="text-[#0AA6A6]" /> Interior Design & Walkthrough</h1>
      <p className="mb-4 mt-1 text-sm text-slate-600">Pick a project plan, then generate AI interior designs and a walkthrough video — or use the free versions.</p>

      {/* project picker */}
      <div className="mb-4 flex flex-wrap gap-2">
        {listings.map((p) => {
          const id = String(p._id || p.id); const active = id === selectedId;
          return (
            <button key={id} type="button" onClick={() => setSelectedId(id)}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${active ? 'border-[#0AA6A6] bg-[#0AA6A6]/10 text-slate-900' : 'border-slate-200 bg-white text-slate-600'}`}>
              <span className="max-w-[12rem] truncate font-semibold">{p.projectName || p.societyName}</span>
              {active && <Check size={16} className="text-[#0AA6A6]" />}
            </button>
          );
        })}
      </div>

      {!selected ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-500">Pick a project above to start.</div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* left: plan + controls */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="mb-2 flex items-center gap-1 text-sm font-bold text-slate-800"><ImageIcon size={15} /> Floor / flat plan</p>
            <div className="mb-2 flex flex-wrap gap-2">
              {planImages.map((u) => (
                <button key={u} type="button" onClick={() => setPlanUrl(u)} className={`overflow-hidden rounded-lg border-2 ${planUrl === u ? 'border-[#0AA6A6]' : 'border-slate-200'}`}>
                  <img src={u} alt="Plan" className="h-20 w-20 bg-slate-50 object-contain" />
                </button>
              ))}
              <button type="button" onClick={() => uploadRef.current?.click()} className="flex h-20 w-20 items-center justify-center rounded-lg border-2 border-dashed border-slate-300 text-xs font-semibold text-slate-500">Upload</button>
              <input ref={uploadRef} type="file" accept="image/*" className="hidden" onChange={(e) => { onUploadPlan(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            {planUrl && <img src={planUrl} alt="Selected plan" className="mb-3 max-h-56 w-full rounded-lg bg-slate-50 object-contain" />}

            <div className="mb-2 grid grid-cols-2 gap-2">
              <label className="text-[11px] font-semibold text-slate-600">Room
                <select value={room} onChange={(e) => setRoom(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-sm">
                  {ROOMS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                </select>
              </label>
              <label className="text-[11px] font-semibold text-slate-600">Style
                <select value={style} onChange={(e) => setStyle(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-sm">
                  {STYLES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </label>
            </div>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Extra notes (optional): colours, furniture…" className="mb-3 w-full rounded border border-slate-300 px-2 py-1.5 text-sm" />

            {err && <p className="mb-2 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
            {note && <p className="mb-2 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{note}</p>}

            <div className="space-y-2">
              <div className="rounded-lg border border-slate-200 p-2">
                <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><Sparkles size={13} className="text-[#0AA6A6]" /> Interior design</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={!!busy} onClick={aiInterior} className="rounded-lg bg-[#0AA6A6] px-3 py-1.5 text-sm font-bold text-white disabled:opacity-60">{busy === 'ai-int' ? 'Generating…' : 'Generate AI interior'}</button>
                  <button type="button" disabled={!!busy} onClick={freeInterior} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700 disabled:opacity-60">{busy === 'free-int' ? 'Working…' : 'Free styled preview'}</button>
                  <span className="text-xs text-slate-500">{interiorDownloadLabel}</span>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 p-2">
                <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><Film size={13} className="text-[#0AA6A6]" /> Walkthrough video</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={!!busy} onClick={aiWalk} className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-60">{busy === 'ai-walk' ? 'Generating…' : 'AI walkthrough (Veo)'}</button>
                  <button type="button" disabled={!!busy} onClick={freeWalk} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700 disabled:opacity-60">{busy === 'free-walk' ? 'Recording…' : 'Free slideshow walkthrough'}</button>
                  <span className="text-xs text-slate-500">{creativePriceLabel(walkPlan, prices, 'walkthrough')}</span>
                </div>
              </div>
            </div>
          </div>

          {/* right: results */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="mb-2 text-sm font-bold text-slate-800">Results</p>
            {walkUrl && (
              <div className="mb-3">
                <video src={walkUrl} controls className="w-full rounded-lg bg-black" />
                <a href={walkUrl} download className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-[#0AA6A6]"><Download size={13} /> Download walkthrough</a>
              </div>
            )}
            {!interiors.length && !walkUrl && <p className="text-sm text-slate-400">Your interior renders and walkthrough will appear here.</p>}
            <div className="grid grid-cols-2 gap-2">
              {interiors.map((it, i) => (
                <div key={i} className="overflow-hidden rounded-lg border border-slate-200">
                  <img src={it.url} alt="Interior" className="h-40 w-full object-cover" />
                  <div className="flex items-center gap-1 px-2 py-1">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${it.ai ? 'bg-teal-100 text-teal-700' : 'bg-slate-100 text-slate-600'}`}>{it.ai ? 'AI' : 'Preview'}</span>
                    {it.ai && it.paid && <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">Paid</span>}
                    <button type="button" disabled={!!busy} onClick={() => downloadInterior(i)} className="ml-auto inline-flex items-center gap-0.5 text-[11px] font-bold text-[#0AA6A6] disabled:opacity-60"><Download size={12} /> Download</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
