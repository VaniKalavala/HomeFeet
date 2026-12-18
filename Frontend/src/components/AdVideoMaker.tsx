// AD Video Maker: make a property ad video in the browser from photos and
// video clips, with company / project logos placed anywhere, offer text, phone number, a recorded
// voice-over and background music. Exports an MP4 (or WebM on older browsers).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Film, ImagePlus, Mic, Music, Pause, Play, Square, Trash2, Upload, Wand2 } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { AD_TRACKS, renderAdTrack } from '../lib/adMusic';

type Clip = { id: string; kind: 'image' | 'video'; name: string; url: string; el: HTMLImageElement | HTMLVideoElement; duration: number; maxDuration: number };
type Seg = { kind: 'image' | 'video' | 'end'; clip?: Clip; start: number; duration: number; index: number };
type Format = 'square' | 'portrait' | 'landscape';
type Corner = 'tl' | 'tr' | 'bl' | 'br';
type UploadedTrack = { id: string; title: string; mood: string; url: string };

const SIZES: Record<Format, [number, number, string]> = {
  square: [1080, 1080, 'Square 1:1 (Feed)'],
  portrait: [1080, 1920, 'Vertical 9:16 (Reels, Stories, WhatsApp Status)'],
  landscape: [1920, 1080, 'Wide 16:9 (YouTube)']
};
const THEMES: Record<string, [string, string, string]> = {
  teal: ['#0d9488', '#0e7490', 'Teal'], gold: ['#b45309', '#d97706', 'Gold'], red: ['#be123c', '#e11d48', 'Red'],
  blue: ['#1d4ed8', '#0369a1', 'Blue'], dark: ['#0f172a', '#334155', 'Dark']
};
const XFADE = 0.6;
const MAX_CLIPS = 20;

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const uid = () => Math.random().toString(36).slice(2, 10);

const pickMime = () => {
  if (typeof MediaRecorder === 'undefined') return '';
  return ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m)) || '';
};

const buildTimeline = (clips: Clip[], endCard: boolean, endDur: number) => {
  const list: Array<{ kind: Seg['kind']; clip?: Clip; duration: number }> = clips.map((c) => ({ kind: c.kind, clip: c, duration: c.duration }));
  if (endCard) list.push({ kind: 'end', duration: endDur });
  const segs: Seg[] = [];
  let t = 0;
  list.forEach((item, index) => {
    if (index > 0) t -= XFADE;
    segs.push({ ...item, start: Math.max(0, t), index });
    t = Math.max(0, t) + item.duration;
  });
  return { segs, total: Math.max(0, t) };
};

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
};

const wrap = (ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines = 3) => {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxW && line) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines);
};

const drawCover = (ctx: CanvasRenderingContext2D, el: HTMLImageElement | HTMLVideoElement, W: number, H: number, zoom: number, panX: number, panY: number) => {
  const iw = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
  const ih = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
  if (!iw || !ih) return;
  const scale = Math.max(W / iw, H / ih) * zoom;
  const dw = iw * scale, dh = ih * scale;
  const x = (W - dw) / 2 + panX * (dw - W) / 2;
  const y = (H - dh) / 2 + panY * (dh - H) / 2;
  ctx.drawImage(el, x, y, dw, dh);
};

// A logo on the video. x, y = its centre as a share of the width / height, so
// it can sit anywhere (drag it on the preview) and keeps its place in any size.
type LogoKind = 'company' | 'project';
type LogoItem = { kind: LogoKind; url: string; img: HTMLImageElement; x: number; y: number; size: number; bg: boolean };
type Overlay = { title: string; company: string; offer: string; phone: string; theme: string; logos: LogoItem[]; offerPos: 'top' | 'bottom' };

const logoBox = (l: { img: HTMLImageElement; size: number; x: number; y: number }, W: number, H: number) => {
  const m = Math.min(W, H); const size = m * l.size;
  const r = l.img.naturalWidth && l.img.naturalHeight ? l.img.naturalWidth / l.img.naturalHeight : 1;
  const w = r >= 1 ? size * Math.min(r, 2.4) : size * r; const h = r >= 1 ? w / r : size;
  return { x: l.x * W - w / 2, y: l.y * H - h / 2, w, h };
};
// Centre for a corner preset (bottom corners sit above the name and phone bar).
const cornerXY = (l: { img: HTMLImageElement; size: number }, corner: Corner, W: number, H: number) => {
  const m = Math.min(W, H); const b = logoBox({ ...l, x: 0, y: 0 }, W, H); const pad = m * 0.05;
  const x = corner.endsWith('l') ? pad + b.w / 2 : W - pad - b.w / 2;
  const y = corner.startsWith('t') ? pad + b.h / 2 : H - m * 0.11 - m * 0.12 - pad - b.h / 2;
  return { x: x / W, y: y / H };
};
const clampLogo = (l: LogoItem, W: number, H: number) => {
  const b = logoBox(l, W, H);
  return { ...l, x: Math.min(1 - b.w / 2 / W, Math.max(b.w / 2 / W, l.x)), y: Math.min(1 - b.h / 2 / H, Math.max(b.h / 2 / H, l.y)) };
};
const drawLogo = (ctx: CanvasRenderingContext2D, l: LogoItem, W: number, H: number) => {
  if (!l.img.naturalWidth) return;
  const m = Math.min(W, H); const b = logoBox(l, W, H);
  if (l.bg) { roundRect(ctx, b.x - m * 0.012, b.y - m * 0.012, b.w + m * 0.024, b.h + m * 0.024, m * 0.02); ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fill(); }
  ctx.drawImage(l.img, b.x, b.y, b.w, b.h);
};

