// Interior Design & Walkthrough studio. From a project's floor/flat plan image the
// builder: (1) optionally marks one flat on a full project plan, (2) generates a
// 3D isometric "dollhouse" view and confirms it, then (3) generates photorealistic
// interior renders (seeded from the confirmed 3D view) and an AI walkthrough video.
// AI generations are METERED — each is charged the actual API cost x markup to the
// builder's HomeFeet balance. The 3D view is free; the client-side styled preview
// and slideshow walkthrough are free too.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Sofa, Film, Download, Image as ImageIcon, Sparkles, Check, Box, Crop } from 'lucide-react';
import { API_BASE, API_ORIGIN } from '../lib/api';
import { loadImage, downloadBlob } from '../lib/creatives';

const absUrl = (u: string) => (!u ? '' : /^https?:|^blob:/i.test(u) ? u : `${API_ORIGIN}${u}`);
const slug = (s: string) => String(s || 'home').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'home';
const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

type Rect = { x: number; y: number; w: number; h: number }; // fractions 0..1 of the plan image
type Charge = { amount?: number } | undefined;
type AiRates = { perImage: number; perSecond: number; walkthrough: number; walkthroughSeconds: number; currency: string };

const STYLES = [
  { key: 'modern', label: 'Modern' }, { key: 'minimal', label: 'Minimalist' }, { key: 'luxury', label: 'Luxury' },
  { key: 'scandinavian', label: 'Scandinavian' }, { key: 'indian', label: 'Modern Indian' },
  { key: 'industrial', label: 'Industrial' }, { key: 'classic', label: 'Classic' }, { key: 'cozy', label: 'Cozy' }
];
const ROOMS = [
  { key: 'all', label: 'All rooms' },
  { key: 'living', label: 'Living room' }, { key: 'bedroom', label: 'Bedroom' }, { key: 'kitchen', label: 'Kitchen' },
  { key: 'dining', label: 'Dining' }, { key: 'bathroom', label: 'Bathroom' }, { key: 'balcony', label: 'Balcony' },
  { key: 'utility', label: 'Utility' }, { key: 'full', label: 'Whole home' }
];
// Rooms generated when "All rooms" is chosen (each is one metered render).
const ALL_ROOMS = ['living', 'bedroom', 'kitchen', 'dining', 'bathroom', 'balcony', 'utility'];
const roomLabel = (k: string) => ROOMS.find((r) => r.key === k)?.label || k;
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
  const [room, setRoom] = useState('all');
  const [notes, setNotes] = useState('');

  // mark-the-flat (crop) + 3D isometric confirm step
  const planWrapRef = useRef<HTMLDivElement>(null);
  const planImgRef = useRef<HTMLImageElement>(null);
  const markStartRef = useRef<{ x: number; y: number } | null>(null);
  const [markMode, setMarkMode] = useState(false);
  const [markRect, setMarkRect] = useState<Rect | null>(null);
  const [draftRect, setDraftRect] = useState<Rect | null>(null);
  const [plan3dUrl, setPlan3dUrl] = useState('');
  const [plan3dConfirmed, setPlan3dConfirmed] = useState(false);

  const [interiors, setInteriors] = useState<{ url: string; ai: boolean; room?: string }[]>([]);
  const [walkUrl, setWalkUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [rates, setRates] = useState<AiRates | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/ads/ai-studio/rates`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null)).then((d) => d && setRates(d)).catch(() => {});
  }, []);
  // New project → reset the plan, the marked flat, the 3D view and the results.
  useEffect(() => {
    setPlanUrl(planImages[0] || ''); setInteriors([]); setWalkUrl('');
    setMarkMode(false); setMarkRect(null); setDraftRect(null); setPlan3dUrl(''); setPlan3dConfirmed(false);
  }, [selectedId]);
  // Changing the chosen plan invalidates the marked flat and the 3D view.
  useEffect(() => { setMarkRect(null); setDraftRect(null); setPlan3dUrl(''); setPlan3dConfirmed(false); setMarkMode(false); }, [planUrl]);
  useEffect(() => () => { if (uploadedBlobRef.current) URL.revokeObjectURL(uploadedBlobRef.current); }, []);

  const money = (n?: number) => `₹${Number(n || 0).toFixed(2).replace(/\.00$/, '')}`;
  const interiorCost = rates
    ? (room === 'all'
      ? `~${money(rates.perImage * ALL_ROOMS.length)} for all ${ALL_ROOMS.length} rooms · from your HomeFeet balance`
      : `~${money(rates.perImage)} per render · from your HomeFeet balance`)
    : 'Charged per render to your HomeFeet balance';
  const walkCost = rates ? `~${money(rates.walkthrough)} per ${rates.walkthroughSeconds}s video · from your HomeFeet balance` : 'Charged per video to your HomeFeet balance';
  const chargeNote = (prefix: string, charge: Charge) =>
    charge && Number(charge.amount) > 0 ? `${prefix} — ${money(charge.amount)} charged to your HomeFeet balance.` : `${prefix}.`;

  const onUploadPlan = (file?: File) => {
    if (!file) return;
    if (uploadedBlobRef.current) URL.revokeObjectURL(uploadedBlobRef.current);
    const url = URL.createObjectURL(file); uploadedBlobRef.current = url; setPlanUrl(url);
  };
  // The displayed plan is letterboxed (object-contain), so the image CONTENT occupies
  // only part of the <img> box. This maps between the box and the actual image content,
  // so a box drawn on screen crops the right region of the real plan.
  const containBox = () => {
    const el = planImgRef.current; if (!el) return null;
    const boxW = el.clientWidth, boxH = el.clientHeight;
    const natW = el.naturalWidth || boxW, natH = el.naturalHeight || boxH;
    if (!boxW || !boxH || !natW || !natH) return null;
    const scale = Math.min(boxW / natW, boxH / natH) || 1;
    const contentW = natW * scale, contentH = natH * scale;
    return { boxW, boxH, contentW, contentH, offX: (boxW - contentW) / 2, offY: (boxH - contentH) / 2 };
  };
  // The nearest aspect the image model supports, so a wide flat renders wide.
  const pickAspect = (ratio: number) => {
    const list: [string, number][] = [['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9], ['9:16', 9 / 16], ['3:2', 3 / 2], ['2:3', 2 / 3]];
    return list.reduce((best, a) => (Math.abs(a[1] - ratio) < Math.abs(best[1] - ratio) ? a : best))[0];
  };
  const cropAspect = (): string => {
    const el = planImgRef.current; const natW = el?.naturalWidth || 1, natH = el?.naturalHeight || 1;
    const w = (markRect ? markRect.w : 1) * natW, h = (markRect ? markRect.h : 1) * natH;
    return pickAspect(h > 0 ? w / h : 1);
  };

  // The plan cropped to the marked flat (or the whole image when nothing is marked).
  // markRect is in image-content fractions, so it maps straight onto the real pixels.
  const cropPlanBlob = async (): Promise<Blob> => {
    const li = await loadImage(planUrl);
    const iw = li.img.naturalWidth, ih = li.img.naturalHeight;
    let sx = 0, sy = 0, sw = iw, sh = ih;
    if (markRect) {
      sx = Math.round(markRect.x * iw); sy = Math.round(markRect.y * ih);
      sw = Math.round(markRect.w * iw); sh = Math.round(markRect.h * ih);
    }
    const c = document.createElement('canvas'); c.width = Math.max(1, sw); c.height = Math.max(1, sh);
    c.getContext('2d')!.drawImage(li.img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    li.revoke();
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    if (!blob) throw new Error('Could not read the plan image.');
    return blob;
  };
  // Seed for interior / walkthrough: the confirmed 3D view when there is one.
  const seedBlob = async (): Promise<Blob> =>
    (plan3dConfirmed && plan3dUrl) ? (await fetch(plan3dUrl)).blob() : cropPlanBlob();

  const run = async (label: string, fn: () => Promise<void>) => { setErr(''); setNote(''); setBusy(label); try { await fn(); } catch (e: any) { if (e?.message) setErr(e.message); } finally { setBusy(''); } };

  // ---- mark the flat (drag a box on the plan) ---- coords are image-CONTENT fractions
  const pt = (e: React.PointerEvent) => {
    const el = planImgRef.current, cb = containBox();
    if (!el || !cb || !cb.contentW) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    const ex = e.clientX - r.left - cb.offX, ey = e.clientY - r.top - cb.offY;
    return { x: Math.max(0, Math.min(1, ex / cb.contentW)), y: Math.max(0, Math.min(1, ey / cb.contentH)) };
  };
  const startMark = (e: React.PointerEvent) => { if (!markMode) return; markStartRef.current = pt(e); setDraftRect(null); setMarkRect(null); (e.target as Element).setPointerCapture?.(e.pointerId); };
  const moveMark = (e: React.PointerEvent) => {
    if (!markMode || !markStartRef.current) return;
    const a = markStartRef.current, b = pt(e);
    setDraftRect({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
  };
  const endMark = () => {
    if (draftRect && draftRect.w > 0.04 && draftRect.h > 0.04) { setMarkRect(draftRect); setMarkMode(false); setNote('Flat marked — now generate the 3D view.'); }
    markStartRef.current = null; setDraftRect(null);
  };
  // Draw the overlay back over the letterboxed image content (content fractions -> box %).
  const rectStyle = (r: Rect): React.CSSProperties => {
    const cb = containBox();
    if (!cb || !cb.boxW) return { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` };
    return {
      left: `${((cb.offX + r.x * cb.contentW) / cb.boxW) * 100}%`,
      top: `${((cb.offY + r.y * cb.contentH) / cb.boxH) * 100}%`,
      width: `${((r.w * cb.contentW) / cb.boxW) * 100}%`,
      height: `${((r.h * cb.contentH) / cb.boxH) * 100}%`
    };
  };
  const shownRect = draftRect || markRect;

  // ---- 3D isometric view (free confirm step) ----
  const gen3d = () => run('plan3d', async () => {
    if (!planUrl) throw new Error('Choose or upload a plan image first.');
    const fd = new FormData();
    fd.append('file', await cropPlanBlob(), 'plan.png');
    fd.append('aspect', cropAspect());
    if (notes) fd.append('notes', notes);
    const res = await fetch(`${API_BASE}/ads/interior/plan3d`, { method: 'POST', headers: authHeaders(), body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not generate the 3D view.');
    setPlan3dUrl(absUrl(data.url)); setPlan3dConfirmed(false);
    setNote('3D view ready — check it, then confirm to design accurate interiors from it.');
  });
  const confirm3d = () => { setPlan3dConfirmed(true); setErr(''); setNote('Confirmed — interiors and the walkthrough will follow this 3D layout.'); };

  // ---- interior ----
  const freeInterior = () => run('free-int', async () => {
    if (!planUrl) throw new Error('Choose or upload a plan image first.');
    const rk = room === 'all' ? 'living' : room; // the free preview is a single styled card
    const li = await loadImage((plan3dConfirmed && plan3dUrl) || planUrl);
    const W = 1080, H = 1080, c = document.createElement('canvas'); c.width = W; c.height = H;
    const ctx = c.getContext('2d')!; const [accent, bg] = STYLE_PALETTE[style] || STYLE_PALETTE.modern;
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.beginPath(); ctx.rect(60, 150, W - 120, H - 320); ctx.clip(); drawCoverZoom(ctx, li.img, W, H, 1.02); ctx.restore();
    li.revoke();
    ctx.fillStyle = accent; ctx.fillRect(0, 0, W, 120);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 54px Arial'; ctx.textBaseline = 'middle';
    ctx.fillText(`${roomLabel(rk)} · ${(STYLES.find((s) => s.key === style)?.label) || ''}`, 60, 60);
    ctx.fillStyle = accent; ctx.font = 'bold 40px Arial';
    ctx.fillText(selected?.projectName || selected?.societyName || 'Your project', 60, H - 100);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, 'image/png'));
    if (blob) { const url = URL.createObjectURL(blob); setInteriors((x) => [{ url, ai: false, room: rk }, ...x]); setNote('Free styled preview added.'); }
  });

  // Generate interiors from the (confirmed) 3D view — one render per room. "All rooms"
  // loops every room; each render is one metered charge to the HomeFeet balance.
  const aiInterior = () => run('ai-int', async () => {
    if (!planUrl && !plan3dUrl) throw new Error('Choose or upload a plan image first.');
    const roomsToDo = room === 'all' ? ALL_ROOMS : [room];
    if (room === 'all') {
      const est = rates ? money(rates.perImage * roomsToDo.length) : `${roomsToDo.length} renders`;
      if (!window.confirm(`Generate interiors for all ${roomsToDo.length} rooms from the 3D view? About ${est} will be charged to your HomeFeet balance.`)) return;
    }
    const seed = await seedBlob(); // same reference image for every room
    let total = 0, made = 0;
    for (let i = 0; i < roomsToDo.length; i++) {
      const rk = roomsToDo[i];
      if (roomsToDo.length > 1) setNote(`Generating ${roomLabel(rk)}… (${i + 1}/${roomsToDo.length})`);
      const fd = new FormData();
      fd.append('file', seed, 'plan.png');
      fd.append('style', style); fd.append('room', rk); fd.append('notes', notes);
      const res = await fetch(`${API_BASE}/ads/interior`, { method: 'POST', headers: authHeaders(), body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (made === 0) throw new Error(data.error || 'Could not generate the interior.');
        setErr(`${data.error || 'Some rooms could not be generated.'} (stopped after ${made})`);
        break;
      }
      setInteriors((x) => [{ url: absUrl(data.url), ai: true, room: rk }, ...x]);
      total += Number(data.charge?.amount) || 0; made++;
    }
    setNote(made > 1
      ? `Generated ${made} room interiors — ${money(total)} charged to your HomeFeet balance.`
      : chargeNote('Interior render ready', { amount: total }));
  });

  // Downloads are free (the charge was already taken when it was generated).
  const downloadInterior = (idx: number) => run(`dl-${idx}`, async () => {
    const it = interiors[idx]; if (!it) return;
    const blob = await (await fetch(it.url)).blob();
    downloadBlob(blob, `${slug(selected?.projectName || 'home')}-interior-${it.room || 'room'}.png`);
  });

  // ---- walkthrough ----
  const freeWalk = () => run('free-walk', async () => {
    const urls = [(plan3dConfirmed && plan3dUrl) || planUrl, ...interiors.map((i) => i.url)].filter(Boolean);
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

  // AI walkthrough — charged the actual video cost to the HomeFeet balance on finish.
  const aiWalk = () => run('ai-walk', async () => {
    if (!planUrl && !plan3dUrl) throw new Error('Choose or upload a plan image first.');
    const seed = interiors[0]?.url || (plan3dConfirmed && plan3dUrl) || planUrl;
    const fd = new FormData();
    try { fd.append('file', await (await fetch(seed)).blob(), 'seed.png'); } catch { /* seed optional */ }
    fd.append('style', style); fd.append('notes', notes); fd.append('aspect', 'landscape');
    const res = await fetch(`${API_BASE}/ads/walkthrough/start`, { method: 'POST', headers: authHeaders(), body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not start the walkthrough.');
    // poll (Veo takes a couple of minutes)
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 6000));
      setNote(`Generating AI walkthrough… (${i * 6}s)`);
      const pr = await fetch(`${API_BASE}/ads/walkthrough/poll?op=${encodeURIComponent(data.op)}`, { headers: authHeaders() });
      const pd = await pr.json().catch(() => ({}));
      if (!pr.ok) throw new Error(pd.error || 'Walkthrough failed.');
      if (pd.done) { setWalkUrl(absUrl(pd.url)); setNote(chargeNote('AI walkthrough ready', pd.charge)); return; }
    }
    throw new Error('The walkthrough is taking longer than expected — try again shortly.');
  });

  const downloadWalk = () => run('dl-walk', async () => {
    if (!walkUrl) return;
    const blob = await (await fetch(walkUrl)).blob();
    const mime = blob.type || 'video/mp4';
    downloadBlob(blob, `${slug(selected?.projectName || 'home')}-walkthrough.${mime.includes('webm') ? 'webm' : 'mp4'}`);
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
      <p className="mb-4 mt-1 text-sm text-slate-600">Mark one flat on the plan → generate a 3D view → confirm it → design accurate interiors and a walkthrough. AI generations are charged to your HomeFeet balance by actual usage.</p>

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

            {planUrl && (
              <div
                ref={planWrapRef}
                className={`relative mb-2 w-full select-none ${markMode ? 'cursor-crosshair' : ''}`}
                onPointerDown={startMark} onPointerMove={moveMark} onPointerUp={endMark}
              >
                <img ref={planImgRef} src={planUrl} alt="Selected plan" draggable={false} className="block max-h-56 w-full rounded-lg bg-slate-50 object-contain" />
                {shownRect && shownRect.w > 0 && (
                  <div className="pointer-events-none absolute rounded border-2 border-[#0AA6A6] bg-[#0AA6A6]/15" style={rectStyle(shownRect)} />
                )}
                {markMode && !shownRect && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-slate-900/10 text-xs font-bold text-slate-700">Drag a box around the flat</div>
                )}
              </div>
            )}

            {planUrl && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <button type="button" disabled={!!busy} onClick={() => { setMarkMode((m) => !m); setDraftRect(null); }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold ${markMode ? 'border-[#0AA6A6] bg-[#0AA6A6]/10 text-[#0AA6A6]' : 'border-slate-300 text-slate-700'}`}>
                  <Crop size={12} /> {markMode ? 'Marking… (drag on the plan)' : markRect ? 'Re-mark the flat' : 'Mark the flat'}
                </button>
                {markRect && !markMode && <button type="button" onClick={() => setMarkRect(null)} className="text-xs font-bold text-slate-500 underline">Clear</button>}
                <span className="text-[11px] text-slate-500">Uploaded the whole project plan? Mark the one flat to render.</span>
              </div>
            )}

            {/* 3D isometric step */}
            <div className="mb-3 rounded-lg border border-slate-200 p-2">
              <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><Box size={13} className="text-[#0AA6A6]" /> 3D isometric view <span className="font-semibold text-emerald-600">· free</span></p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={!!busy || !planUrl} onClick={gen3d} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-60">{busy === 'plan3d' ? 'Generating…' : plan3dUrl ? 'Regenerate 3D view' : 'Generate 3D view'}</button>
                <span className="text-[11px] text-slate-500">Check the layout, then confirm — interiors are built from it for accuracy.</span>
              </div>
              {plan3dUrl && (
                <div className="mt-2">
                  <img src={plan3dUrl} alt="3D isometric view" className="max-h-56 w-full rounded-lg border border-slate-200 bg-slate-50 object-contain" />
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {plan3dConfirmed
                      ? <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700"><Check size={12} /> Confirmed — used for interiors</span>
                      : <button type="button" disabled={!!busy} onClick={confirm3d} className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white disabled:opacity-60">Use this &amp; design interiors</button>}
                    <a href={plan3dUrl} download className="text-[11px] font-bold text-[#0AA6A6]">Download 3D view</a>
                  </div>
                </div>
              )}
            </div>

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
            {!plan3dConfirmed && plan3dUrl && <p className="mb-2 rounded bg-amber-50 px-3 py-2 text-xs text-amber-700">Tip: confirm the 3D view above so interiors match the real layout.</p>}

            <div className="space-y-2">
              <div className="rounded-lg border border-slate-200 p-2">
                <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><Sparkles size={13} className="text-[#0AA6A6]" /> Interior design</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={!!busy} onClick={aiInterior} className="rounded-lg bg-[#0AA6A6] px-3 py-1.5 text-sm font-bold text-white disabled:opacity-60">{busy === 'ai-int' ? 'Generating…' : room === 'all' ? 'Generate Interior (all rooms)' : 'Generate Interior'}</button>
                  <button type="button" disabled={!!busy} onClick={freeInterior} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700 disabled:opacity-60">{busy === 'free-int' ? 'Working…' : 'Free styled preview'}</button>
                  <span className="text-xs text-slate-500">{interiorCost}</span>
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 p-2">
                <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><Film size={13} className="text-[#0AA6A6]" /> Walkthrough video</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={!!busy} onClick={aiWalk} className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-60">{busy === 'ai-walk' ? 'Generating…' : 'AI walkthrough (Veo)'}</button>
                  <button type="button" disabled={!!busy} onClick={freeWalk} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700 disabled:opacity-60">{busy === 'free-walk' ? 'Recording…' : 'Free slideshow walkthrough'}</button>
                  <span className="text-xs text-slate-500">{walkCost}</span>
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
                <button type="button" disabled={!!busy} onClick={downloadWalk} className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-[#0AA6A6] disabled:opacity-60"><Download size={13} /> {busy === 'dl-walk' ? 'Preparing…' : 'Download walkthrough'}</button>
              </div>
            )}
            {!interiors.length && !walkUrl && <p className="text-sm text-slate-400">Your interior renders and walkthrough will appear here.</p>}
            <div className="grid grid-cols-2 gap-2">
              {interiors.map((it, i) => (
                <div key={i} className="overflow-hidden rounded-lg border border-slate-200">
                  <img src={it.url} alt="Interior" className="h-40 w-full object-cover" />
                  <div className="flex items-center gap-1 px-2 py-1">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${it.ai ? 'bg-teal-100 text-teal-700' : 'bg-slate-100 text-slate-600'}`}>{it.ai ? 'AI' : 'Preview'}</span>
                    {it.room && <span className="truncate text-[10px] font-semibold text-slate-600">{roomLabel(it.room)}</span>}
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