const drawOverlays = (ctx: CanvasRenderingContext2D, W: number, H: number, o: Overlay, t: number) => {
  const [c1, c2] = THEMES[o.theme] || THEMES.teal;
  const m = Math.min(W, H);
  const pad = m * 0.035;
  const font = (px: number, weight = 800) => `${weight} ${Math.round(px)}px "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif`;
  const grad = (y0: number, y1: number) => { const g = ctx.createLinearGradient(0, y0, W, y1); g.addColorStop(0, c1); g.addColorStop(1, c2); return g; };
  const ease = Math.min(1, Math.max(0, t / 0.6));

  // phone bar at the bottom
  let bottom = H;
  if (o.phone.trim()) {
    const bh = m * 0.11;
    ctx.fillStyle = grad(H - bh, H);
    ctx.fillRect(0, H - bh, W, bh);
    ctx.fillStyle = '#fff'; ctx.font = font(m * 0.055); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`📞 Call ${o.phone.trim()}`, W / 2, H - bh / 2);
    bottom = H - bh;
  }
  // project name (large) and "by company" (small) above the phone bar
  if (o.title.trim() || o.company.trim()) {
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = font(m * 0.06);
    const lines = o.title.trim() ? wrap(ctx, o.title.trim(), W - pad * 2, 2) : [];
    const lh = m * 0.07;
    const companyH = o.company.trim() ? m * 0.05 : 0;
    let y = bottom - pad - companyH - Math.max(0, lines.length - 1) * lh;
    if (o.offerPos === 'bottom' && o.offer.trim()) y -= m * 0.16;
    ctx.shadowColor = 'rgba(0,0,0,.75)'; ctx.shadowBlur = m * 0.02;
    ctx.fillStyle = '#fff';
    lines.forEach((l, k) => ctx.fillText(l, pad, y + k * lh));
    if (o.company.trim()) {
      ctx.font = font(m * 0.036, 700);
      const cy = lines.length ? y + (lines.length - 1) * lh + companyH : y;
      ctx.fillText(`by ${o.company.trim()}`.slice(0, 70), pad, cy);
    }
    ctx.shadowBlur = 0;
  }
  // offer banner
  if (o.offer.trim()) {
    ctx.font = font(m * 0.05); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const lines = wrap(ctx, o.offer.trim(), W * 0.8, 2);
    const lh = m * 0.062;
    const bw = Math.min(W - pad * 2, Math.max(...lines.map((l) => ctx.measureText(l).width)) + m * 0.08);
    const bh = lines.length * lh + m * 0.04;
    // keep the top banner below any logo placed near the top
    const logoBottom = Math.max(0, ...o.logos.map((l) => logoBox(l, W, H)).filter((b) => b.y < H * 0.3).map((b) => b.y + b.h + m * 0.012));
    const yTop = o.offerPos === 'top' ? Math.max(pad, logoBottom + pad * 0.6) : bottom - pad - bh;
    const slide = (1 - ease) * (o.offerPos === 'top' ? -bh - yTop : bh + pad);
    ctx.save(); ctx.globalAlpha = ease; ctx.translate(0, slide);
    roundRect(ctx, (W - bw) / 2, yTop, bw, bh, m * 0.025);
    ctx.fillStyle = grad(yTop, yTop + bh); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = m * 0.004; ctx.stroke();
    ctx.fillStyle = '#fff';
    lines.forEach((l, k) => ctx.fillText(l, W / 2, yTop + m * 0.02 + lh / 2 + k * lh));
    ctx.restore();
  }
  // logos, wherever they were placed
  o.logos.forEach((l) => drawLogo(ctx, l, W, H));
};

const drawEndCard = (ctx: CanvasRenderingContext2D, W: number, H: number, o: Overlay) => {
  const [c1, c2] = THEMES[o.theme] || THEMES.teal;
  const m = Math.min(W, H);
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, c1); g.addColorStop(1, c2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const font = (px: number, weight = 800) => `${weight} ${Math.round(px)}px "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
  const company = o.logos.find((l) => l.kind === 'company');
  const project = o.logos.find((l) => l.kind === 'project');
  const boxed = (img: HTMLImageElement, size: number, cy: number) => {
    const b = logoBox({ img, size, x: 0.5, y: cy / H }, W, H);
    roundRect(ctx, b.x - m * 0.02, b.y - m * 0.02, b.w + m * 0.04, b.h + m * 0.04, m * 0.03);
    ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.fill();
    ctx.drawImage(img, b.x, b.y, b.w, b.h);
    ctx.fillStyle = '#fff';
    return b.h;
  };
  let y = H * (project && company ? 0.2 : 0.28);
  if (company) y += boxed(company.img, project ? 0.16 : 0.24, y) / 2 + m * 0.08;
  if (project) { y += logoBox({ img: project.img, size: 0.22, x: 0, y: 0 }, W, H).h / 2; y += boxed(project.img, 0.22, y) / 2 + m * 0.08; }
  else if (o.title.trim()) { ctx.font = font(m * 0.075); wrap(ctx, o.title.trim(), W * 0.86, 2).forEach((l) => { ctx.fillText(l, W / 2, y); y += m * 0.09; }); }
  if (!company && o.company.trim()) { ctx.font = font(m * 0.042, 600); ctx.fillText(`by ${o.company.trim()}`.slice(0, 60), W / 2, y); y += m * 0.08; }
  if (o.offer.trim()) { ctx.font = font(m * 0.05, 700); wrap(ctx, o.offer.trim(), W * 0.86, 3).forEach((l) => { ctx.fillText(l, W / 2, y); y += m * 0.065; }); }
  if (o.phone.trim()) {
    y += m * 0.04;
    ctx.font = font(m * 0.065);
    const text = `📞 ${o.phone.trim()}`;
    const bw = ctx.measureText(text).width + m * 0.1, bh = m * 0.12;
    roundRect(ctx, (W - bw) / 2, y - bh / 2, bw, bh, bh / 2); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.fillStyle = c1; ctx.fillText(text, W / 2, y);
  }
};

const AdVideoMaker: React.FC<{ isAdmin?: boolean }> = ({ isAdmin = false }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const [format, setFormat] = useState<Format>('square');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState(() => localStorage.getItem('builderCompanyName') || '');
  const [offer, setOffer] = useState('');
  const [phone, setPhone] = useState(() => localStorage.getItem('phone') || '');
  const [theme, setTheme] = useState('teal');
  const [logos, setLogos] = useState<LogoItem[]>([]);
  const dragRef = useRef<{ kind: LogoKind; dx: number; dy: number } | null>(null);
  const [hoverLogo, setHoverLogo] = useState(false);
  const [offerPos, setOfferPos] = useState<'top' | 'bottom'>('top');
  const [endCard, setEndCard] = useState(true);
  const [endDur, setEndDur] = useState(3);

  const [voiceBuf, setVoiceBuf] = useState<AudioBuffer | null>(null);
  const [voiceUrl, setVoiceUrl] = useState('');
  const [voiceStart, setVoiceStart] = useState(0.5);
  const [voiceVol, setVoiceVol] = useState(1);
  const [recording, setRecording] = useState(false);
  const [recSecs, setRecSecs] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);

  const [musicId, setMusicId] = useState('corporate-uplift');
  const [musicVol, setMusicVol] = useState(0.5);
  const [uploaded, setUploaded] = useState<UploadedTrack[]>([]);
  const [musicBusy, setMusicBusy] = useState('');
  const bufCache = useRef(new Map<string, AudioBuffer>());
  const previewSrc = useRef<AudioBufferSourceNode | null>(null);
  const [previewing, setPreviewing] = useState('');

  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ url: string; ext: string; size: number } | null>(null);
  const [msg, setMsg] = useState('');
  const acRef = useRef<AudioContext | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const [newTrack, setNewTrack] = useState<{ title: string; mood: string; file: File | null }>({ title: '', mood: '', file: null });

  const [W, H] = SIZES[format];
  const { segs, total } = useMemo(() => buildTimeline(clips, endCard, endDur), [clips, endCard, endDur]);
  const overlay: Overlay = { title, company, offer, phone, theme, logos, offerPos };
  const overlayRef = useRef(overlay); overlayRef.current = overlay;
  const segsRef = useRef(segs); segsRef.current = segs;

  const ac = () => {
    if (!acRef.current) acRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (acRef.current.state === 'suspended') acRef.current.resume();
    return acRef.current;
  };

  // ---- music library ----
  useEffect(() => {
    fetch(`${API_BASE}/ads/music`, { headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` } })
      .then((r) => r.json()).then((d) => setUploaded(d.tracks || [])).catch(() => {});
  }, []);

  const loadMusic = async (id: string): Promise<AudioBuffer | null> => {
    if (id === 'none') return null;
    if (bufCache.current.has(id)) return bufCache.current.get(id)!;
    setMusicBusy(id);
    try {
      let buf: AudioBuffer;
      if (id.startsWith('up:')) {
        const t = uploaded.find((x) => `up:${x.id}` === id);
        if (!t) return null;
        const data = await (await fetch(t.url)).arrayBuffer();
        buf = await ac().decodeAudioData(data);
      } else {
        buf = await renderAdTrack(id, 14);
      }
      bufCache.current.set(id, buf);
      return buf;
    } catch {
      setMsg('Could not load that music track. Please pick another.');
      return null;
    } finally {
      setMusicBusy('');
    }
  };

  const stopPreview = () => { try { previewSrc.current?.stop(); } catch { /* already stopped */ } previewSrc.current = null; setPreviewing(''); };
  const previewTrack = async (id: string) => {
    if (previewing === id) { stopPreview(); return; }
    stopPreview();
    const buf = await loadMusic(id);
    if (!buf) return;
    const ctx = ac(); const src = ctx.createBufferSource(); const g = ctx.createGain();
    src.buffer = buf; g.gain.value = 0.7; src.connect(g); g.connect(ctx.destination);
    src.start(0, 0, Math.min(15, buf.duration)); src.onended = () => { if (previewSrc.current === src) setPreviewing(''); };
    previewSrc.current = src; setPreviewing(id);
  };

  // ---- media ----
  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    setMsg('');
    const added: Clip[] = [];
    for (const f of Array.from(files)) {
      if (clips.length + added.length >= MAX_CLIPS) { setMsg(`Up to ${MAX_CLIPS} photos / clips per video.`); break; }
      const url = URL.createObjectURL(f);
      try {
        if (f.type.startsWith('image/')) {
          const img = new Image(); img.src = url; await img.decode();
          added.push({ id: uid(), kind: 'image', name: f.name, url, el: img, duration: 3, maxDuration: 10 });
        } else if (f.type.startsWith('video/')) {
          const v = document.createElement('video');
          v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
          await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error('bad video')); });
          const d = Number.isFinite(v.duration) ? v.duration : 5;
          added.push({ id: uid(), kind: 'video', name: f.name, url, el: v, duration: Math.min(8, Math.max(1, Math.floor(d * 10) / 10)), maxDuration: Math.min(30, Math.max(1, d)) });
        }
      } catch {
        URL.revokeObjectURL(url);
        setMsg(`Could not open ${f.name}. Use JPG / PNG photos and MP4 videos.`);
      }
    }
    setClips((c) => [...c, ...added]);
  };
  const move = (i: number, d: number) => setClips((c) => { const n = [...c]; const j = i + d; if (j < 0 || j >= n.length) return c; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const remove = (i: number) => setClips((c) => { URL.revokeObjectURL(c[i].url); return c.filter((_, k) => k !== i); });
  const setDur = (i: number, d: number) => setClips((c) => c.map((x, k) => (k === i ? { ...x, duration: d } : x)));

  const logoOf = (kind: LogoKind) => logos.find((l) => l.kind === kind);
  const setLogoFile = async (kind: LogoKind, f: File | undefined) => {
    if (!f) return;
    const url = URL.createObjectURL(f); const img = new Image(); img.src = url;
    try { await img.decode(); } catch { URL.revokeObjectURL(url); setMsg('Could not open that logo. Use a PNG or JPG.'); return; }
    setLogos((list) => {
      const old = list.find((l) => l.kind === kind);
      if (old) URL.revokeObjectURL(old.url);
      const size = old?.size ?? (kind === 'company' ? 0.15 : 0.2);
      const pos = old ? { x: old.x, y: old.y } : cornerXY({ img, size }, kind === 'company' ? 'tr' : 'tl', W, H);
      const item = clampLogo({ kind, url, img, size, bg: old?.bg ?? true, ...pos }, W, H);
      return [...list.filter((l) => l.kind !== kind), item];
    });
  };
  const updateLogo = (kind: LogoKind, patch: Partial<LogoItem>) => setLogos((list) => list.map((l) => (l.kind === kind ? clampLogo({ ...l, ...patch }, W, H) : l)));
  const removeLogo = (kind: LogoKind) => setLogos((list) => { const old = list.find((l) => l.kind === kind); if (old) URL.revokeObjectURL(old.url); return list.filter((l) => l.kind !== kind); });

  // Drag a logo on the preview to place it anywhere.
  const canvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const logoAt = (x: number, y: number) => [...logos].reverse().find((l) => { const b = logoBox(l, W, H); return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h; });
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (playing || exporting) return;
    const p = canvasPoint(e); const l = logoAt(p.x, p.y);
    if (!l) return;
    dragRef.current = { kind: l.kind, dx: p.x - l.x * W, dy: p.y - l.y * H };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = canvasPoint(e);
    if (dragRef.current) { const d = dragRef.current; updateLogo(d.kind, { x: (p.x - d.dx) / W, y: (p.y - d.dy) / H }); }
    else setHoverLogo(!playing && !exporting && Boolean(logoAt(p.x, p.y)));
  };
  const onPointerUp = () => { dragRef.current = null; };

  // ---- voice-over ----
  const decodeVoice = async (blob: Blob) => {
    try {
      const buf = await ac().decodeAudioData(await blob.arrayBuffer());
      if (voiceUrl) URL.revokeObjectURL(voiceUrl);
      setVoiceBuf(buf); setVoiceUrl(URL.createObjectURL(blob));
    } catch { setMsg('Could not read that voice recording. Please try again.'); }
  };
  const startRec = async () => {
    setMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); decodeVoice(new Blob(chunks, { type: rec.mimeType })); setRecording(false); };
      rec.start(); recRef.current = rec; setRecording(true); setRecSecs(0);
    } catch {
      setMsg('Microphone not available. Allow microphone access in the browser, or upload a voice file.');
    }
  };
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setRecSecs((s) => { if (s >= 179) recRef.current?.stop(); return s + 1; }), 1000);
    return () => clearInterval(t);
  }, [recording]);

  const fitToVoice = () => {
    if (!voiceBuf || !clips.length) return;
    const need = voiceStart + voiceBuf.duration + 0.8 + (endCard ? endDur - XFADE : 0);
    const extra = need - total;
    if (extra <= 0) { setMsg('The video is already longer than the voice-over.'); return; }
    const imgs = clips.filter((c) => c.kind === 'image');
    if (!imgs.length) { setMsg('Add photos (or longer video clips) to match the voice-over length.'); return; }
    const per = extra / imgs.length;
    setClips((c) => c.map((x) => (x.kind === 'image' ? { ...x, duration: Math.min(10, Math.round((x.duration + per) * 10) / 10) } : x)));
  };

  // ---- drawing ----
  const drawAt = (t: number, live: boolean) => {
    const cv = canvasRef.current; if (!cv) return;
    const ctx = cv.getContext('2d'); if (!ctx) return;
    const list = segsRef.current; const o = overlayRef.current;
    ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, cv.width, cv.height);
    if (!list.length) {
      ctx.fillStyle = '#94a3b8'; ctx.font = `600 ${Math.round(Math.min(cv.width, cv.height) * 0.04)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('Add photos or video clips to start', cv.width / 2, cv.height / 2);
      return;
    }
    let endShown = false;
    for (const s of list) {
      const local = t - s.start;
      const v = s.clip?.el instanceof HTMLVideoElement ? s.clip.el : null;
      const active = local >= 0 && local < s.duration;
      if (v) {
        if (active && live) {
          if (v.paused) { v.currentTime = Math.min(local, v.duration || local); v.play().catch(() => {}); }
          else if (Math.abs(v.currentTime - local) > 0.4) v.currentTime = local;
        } else if (!v.paused) v.pause();
      }
      if (!active) continue;
      ctx.save();
      ctx.globalAlpha = s.index > 0 && local < XFADE ? local / XFADE : 1;
      if (s.kind === 'end') { drawEndCard(ctx, cv.width, cv.height, o); endShown = true; }
      else if (s.clip) {
        const p = local / s.duration;
        const zoom = s.kind === 'image' ? 1.02 + 0.08 * (s.index % 2 ? 1 - p : p) : 1;
        const pan = s.kind === 'image' ? (s.index % 3 === 0 ? -0.6 : s.index % 3 === 1 ? 0.6 : 0) * (p - 0.5) : 0;
        drawCover(ctx, s.clip.el, cv.width, cv.height, zoom, pan, 0);
      }
      ctx.restore();
    }
    const endSeg = list.find((s) => s.kind === 'end');
    if (!endShown || (endSeg && t - endSeg.start < XFADE)) drawOverlays(ctx, cv.width, cv.height, o, t);
  };

  // Still preview: a moment in, so the offer banner has slid in.
  useEffect(() => { if (!playing && !exporting) drawAt(Math.min(1, total), false); });

  // Plays the video from the start (preview) or records it (export).
  const run = async (record: boolean) => {
    if (!segs.length) { setMsg('Add at least one photo or video clip.'); return; }
    stopPreview(); setMsg(''); setResult(null);
    const ctx = ac();
    const music = await loadMusic(musicId);
    const dest = record ? ctx.createMediaStreamDestination() : null;
    const outs: AudioNode[] = [ctx.destination, ...(dest ? [dest] : [])];
    const now = ctx.currentTime + 0.15;
    const sources: AudioScheduledSourceNode[] = [];
    if (music) {
      const src = ctx.createBufferSource(); src.buffer = music; src.loop = true;
      const g = ctx.createGain();
      g.gain.setValueAtTime(musicVol, now);
      if (voiceBuf) {
        const vs = now + voiceStart, ve = vs + voiceBuf.duration;
        g.gain.setValueAtTime(musicVol, vs - 0.3); g.gain.linearRampToValueAtTime(musicVol * 0.3, vs);
        g.gain.setValueAtTime(musicVol * 0.3, ve); g.gain.linearRampToValueAtTime(musicVol, ve + 0.5);
      }
      g.gain.setValueAtTime(musicVol, now + Math.max(0, total - 1.5));
      g.gain.linearRampToValueAtTime(0.0001, now + total);
      src.connect(g); outs.forEach((o) => g.connect(o));
      src.start(now); src.stop(now + total + 0.1); sources.push(src);
    }
    if (voiceBuf && voiceStart < total) {
      const src = ctx.createBufferSource(); src.buffer = voiceBuf;
      const g = ctx.createGain(); g.gain.value = voiceVol;
      src.connect(g); outs.forEach((o) => g.connect(o));
      src.start(now + voiceStart, 0, Math.max(0.1, total - voiceStart)); sources.push(src);
    }

    let recorder: MediaRecorder | null = null;
    const chunks: Blob[] = [];
    const mime = pickMime();
    if (record) {
      if (!mime || !canvasRef.current?.captureStream) { setMsg('This browser cannot export video. Please use the latest Chrome or Edge on a computer.'); sources.forEach((s) => s.stop()); return; }
      const stream = canvasRef.current.captureStream(30);
      const mixed = new MediaStream([...stream.getVideoTracks(), ...(dest ? dest.stream.getAudioTracks() : [])]);
      recorder = new MediaRecorder(mixed, { mimeType: mime, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 160_000 });
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.start(250);
      setExporting(true); setProgress(0);
    } else setPlaying(true);

    const t0 = performance.now() + 150;
    let raf = 0; let stopped = false;
    const finish = () => {
      if (stopped) return; stopped = true;
      cancelAnimationFrame(raf);
      sources.forEach((s) => { try { s.stop(); } catch { /* done */ } });
      segsRef.current.forEach((s) => { if (s.clip?.el instanceof HTMLVideoElement) s.clip.el.pause(); });
      setPlaying(false); stopRef.current = null;
      if (recorder) {
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mime.split(';')[0] });
          setResult({ url: URL.createObjectURL(blob), ext: mime.includes('mp4') ? 'mp4' : 'webm', size: blob.size });
          setExporting(false); setProgress(100);
        };
        recorder.stop();
      }
    };
    stopRef.current = () => { if (recorder) { recorder.ondataavailable = null; recorder.onstop = () => setExporting(false); recorder.stop(); recorder = null; } finish(); };
    const tick = () => {
      const t = Math.max(0, (performance.now() - t0) / 1000);
      drawAt(Math.min(t, total), true);
      if (record) setProgress(Math.min(99, Math.round((t / total) * 100)));
      if (t >= total) finish(); else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };

  // ---- admin music upload ----
  const uploadTrack = async () => {
    if (!newTrack.file) { setMsg('Choose a music file.'); return; }
    const fd = new FormData(); fd.append('file', newTrack.file); fd.append('title', newTrack.title); fd.append('mood', newTrack.mood);
    setMusicBusy('upload');
    try {
      const r = await fetch(`${API_BASE}/admin/ad-music`, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` }, body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Upload failed');
      setUploaded((u) => [d.track, ...u]); setNewTrack({ title: '', mood: '', file: null });
      setMsg(`Added "${d.track.title}" to the music library.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Upload failed'); } finally { setMusicBusy(''); }
  };
  const deleteTrack = async (t: UploadedTrack) => {
    if (!window.confirm(`Remove "${t.title}" from the music library?`)) return;
    const r = await fetch(`${API_BASE}/admin/ad-music/${t.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` } });
    if (r.ok) { setUploaded((u) => u.filter((x) => x.id !== t.id)); if (musicId === `up:${t.id}`) setMusicId('none'); }
  };

  const busy = playing || exporting || recording;
  const voiceLong = voiceBuf && voiceStart + voiceBuf.duration > total;
  const box = 'rounded-lg border border-slate-200 bg-white p-4 shadow-sm';
  const label = 'mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500';
  const input = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30';
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-xs font-semibold ${on ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-teal-400'}`;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black text-slate-950"><Film className="h-6 w-6 text-teal-600" /> AD Video Maker</h1>
        <p className="text-sm text-slate-500">Make an ad video from your photos and clips: your logos anywhere on the video, offer text, phone number, your voice-over and background music. Everything stays on your device until you download it.</p>
      </div>
      {msg && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">{msg}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
        {/* left: preview */}
        <div className="space-y-3">
          <div className={`${box} flex flex-col items-center`}>
            <canvas ref={canvasRef} width={W} height={H} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
              className={`h-auto max-h-[520px] w-auto max-w-full touch-none rounded-lg bg-slate-900 ${hoverLogo ? 'cursor-grab active:cursor-grabbing' : ''}`} />
            {logos.length > 0 && !playing && !exporting && <p className="mt-1 text-xs text-slate-500">Tip: drag a logo on the picture to place it anywhere.</p>}
            <div className="mt-3 flex w-full flex-wrap items-center gap-2">
              {!playing ? (
                <button type="button" onClick={() => run(false)} disabled={busy || !segs.length} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2 text-sm font-bold text-white hover:bg-slate-900 disabled:opacity-50"><Play className="h-4 w-4" /> Preview</button>
              ) : (
                <button type="button" onClick={() => stopRef.current?.()} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2 text-sm font-bold text-white"><Pause className="h-4 w-4" /> Stop</button>
              )}
              <button type="button" onClick={() => run(true)} disabled={busy || !segs.length} className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-br from-teal-600 to-cyan-700 px-4 py-2 text-sm font-bold text-white hover:from-teal-700 hover:to-cyan-800 disabled:opacity-50"><Download className="h-4 w-4" /> Make video</button>
              <span className="ml-auto text-sm font-semibold text-slate-600">Length {fmtTime(total)}</span>
            </div>
            {exporting && (
              <div className="mt-3 w-full">
                <div className="h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-teal-600 transition-all" style={{ width: `${progress}%` }} /></div>
                <p className="mt-1 text-xs text-slate-500">Making your video… {progress}%. Keep this tab open and on screen until it finishes. <button type="button" onClick={() => stopRef.current?.()} className="font-semibold text-red-600 underline">Cancel</button></p>
              </div>
            )}
            {result && (
              <div className="mt-3 w-full rounded-lg border border-green-200 bg-green-50 p-3 text-sm">
                <p className="font-bold text-green-800">Your video is ready ({(result.size / 1024 / 1024).toFixed(1)} MB, {result.ext.toUpperCase()})</p>
                <a href={result.url} download={`homefeet-ad-${Date.now()}.${result.ext}`} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-4 py-2 font-bold text-white hover:bg-green-700"><Download className="h-4 w-4" /> Download video</a>
                <p className="mt-2 text-xs text-green-900">Upload it in Ad Campaigns, or share it on WhatsApp, Facebook, Instagram and YouTube.{result.ext === 'webm' ? ' This browser saved a WebM file; for an MP4, use the latest Chrome or Edge.' : ''}</p>
              </div>
            )}
          </div>

          <div className={box}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-slate-900">Photos &amp; video clips ({clips.length})</h2>
              <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-sm font-bold text-white hover:bg-teal-700 ${busy ? 'pointer-events-none opacity-50' : ''}`}>
                <ImagePlus className="h-4 w-4" /> Add photos / videos
                <input type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
              </label>
            </div>
            {clips.length === 0 ? <p className="text-sm text-slate-500">Add project photos, walkthrough clips or drone shots. They play in this order with a smooth fade between them.</p> : (
              <ul className="space-y-2">
                {clips.map((c, i) => (
                  <li key={c.id} className="flex items-center gap-3 rounded-lg border border-slate-200 p-2">
                    {c.kind === 'image' ? <img src={c.url} alt="" className="h-12 w-16 rounded object-cover" /> : <video src={c.url} muted className="h-12 w-16 rounded bg-black object-cover" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-800">{i + 1}. {c.name}</p>
                      <label className="flex items-center gap-2 text-xs text-slate-500">
                        {c.kind === 'image' ? 'Show for' : 'Use first'}
                        <input type="range" min={1} max={Math.max(1, Math.floor(c.maxDuration))} step={0.5} value={c.duration} disabled={busy} onChange={(e) => setDur(i, Number(e.target.value))} className="w-28 accent-teal-600" />
                        <b>{c.duration}s</b>
                      </label>
                    </div>
                    <button type="button" title="Move up" disabled={busy || i === 0} onClick={() => move(i, -1)} className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                    <button type="button" title="Move down" disabled={busy || i === clips.length - 1} onClick={() => move(i, 1)} className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                    <button type="button" title="Remove" disabled={busy} onClick={() => remove(i)} className="rounded p-1 text-red-500 hover:bg-red-50 disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
                  </li>
                ))}
              </ul>
            )}
            <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={endCard} disabled={busy} onChange={(e) => setEndCard(e.target.checked)} className="accent-teal-600" />
              End with a contact card (logo, name, offer, phone) for
              <select value={endDur} disabled={busy} onChange={(e) => setEndDur(Number(e.target.value))} className="rounded border border-slate-300 px-1 py-0.5 text-sm">{[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}s</option>)}</select>
            </label>
          </div>
        </div>

        {/* right: settings */}
        <fieldset disabled={playing || exporting} className="space-y-4">
          <div className={box}>
            <span className={label}>Video size</span>
            <div className="flex flex-wrap gap-2">{(Object.keys(SIZES) as Format[]).map((f) => <button key={f} type="button" onClick={() => setFormat(f)} className={chip(format === f)}>{SIZES[f][2]}</button>)}</div>
          </div>

          <div className={`${box} space-y-3`}>
            <h2 className="font-bold text-slate-900">Text on the video</h2>
            <label className="block"><span className={label}>Project name</span><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} className={input} placeholder="Golden Leaf, Kokapet" /></label>
            <div className="-mt-1 flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-teal-300 bg-teal-50 px-3 py-1.5 font-semibold text-teal-800 hover:bg-teal-100">
                <ImagePlus className="h-3.5 w-3.5" /> {logoOf('project') ? 'Change project logo' : 'Have a project logo? Add it'}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { setLogoFile('project', e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              {logoOf('project') && title.trim() && <button type="button" onClick={() => setTitle('')} className="font-semibold text-slate-600 underline">Show only the logo (clear the name)</button>}
            </div>
            <label className="block"><span className={label}>Company name</span><input value={company} onChange={(e) => setCompany(e.target.value)} maxLength={60} className={input} placeholder="APR Praveen's Group" /></label>
            <div className="-mt-1 flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-teal-300 bg-teal-50 px-3 py-1.5 font-semibold text-teal-800 hover:bg-teal-100">
                <ImagePlus className="h-3.5 w-3.5" /> {logoOf('company') ? 'Change company logo' : 'Have a company logo? Add it'}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { setLogoFile('company', e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              {logoOf('company') && company.trim() && <button type="button" onClick={() => setCompany('')} className="font-semibold text-slate-600 underline">Show only the logo (clear the name)</button>}
            </div>
            <label className="block"><span className={label}>Offer text</span><input value={offer} onChange={(e) => setOffer(e.target.value)} maxLength={80} className={input} placeholder="New Year Offer: Free car parking + ₹2 lakh off" /></label>
            <div className="flex gap-2 text-xs">{(['top', 'bottom'] as const).map((p) => <button key={p} type="button" onClick={() => setOfferPos(p)} className={chip(offerPos === p)}>Offer at {p}</button>)}</div>
            <label className="block"><span className={label}>Phone number</span><input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} className={input} placeholder="98765 43210" /></label>
            <div><span className={label}>Colour</span><div className="flex flex-wrap gap-2">{Object.entries(THEMES).map(([k, [a, b, name]]) => <button key={k} type="button" onClick={() => setTheme(k)} title={name} className={`h-8 w-8 rounded-full ring-offset-2 ${theme === k ? 'ring-2 ring-slate-800' : ''}`} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} />)}</div></div>
          </div>

          <div className={`${box} space-y-4`}>
            <div>
              <h2 className="font-bold text-slate-900">Logos</h2>
              <p className="text-xs text-slate-500">Add your company logo and your project logo. Drag them on the picture to place them anywhere, or use a corner button.</p>
            </div>
            {([['company', 'Company logo'], ['project', 'Project logo']] as const).map(([kind, name]) => {
              const l = logoOf(kind);
              return (
                <div key={kind} className="space-y-2 border-t border-slate-100 pt-3 first:border-t-0 first:pt-0">
                  <div className="flex flex-wrap items-center gap-3">
                    {l ? <img src={l.url} alt={name} className="h-12 w-12 rounded border border-slate-200 object-contain" /> : <div className="flex h-12 w-12 items-center justify-center rounded border border-dashed border-slate-300 text-[10px] text-slate-400">{kind === 'company' ? 'Company' : 'Project'}</div>}
                    <span className="text-sm font-semibold text-slate-800">{name}</span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Upload className="h-4 w-4" /> {l ? 'Change' : 'Upload'}<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { setLogoFile(kind, e.target.files?.[0]); e.target.value = ''; }} /></label>
                    {l && <button type="button" onClick={() => removeLogo(kind)} className="text-sm font-semibold text-red-600">Remove</button>}
                  </div>
                  {l && (
                    <>
                      <div className="flex flex-wrap gap-2">
                        {([['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']] as const).map(([k, lab]) => <button key={k} type="button" onClick={() => updateLogo(kind, cornerXY(l, k, W, H))} className={chip(false)}>{lab}</button>)}
                        <button type="button" onClick={() => updateLogo(kind, { x: 0.5, y: 0.5 })} className={chip(false)}>Centre</button>
                      </div>
                      <label className="flex items-center gap-2 text-sm text-slate-600">Size <input type="range" min={0.08} max={0.4} step={0.01} value={l.size} onChange={(e) => updateLogo(kind, { size: Number(e.target.value) })} className="flex-1 accent-teal-600" /></label>
                      <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={l.bg} onChange={(e) => updateLogo(kind, { bg: e.target.checked })} className="accent-teal-600" /> White box behind the logo</label>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          <div className={`${box} space-y-3`}>
            <h2 className="flex items-center gap-1.5 font-bold text-slate-900"><Mic className="h-4 w-4 text-teal-600" /> Voice-over</h2>
            <div className="flex flex-wrap items-center gap-2">
              {!recording ? (
                <button type="button" onClick={startRec} className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-sm font-bold text-white hover:bg-red-700"><Mic className="h-4 w-4" /> {voiceBuf ? 'Record again' : 'Record voice'}</button>
              ) : null}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Upload className="h-4 w-4" /> Upload voice file<input type="file" accept="audio/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) decodeVoice(f); e.target.value = ''; }} /></label>
              {voiceBuf && <button type="button" onClick={() => { setVoiceBuf(null); if (voiceUrl) URL.revokeObjectURL(voiceUrl); setVoiceUrl(''); }} className="text-sm font-semibold text-red-600">Remove</button>}
            </div>
            {recording && (
              <div className="flex items-center gap-3 rounded-lg bg-red-50 px-3 py-2">
                <span className="h-3 w-3 animate-pulse rounded-full bg-red-600" />
                <span className="text-sm font-bold text-red-700">Recording {fmtTime(recSecs)}</span>
                <button type="button" disabled={false} onClick={() => recRef.current?.stop()} className="ml-auto inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-bold text-white"><Square className="h-3.5 w-3.5" /> Stop</button>
              </div>
            )}
            {voiceBuf && (
              <>
                <audio src={voiceUrl} controls className="w-full" />
                <p className="text-xs text-slate-500">Voice-over {fmtTime(voiceBuf.duration)} · video {fmtTime(total)}</p>
                <label className="flex items-center gap-2 text-sm text-slate-600">Starts at <input type="range" min={0} max={5} step={0.5} value={voiceStart} onChange={(e) => setVoiceStart(Number(e.target.value))} className="flex-1 accent-teal-600" /> <b>{voiceStart}s</b></label>
                <label className="flex items-center gap-2 text-sm text-slate-600">Volume <input type="range" min={0.3} max={2} step={0.1} value={voiceVol} onChange={(e) => setVoiceVol(Number(e.target.value))} className="flex-1 accent-teal-600" /></label>
                {voiceLong && (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">The voice-over is longer than the video and will be cut. <button type="button" onClick={fitToVoice} className="inline-flex items-center gap-1 font-bold text-teal-700 underline"><Wand2 className="h-3 w-3" /> Make photos longer to fit</button></p>
                )}
              </>
            )}
            {!voiceBuf && !recording && <p className="text-xs text-slate-500">Tip: speak about the project, location, price and offer, then say the phone number. The music gets quieter while you speak.</p>}
          </div>

          <div className={`${box} space-y-3`}>
            <h2 className="flex items-center gap-1.5 font-bold text-slate-900"><Music className="h-4 w-4 text-teal-600" /> Background music</h2>
            <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
              {[{ id: 'none', title: 'No music', mood: '' }, ...AD_TRACKS.map((t) => ({ id: t.id, title: t.title, mood: t.mood })), ...uploaded.map((t) => ({ id: `up:${t.id}`, title: t.title, mood: t.mood || 'Uploaded' }))].map((t) => (
                <div key={t.id} className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${musicId === t.id ? 'border-teal-500 bg-teal-50' : 'border-slate-200'}`}>
                  <label className="flex flex-1 cursor-pointer items-center gap-2 text-sm">
                    <input type="radio" name="admusic" checked={musicId === t.id} onChange={() => setMusicId(t.id)} className="accent-teal-600" />
                    <span className="font-semibold text-slate-800">{t.title}</span>
                    {t.mood && <span className="text-xs text-slate-500">{t.mood}</span>}
                  </label>
                  {t.id !== 'none' && (
                    <button type="button" onClick={() => previewTrack(t.id)} disabled={musicBusy === t.id} className="rounded-full border border-slate-300 px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-white">
                      {musicBusy === t.id ? 'Preparing…' : previewing === t.id ? 'Stop' : 'Listen'}
                    </button>
                  )}
                  {isAdmin && t.id.startsWith('up:') && (
                    <button type="button" title="Remove from library" onClick={() => { const u = uploaded.find((x) => `up:${x.id}` === t.id); if (u) deleteTrack(u); }} className="rounded p-1 text-red-500 hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" /></button>
                  )}
                </div>
              ))}
            </div>
            {musicId !== 'none' && <label className="flex items-center gap-2 text-sm text-slate-600">Music volume <input type="range" min={0.05} max={1} step={0.05} value={musicVol} onChange={(e) => setMusicVol(Number(e.target.value))} className="flex-1 accent-teal-600" /></label>}
            <p className="text-xs text-slate-500">All tracks are free to use in your ads.</p>
          </div>

          {isAdmin && (
            <div className={`${box} space-y-2`}>
              <h2 className="font-bold text-slate-900">Music library (admin)</h2>
              <p className="text-xs text-slate-500">Upload tracks you have the rights to use (bought, or from a free-for-commercial-use site). Every builder and owner can then pick them. MP3, WAV, M4A, AAC or OGG, up to 15 MB.</p>
              <input value={newTrack.title} onChange={(e) => setNewTrack({ ...newTrack, title: e.target.value })} maxLength={80} className={input} placeholder="Track name, e.g. Sunrise Corporate" />
              <input value={newTrack.mood} onChange={(e) => setNewTrack({ ...newTrack, mood: e.target.value })} maxLength={40} className={input} placeholder="Mood, e.g. Calm / Festive / Energetic" />
              <input type="file" accept="audio/*" onChange={(e) => setNewTrack({ ...newTrack, file: e.target.files?.[0] || null })} className="block w-full text-sm" />
              <button type="button" onClick={uploadTrack} disabled={musicBusy === 'upload'} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-sm font-bold text-white hover:bg-slate-900 disabled:opacity-50"><Upload className="h-4 w-4" /> {musicBusy === 'upload' ? 'Uploading…' : 'Add to library'}</button>
            </div>
          )}
        </fieldset>
      </div>
    </div>
  );
};

export default AdVideoMaker;
