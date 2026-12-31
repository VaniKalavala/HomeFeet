// AD Video Maker: make a property ad video in the browser from photos and
// video clips, with company / project logos placed anywhere, offer text, phone number, a recorded
// voice-over and background music. Exports an MP4 (or WebM on older browsers).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftToLine, BookmarkPlus, ArrowRightToLine, Camera, Check, Copy, ChevronDown, ChevronLeft, ChevronUp, ChevronRight, Crop, Download, FilePlus2, Film, ImagePlus, Maximize2, Mic, Minus, MoveHorizontal, Music, Palette, Pause, Play, Plus, Scissors, SkipBack, SkipForward, SlidersHorizontal, Sparkles, Square, Trash2, Type, Undo2, Redo2, Upload, Wand2, X } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { AD_TRACKS, renderAdTrack } from '../lib/adMusic';
import { archiveDraft, clearDraft, deleteHistory, draftGen, listHistory, loadDraft, putDraft, readHistory, saveDraft, type HistInfo } from '../lib/adDraft';
import { deleteSaved, downloadSaved, getSaved, onSaveStatus, saveStatus, uploadSaved, type SavedVideo } from '../lib/adSaved';
import { compressAdVideo } from '../lib/compressVideo';
import { uploadAdFile } from './AdCampaigns';
import { authorizeCreativeDownload } from '../lib/creativePay';

type Clip = { id: string; kind: 'image' | 'video'; name: string; url: string; el: HTMLImageElement | HTMLVideoElement; duration: number; maxDuration: number; move?: string; trans?: string; // trans: how the video changes into this clip
  trimStart?: number; srcDur?: number; thumb?: string; // video: skip the first trimStart seconds of a srcDur-long file
  // photo: fit 'whole' shows all of it (size = share of the frame) on a blurred / white / colour background
  fit?: 'fill' | 'whole'; size?: number; fitBg?: 'blur' | 'white' | 'theme';
  // more photos in the same frame (up to 2 more), their layout and how they come in
  parts?: Array<{ url: string; el: HTMLImageElement; name: string }>; layout?: 'auto' | 'row' | 'col' | 'big'; partAnim?: 'one' | 'all' };
// One voice-over piece on the timeline (several allowed, each at its own time).
// bg: moved to the music row - plays as background music (music volume,
// quieter while a voice speaks) instead of as a voice-over.
type VoiceClip = { id: string; buf: AudioBuffer; url: string; start: number; vol: number; label: string; wave: string; bg?: boolean; sceneKey?: string; text?: string }; // sceneKey/text: the scene line it says
// Small waveform picture of a voice-over for the timeline.
const waveOf = (buf: AudioBuffer) => {
  const c = document.createElement('canvas'); c.width = 240; c.height = 28;
  const x = c.getContext('2d'); if (!x) return '';
  const d = buf.getChannelData(0), step = Math.max(1, Math.floor(d.length / c.width));
  x.fillStyle = '#e11d48';
  for (let i = 0; i < c.width; i++) {
    let peak = 0; for (let k = i * step; k < Math.min(d.length, (i + 1) * step); k += 8) peak = Math.max(peak, Math.abs(d[k]));
    const h = Math.max(1, Math.min(1, peak * 1.6) * c.height); x.fillRect(i, (c.height - h) / 2, 1, h);
  }
  return c.toDataURL();
};
// First frame of a video as a small picture, for the timeline.
const thumbOf = (v: HTMLVideoElement) => {
  try { const c = document.createElement('canvas'); c.width = 96; c.height = Math.round(96 * (v.videoHeight || 9) / (v.videoWidth || 16)); c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.7); } catch { return ''; }
};
// A clip as a small JPEG picture (photo, or the current frame of a video) for the AI Director.
const frameOf = (el: HTMLImageElement | HTMLVideoElement, max: number) => {
  const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth, h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
  const k = Math.min(1, max / Math.max(w || 1, h || 1));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round((w || max) * k)); c.height = Math.max(1, Math.round((h || max) * k));
  const x = c.getContext('2d'); if (!x) return '';
  x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  try { x.drawImage(el, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.72); } catch { return ''; }
};
const DIRECTOR_TAG = 'AI Director';
// One scene of the AI Director's script: a line spoken while its clip (or the end card) is on screen.
// A logo found on the brochure (cut out of the page picture), waiting for the builder to use it.
type LogoFind = { key: string; kind: LogoKind; label: string; url: string; blob: Blob };
// Turn the brochure into page pictures: a PDF with pdf.js (loaded only when needed), or a picture as it is.
const brochurePages = async (blob: Blob): Promise<HTMLCanvasElement[]> => {
  const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
  const isPdf = blob.type === 'application/pdf' || String.fromCharCode(...head) === '%PDF-';
  if (!isPdf) {
    const url = URL.createObjectURL(blob); const img = new Image(); img.src = url;
    try { await img.decode(); } finally { URL.revokeObjectURL(url); }
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d')?.drawImage(img, 0, 0);
    return [c];
  }
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
  const doc = await task.promise;
  const nums = [...new Set([1, 2, doc.numPages])].filter((n) => n >= 1 && n <= doc.numPages); // cover, next page, back page
  const out: HTMLCanvasElement[] = [];
  for (const n of nums) {
    const page = await doc.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(4, 2000 / Math.max(v1.width, v1.height)) });
    const c = document.createElement('canvas'); c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
    const ctx = c.getContext('2d'); if (!ctx) continue;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, canvas: c, viewport }).promise;
    out.push(c);
  }
  task.destroy().catch(() => {}); // frees the worker
  return out;
};
// The whole brochure, page by page (for finding floor plans and amenity pictures): render(i, max) draws page i.
// Scanned in batches of 6; a long brochure just takes a little longer (progress is shown).
const BROCHURE_MAX_PAGES = 60;
type BroFind = { key: string; kind: 'plan' | 'amenity'; label: string; url: string; blob: Blob };
const openBrochure = async (blob: Blob): Promise<{ count: number; render: (i: number, max: number) => Promise<HTMLCanvasElement>; close: () => void }> => {
  const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
  const isPdf = blob.type === 'application/pdf' || String.fromCharCode(...head) === '%PDF-';
  if (!isPdf) {
    const [c] = await brochurePages(blob);
    return { count: 1, render: async (_i, max) => { const k = Math.min(1, max / Math.max(c.width, c.height)); const d = document.createElement('canvas'); d.width = Math.round(c.width * k); d.height = Math.round(c.height * k); d.getContext('2d')?.drawImage(c, 0, 0, d.width, d.height); return d; }, close: () => {} };
  }
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
  const doc = await task.promise;
  return {
    count: Math.min(BROCHURE_MAX_PAGES, doc.numPages),
    render: async (i, max) => {
      const page = await doc.getPage(i + 1);
      const v1 = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(4, max / Math.max(v1.width, v1.height)) });
      const c = document.createElement('canvas'); c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
      const ctx = c.getContext('2d'); if (!ctx) return c;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, canvas: c, viewport }).promise;
      return c;
    },
    close: () => { task.destroy().catch(() => {}); }
  };
};
// A JPEG data-URL of the page, at most `max` px on the long side. When `maxChars`
// is given (the server's per-image size limit), it auto-shrinks — first quality,
// then dimensions — until the result fits, so a dense page is never rejected.
const pageJpeg = (c: HTMLCanvasElement, max = 1280, maxChars = 0) => {
  const render = (longest: number, q: number) => {
    const k = Math.min(1, longest / Math.max(c.width, c.height));
    const d = document.createElement('canvas');
    d.width = Math.max(1, Math.round(c.width * k)); d.height = Math.max(1, Math.round(c.height * k));
    d.getContext('2d')?.drawImage(c, 0, 0, d.width, d.height);
    return d.toDataURL('image/jpeg', q);
  };
  let longest = Math.min(max, Math.max(c.width, c.height));
  let quality = 0.8;
  let out = render(longest, quality);
  let guard = 0;
  while (maxChars > 0 && out.length > maxChars && guard++ < 14) {
    if (quality > 0.42) quality -= 0.12;            // drop quality first
    else if (longest > 640) longest = Math.round(longest * 0.85); // then shrink
    else break;                                     // floor — send the smallest we can
    out = render(longest, Math.max(0.3, quality));
  }
  return out;
};
type Scene = { key: string; clipId: string; scene: string; line: string }; // clipId 'end' = the contact card
// An example ad from the admin's reference library (the AI Director copies its style)
type RefVideo = { id: string; title: string; notes: string; url: string; seconds: number; thumb: string; styleStatus?: string; styleSummary?: string; styleError?: string };
// Six still pictures (and the length) of a video, for the AI to see its style.
const grabFrames = async (f: File) => {
  const url = URL.createObjectURL(f);
  try {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error('bad video')); });
    const secs = Number.isFinite(v.duration) ? v.duration : 0;
    const sc = Math.min(1, 512 / Math.max(1, v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(v.videoWidth * sc)); c.height = Math.max(1, Math.round(v.videoHeight * sc));
    const x = c.getContext('2d'); if (!x) throw new Error('no canvas');
    const frames: string[] = [];
    for (let k = 0; k < 6; k++) {
      const t = secs ? (secs * (k + 0.5)) / 6 : 0;
      await new Promise<void>((res) => { const done = () => { v.onseeked = null; res(); }; v.onseeked = done; v.currentTime = t; setTimeout(done, 3000); });
      x.drawImage(v, 0, 0, c.width, c.height); frames.push(c.toDataURL('image/jpeg', 0.7));
      if (!secs) break;
    }
    return { frames, secs };
  } finally { URL.revokeObjectURL(url); }
};
// What is kept on the device (lib/adDraft): file = id of a saved Blob; s = the settings and texts
type DraftMeta = {
  v: 1;
  clips: Array<{ id: string; kind: 'image' | 'video'; name: string; file: string; duration: number; maxDuration: number; move?: string; trans?: string; trimStart?: number; srcDur?: number;
    fit?: Clip['fit']; size?: number; fitBg?: Clip['fitBg']; layout?: Clip['layout']; partAnim?: Clip['partAnim']; parts?: Array<{ file: string; name: string }> }>;
  logos: Array<{ kind: LogoKind; file: string; x: number; y: number; size: number; bg: boolean; from?: number; till?: number; onCard?: boolean; cardX?: number; cardY?: number }>;
  voices: Array<{ id: string; file: string; start: number; vol: number; label: string; bg?: boolean; sceneKey?: string; text?: string }>;
  finds: Array<{ key: string; kind: LogoKind; label: string; file: string }> | null;
  result: { file: string; ext: string; size: number } | null;
  s: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
type ProjectMedia = { id: string; name: string; place: string; company: string; phone: string; brochure: string; companyLogo?: string; projectLogo?: string; media: Array<{ url: string; kind: 'photo' | 'plan' | 'video'; label: string }> };
// where a saved project file can be shown (uploads live on the API server)
const API_ORIGIN = API_BASE.replace(/\/api\/?$/, '');
const mediaSrc = (u: string) => (/^https?:\/\//i.test(u) ? u : `${API_ORIGIN}${u}`);
const DIRECTOR_LENGTHS: Array<[number, string]> = [[15, '15 sec'], [30, '30 sec'], [45, '45 sec'], [60, '1 min']];
const DUCK_LEVELS: Array<[number, string]> = [[1, 'Keep the same'], [0.55, 'A little quieter'], [0.3, 'Much quieter'], [0.08, 'Almost silent']];
type Seg = { kind: 'image' | 'video' | 'end'; clip?: Clip; start: number; duration: number; index: number };
type Format = 'square' | 'portrait' | 'landscape';
type Corner = 'tl' | 'tr' | 'bl' | 'br';
type UploadedTrack = { id: string; title: string; mood: string; url: string };

const SIZES: Record<Format, [number, number, string]> = {
  square: [1080, 1080, 'Square 1:1 (Feed)'],
  portrait: [1080, 1920, 'Vertical 9:16 (Reels, Stories, WhatsApp Status)'],
  landscape: [1920, 1080, 'Wide 16:9 (YouTube)']
};
// c1 → c2 is the gradient of the bars and boxes; accent is the highlight
// colour used by the ribbon, tag, star burst, labels and the end-card phone.
type Pal = { name: string; c1: string; c2: string; accent: string };
const COLOURS: Record<string, Pal> = {
  teal: { name: 'Teal', c1: '#0d9488', c2: '#0e7490', accent: '#facc15' },
  emerald: { name: 'Emerald', c1: '#047857', c2: '#059669', accent: '#fbbf24' },
  green: { name: 'Green', c1: '#15803d', c2: '#65a30d', accent: '#fde047' },
  cyan: { name: 'Cyan', c1: '#0e7490', c2: '#06b6d4', accent: '#fef08a' },
  blue: { name: 'Blue', c1: '#1d4ed8', c2: '#0369a1', accent: '#facc15' },
  navy: { name: 'Navy', c1: '#172554', c2: '#1e3a8a', accent: '#fbbf24' },
  indigo: { name: 'Indigo', c1: '#3730a3', c2: '#4f46e5', accent: '#f9a8d4' },
  purple: { name: 'Purple', c1: '#6d28d9', c2: '#7c3aed', accent: '#fde047' },
  magenta: { name: 'Pink', c1: '#be185d', c2: '#db2777', accent: '#fde68a' },
  red: { name: 'Red', c1: '#be123c', c2: '#e11d48', accent: '#facc15' },
  maroon: { name: 'Maroon', c1: '#7f1d1d', c2: '#991b1b', accent: '#fbbf24' },
  orange: { name: 'Orange', c1: '#c2410c', c2: '#ea580c', accent: '#fef3c7' },
  gold: { name: 'Gold', c1: '#b45309', c2: '#d97706', accent: '#111827' },
  brown: { name: 'Brown', c1: '#78350f', c2: '#92400e', accent: '#fde68a' },
  slate: { name: 'Grey', c1: '#334155', c2: '#64748b', accent: '#38bdf8' },
  dark: { name: 'Dark', c1: '#0f172a', c2: '#334155', accent: '#f59e0b' },
  black: { name: 'Black', c1: '#000000', c2: '#1f2937', accent: '#ffffff' }
};
const PALETTES: Record<string, Pal> = {
  luxury: { name: 'Luxury Black & Gold', c1: '#0b0b0b', c2: '#2a2a2a', accent: '#d4af37' },
  royal: { name: 'Royal Purple & Gold', c1: '#3b0764', c2: '#6b21a8', accent: '#fbbf24' },
  sunset: { name: 'Sunset Glow', c1: '#e11d48', c2: '#f97316', accent: '#fde047' },
  ocean: { name: 'Ocean Breeze', c1: '#0369a1', c2: '#14b8a6', accent: '#fef9c3' },
  mint: { name: 'Fresh Mint', c1: '#065f46', c2: '#10b981', accent: '#ffffff' },
  festive: { name: 'Festive Diwali', c1: '#7c2d12', c2: '#ea580c', accent: '#facc15' },
  rose: { name: 'Wedding Rose', c1: '#9f1239', c2: '#ec4899', accent: '#fff1f2' },
  terracotta: { name: 'Earthy Terracotta', c1: '#7c2d12', c2: '#b45309', accent: '#fef3c7' },
  corporate: { name: 'Corporate Navy & Sky', c1: '#0f172a', c2: '#1e40af', accent: '#38bdf8' },
  nature: { name: 'Nature Green & Sand', c1: '#14532d', c2: '#4d7c0f', accent: '#fde68a' },
  berry: { name: 'Berry Punch', c1: '#701a75', c2: '#db2777', accent: '#fde047' },
  neon: { name: 'Midnight Neon', c1: '#020617', c2: '#1e1b4b', accent: '#22d3ee' },
  sky: { name: 'Blue Sky & Sun', c1: '#0284c7', c2: '#38bdf8', accent: '#facc15' },
  peach: { name: 'Soft Peach', c1: '#fed7aa', c2: '#fecdd3', accent: '#9a3412' },
  ivory: { name: 'Ivory & Brown', c1: '#fefce8', c2: '#fde68a', accent: '#78350f' },
  coffee: { name: 'Coffee & Cream', c1: '#3f2a1d', c2: '#6f4e37', accent: '#f5deb3' }
};
const palOf = (key: string, custom: Pal): Pal => (key === 'custom' ? custom : COLOURS[key] || PALETTES[key] || COLOURS.teal);
const lum = (hex: string) => {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16) || 0;
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
};
// white text on dark colours, near-black text on light ones
const inkOn = (...hex: string[]) => (hex.reduce((s, h) => s + lum(h), 0) / hex.length > 0.35 ? '#111827' : '#ffffff');
const adFont = (px: number, weight = 800) => `${weight} ${Math.round(px)}px "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif`;

const OFFER_STYLES: Array<[string, string]> = [
  ['plain', 'Plain text'], ['classic', 'Classic box'], ['strip', 'Full-width strip'], ['ribbon', 'Ribbon'], ['tag', 'Price tag'],
  ['burst', 'Star burst'], ['card', 'White card + label'], ['glass', 'Glass'], ['neon', 'Neon glow'],
  ['darkbox', 'Dark box'], ['pin', 'Location pin'], ['festive', 'Festive gold'], ['gold3d', 'Bold 3D gold']
];
// a colour mixed towards black (k = 0..1)
const shade = (hex: string, k: number) => {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1] || '1f2937';
  const c = [0, 2, 4].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * (1 - k)));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
};
// a red map pin (location), centred at cx, with its point at the bottom
const drawPin = (ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) => {
  const r = size * 0.36, top = cy - size * 0.5 + r;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = size * 0.12; ctx.shadowOffsetY = size * 0.04;
  ctx.beginPath(); ctx.arc(cx, top, r, Math.PI * 0.82, Math.PI * 0.18); ctx.lineTo(cx, cy + size * 0.5); ctx.closePath();
  const g = ctx.createLinearGradient(cx - r, top - r, cx + r, cy + size * 0.5); g.addColorStop(0, '#f87171'); g.addColorStop(1, '#b91c1c');
  ctx.fillStyle = g; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.beginPath(); ctx.arc(cx, top, r * 0.42, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
  ctx.restore();
};
// short names for the size buttons (name, where to use it)
// AI voice-over voices (Sarvam bulbul:v3, and bulbul:v4-flash voices made for ads) and the languages it speaks.
const AI_VOICES: Record<'ads' | 'female' | 'male', [string, string][]> = {
  ads: [['shubh_en_ads', 'Shubh · M · Eng'], ['varun_en_ads', 'Varun · M · Eng'], ['nachiket_en_ads', 'Nachiket · M · Eng'], ['simran_en_ads', 'Simran · F · Eng'], ['shubh_enhi_ads', 'Shubh · M · Eng+Hin'], ['sunny_hi_ads', 'Sunny · M · Hindi'], ['ritu_hi_ads_formal', 'Ritu · F · Hindi']],
  female: [['priya', 'Priya'], ['ishita', 'Ishita'], ['neha', 'Neha'], ['kavya', 'Kavya'], ['simran', 'Simran'], ['ritu', 'Ritu'], ['suhani', 'Suhani'], ['roopa', 'Roopa']],
  male: [['shubh', 'Shubh'], ['aditya', 'Aditya'], ['rahul', 'Rahul'], ['rohan', 'Rohan'], ['amit', 'Amit'], ['kabir', 'Kabir'], ['ratan', 'Ratan'], ['ashutosh', 'Ashutosh']]
};
// the language each ad voice is made for (picking it switches the language)
const AD_VOICE_LANG: Record<string, string> = { shubh_en_ads: 'en-IN', varun_en_ads: 'en-IN', nachiket_en_ads: 'en-IN', simran_en_ads: 'en-IN', shubh_enhi_ads: 'hi-IN', sunny_hi_ads: 'hi-IN', ritu_hi_ads_formal: 'hi-IN' };
const AI_LANGS: [string, string][] = [['en-IN', 'English'], ['hi-IN', 'Hindi'], ['te-IN', 'Telugu'], ['ta-IN', 'Tamil'], ['kn-IN', 'Kannada'], ['ml-IN', 'Malayalam'], ['mr-IN', 'Marathi'], ['bn-IN', 'Bengali'], ['gu-IN', 'Gujarati'], ['pa-IN', 'Punjabi'], ['od-IN', 'Odia']];
const SCRIPT_MAX = 1500;
const MY_SCRIPT_MAX = 1000; // the AI's limit for your own (cloned) voice
const PITCHES: [number, string][] = [[-0.3, 'Much deeper'], [-0.15, 'Deeper'], [0, 'Normal'], [0.15, 'Higher'], [0.3, 'Much higher']];
// Line to read aloud when recording your voice for the AI (10-15 seconds).
const READ_LINE: Record<string, string> = {
  'en-IN': 'Welcome to our new project. Beautiful homes in a great location, with parks, a clubhouse and easy loans. Visit our site office this weekend and book your dream home today.',
  'hi-IN': 'हमारे नए प्रोजेक्ट में आपका स्वागत है। शानदार लोकेशन पर सुंदर घर, पार्क, क्लबहाउस और आसान लोन के साथ। इस वीकेंड हमारे साइट ऑफिस आइए और आज ही अपना सपनों का घर बुक कीजिए।',
  'te-IN': 'మా కొత్త ప్రాజెక్ట్‌కు స్వాగతం. మంచి లొకేషన్‌లో అందమైన ఇళ్ళు, పార్కులు, క్లబ్‌హౌస్ మరియు సులభమైన లోన్లతో. ఈ వీకెండ్ మా సైట్ ఆఫీస్‌కు రండి, ఈరోజే మీ కలల ఇంటిని బుక్ చేసుకోండి.'
};
// AudioBuffer -> mono 16-bit WAV (at most maxSec seconds), for the voice sample upload.
const toWav = (buf: AudioBuffer, maxSec: number) => {
  const sr = buf.sampleRate, n = Math.min(buf.length, Math.floor(sr * maxSec));
  const out = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, sr, true); out.setUint32(28, sr * 2, true);
  out.setUint16(32, 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * 2, true);
  const ch = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  for (let i = 0; i < n; i++) {
    let v = 0; for (const d of ch) v += d[i]; v /= ch.length;
    v = Math.max(-1, Math.min(1, v)); out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([out.buffer], { type: 'audio/wav' });
};
const SIZE_LABELS: Record<Format, [string, string]> = { square: ['Square 1:1', 'Feed'], portrait: ['Vertical 9:16', 'Reels, Stories, Status'], landscape: ['Wide 16:9', 'YouTube'] };
const XFADE = 0.6;
const MAX_CLIPS = 20;
// Longest a single video clip may run on the track (lets a clip use its original length, up to this safety ceiling).
const VIDEO_MAX = 120;
// Default length for a newly added silent video clip (it can be dragged out to the original length afterwards).
const VIDEO_ADD_DEFAULT = 30;

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const uid = () => Math.random().toString(36).slice(2, 10);
const fmtT = (s: number) => { const t = Math.max(0, s); return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`; };
// Phone editor: which settings section is open in the bottom sheet (undefined = desktop page).
const SheetCtx = React.createContext<string | null | undefined>(undefined);
// desktop editor: a toolbar button asks a settings box to open, scroll into view and light up
const FocusCtx = React.createContext<{ id: string; n: number }>({ id: '', n: 0 });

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

// The whole picture inside the box (x, y, w, h), on a blurred copy of itself,
// white or a colour. size = how much of the box it fills; zoom/pan from the camera.
const drawWhole = (ctx: CanvasRenderingContext2D, el: HTMLImageElement, x: number, y: number, w: number, h: number, size: number, bg: string, colour: string, zoom = 1, panX = 0) => {
  const iw = el.naturalWidth, ih = el.naturalHeight; if (!iw || !ih) return;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  if (bg === 'white') { ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, w, h); }
  else if (bg === 'theme') { ctx.fillStyle = colour; ctx.fillRect(x, y, w, h); }
  else {
    ctx.filter = 'blur(24px) brightness(0.65)';
    const sc = Math.max(w / iw, h / ih) * 1.1, dw = iw * sc, dh = ih * sc;
    ctx.drawImage(el, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(0,0,0,.15)'; ctx.fillRect(x, y, w, h);
  }
  const sc = Math.min(w / iw, h / ih) * size * Math.min(1.12, zoom), dw = iw * sc, dh = ih * sc;
  ctx.drawImage(el, x + (w - dw) / 2 + panX * w * 0.03, y + (h - dh) / 2, dw, dh);
  ctx.restore();
};
// Boxes for 2 or 3 photos in one frame.
const collageBoxes = (n: number, layout: string, W: number, H: number) => {
  const g = Math.min(W, H) * 0.012;
  const lay = layout === 'auto' || !layout ? (n === 3 ? 'big' : W >= H ? 'row' : 'col') : layout;
  const box = (x: number, y: number, w: number, h: number) => ({ x: x + g / 2, y: y + g / 2, w: w - g, h: h - g });
  if (lay === 'row') return Array.from({ length: n }, (_, k) => box((W / n) * k, 0, W / n, H));
  if (lay === 'col') return Array.from({ length: n }, (_, k) => box(0, (H / n) * k, W, H / n));
  // one big + the rest small (big on the left for wide frames, on top for tall ones)
  const wide = W >= H, rest = n - 1;
  if (wide) return [box(0, 0, W * 0.6, H), ...Array.from({ length: rest }, (_, k) => box(W * 0.6, (H / rest) * k, W * 0.4, H / rest))];
  return [box(0, 0, W, H * 0.6), ...Array.from({ length: rest }, (_, k) => box((W / rest) * k, H * 0.6, W / rest, H * 0.4))];
};
// One photo clip at progress p: filled (camera move), whole, or 2-3 photos in one frame.
const drawPhoto = (ctx: CanvasRenderingContext2D, c: Clip, W: number, H: number, cam: Cam, p: number, colour: string) => {
  const el = c.el as HTMLImageElement;
  const parts = c.parts || [];
  if (!parts.length) {
    if (c.fit === 'whole') drawWhole(ctx, el, 0, 0, W, H, c.size ?? 0.92, c.fitBg || 'blur', colour, cam.zoom, cam.panX);
    else drawCam(ctx, el, W, H, cam);
    return;
  }
  const imgs = [el, ...parts.map((x) => x.el)];
  const boxes = collageBoxes(imgs.length, c.layout || 'auto', W, H);
  ctx.fillStyle = c.fitBg === 'theme' ? colour : c.fitBg === 'white' || !c.fitBg ? '#ffffff' : '#0f172a';
  ctx.fillRect(0, 0, W, H);
  const lay = c.layout === 'auto' || !c.layout ? (imgs.length === 3 ? 'big' : W >= H ? 'row' : 'col') : c.layout;
  imgs.forEach((im, k) => {
    const b = boxes[k]; if (!b) return;
    const start = c.partAnim === 'all' ? 0 : k * 0.16;
    const q = ease(Math.min(1, Math.max(0, (p - start) / 0.14)));
    if (q <= 0) return;
    // slide in from the side the box sits on
    const dx = lay === 'col' ? 0 : (1 - q) * (k === 0 ? -b.w * 0.35 : b.w * 0.35);
    const dy = lay === 'col' ? (1 - q) * (k === 0 ? -b.h * 0.35 : b.h * 0.35) : 0;
    ctx.save(); ctx.globalAlpha *= q;
    ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
    ctx.translate(dx, dy);
    if (c.fit === 'whole') drawWhole(ctx, im, b.x, b.y, b.w, b.h, c.size ?? 0.94, c.fitBg === 'theme' ? 'theme' : 'white', colour);
    else { ctx.translate(b.x, b.y); drawCover(ctx, im, b.w, b.h, 1.02 + 0.06 * p, (k % 2 ? 0.4 : -0.4) * (p - 0.5), 0); }
    ctx.restore();
  });
};

// ---- picture looks and effects on top of the video ----
// The look is painted over one clip (in that clip's own place, so it moves with slides).
const drawLook = (ctx: CanvasRenderingContext2D, look: string, w: number, h: number) => {
  if (!look || look === 'none') return;
  const fill = (op: GlobalCompositeOperation, style: string, a = 1) => { ctx.save(); ctx.globalCompositeOperation = op; ctx.globalAlpha *= a; ctx.fillStyle = style; ctx.fillRect(0, 0, w, h); ctx.restore(); };
  const vignette = (a: number, colour = '0,0,0') => {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    g.addColorStop(0, `rgba(${colour},0)`); g.addColorStop(1, `rgba(${colour},${a})`);
    fill('source-over', g as unknown as string);
  };
  switch (look) {
    case 'warm': fill('soft-light', 'rgba(255,140,40,1)', 0.38); fill('source-over', 'rgba(255,170,90,1)', 0.06); vignette(0.35); break;
    case 'cool': fill('soft-light', 'rgba(40,130,255,1)', 0.38); fill('source-over', 'rgba(150,200,255,1)', 0.05); vignette(0.25); break;
    case 'vivid': fill('saturation', '#ff0000', 0.3); fill('soft-light', '#ffffff', 0.12); break;
    case 'cinema': fill('soft-light', 'rgba(0,150,170,1)', 0.3); fill('soft-light', 'rgba(255,150,70,1)', 0.15); vignette(0.55); break;
    case 'bw': fill('saturation', '#000000', 1); fill('soft-light', '#ffffff', 0.1); break;
    case 'dream': fill('screen', 'rgba(255,205,235,1)', 0.18); vignette(0.35, '255,255,255'); break;
    default: break;
  }
};
// small fixed random numbers for the particles (same every frame and in the exported video)
const rnd = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
let grainTile: HTMLCanvasElement | null = null;
const star = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  ctx.beginPath();
  for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4, rr = k % 2 ? r * 0.28 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill();
};
const drawExtras = (ctx: CanvasRenderingContext2D, W: number, H: number, t: number, extras: string[], cinema: boolean, times?: Record<string, { from: number; till: number }>) => {
  const m = Math.min(W, H);
  // an effect shows for its own time window (from = start, till = how long, 0 = to the end); no window = whole video
  const inWindow = (k: string) => { const w = times?.[k]; return !w || (t >= w.from && (!w.till || t < w.from + w.till)); };
  const on = (k: string) => extras.includes(k) && inWindow(k);
  ctx.save();
  if (on('leak')) {
    ctx.globalCompositeOperation = 'screen';
    ([[0.45, 0.3, '255,120,40'], [1.7, 0.75, '255,70,140']] as const).forEach(([ph, yy, col], i) => {
      const x = W * (0.5 + 0.55 * Math.sin(t * 0.35 + ph)), y = H * (yy + 0.15 * Math.cos(t * 0.27 + i));
      const g = ctx.createRadialGradient(x, y, 0, x, y, m * 0.85);
      g.addColorStop(0, `rgba(${col},0.42)`); g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    });
    ctx.globalCompositeOperation = 'source-over';
  }
  if (on('swirl')) {
    // gold rings of light orbiting the building: a bright head with a fading tail, dimmer behind it
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const cx = W / 2, cy = H * (0.3 + 0.22 * i), rx = W * (0.55 + 0.05 * i), ry = H * 0.06, tilt = -0.16 + 0.1 * i;
      const head = t * (1.3 + 0.25 * i) + i * 2.1, tail = 3.4, steps = 54;
      const pt = (a: number) => { const ex = Math.cos(a) * rx, ey = Math.sin(a) * ry; return [cx + ex * Math.cos(tilt) - ey * Math.sin(tilt), cy + ex * Math.sin(tilt) + ey * Math.cos(tilt)]; };
      // each piece of the ring twice: a wide gold glow, then a thin bright core (like a light streak)
      for (const pass of [0, 1]) {
        for (let k = 0; k < steps; k++) {
          const a0 = head - tail + (tail * k) / steps, a1 = a0 + tail / steps + 0.01;
          const f = (k + 1) / steps, behind = Math.sin(a0) < 0 ? 0.4 : 1;
          const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
          if (pass === 0) { ctx.strokeStyle = `rgba(255,${170 + Math.round(40 * f)},50,${0.55 * f * behind})`; ctx.lineWidth = m * (0.006 + 0.016 * f); ctx.shadowColor = 'rgba(255,160,30,.9)'; ctx.shadowBlur = m * 0.03 * f; }
          else { ctx.strokeStyle = `rgba(255,${235 + Math.round(20 * f)},${170 + Math.round(80 * f)},${0.95 * f * behind})`; ctx.lineWidth = m * (0.002 + 0.005 * f); ctx.shadowBlur = 0; }
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        }
      }
      ctx.shadowBlur = 0;
      ctx.globalCompositeOperation = 'lighter';
      const [hx, hy] = pt(head);
      const g = ctx.createRadialGradient(hx, hy, 0, hx, hy, m * 0.022);
      g.addColorStop(0, 'rgba(255,250,225,.95)'); g.addColorStop(1, 'rgba(255,190,70,0)');
      ctx.fillStyle = g; ctx.fillRect(hx - m * 0.025, hy - m * 0.025, m * 0.05, m * 0.05);
      // sparkle dust left behind the head
      for (let k = 0; k < 10; k++) {
        const a = head - (k + 1) * 0.18 - rnd(i * 31 + k) * 0.1, [px, py] = pt(a);
        ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = `rgba(255,${200 + k * 4},90,${0.9 * (1 - k / 10)})`;
        star(ctx, px + (rnd(k + i * 7) - 0.5) * m * 0.03, py + (rnd(k * 3 + i) - 0.5) * m * 0.03, m * 0.006 * (1 - k / 14));
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  if (on('sparkle')) {
    ctx.shadowColor = 'rgba(255,190,60,.9)'; ctx.shadowBlur = m * 0.012;
    for (let i = 0; i < 45; i++) {
      const x = rnd(i) * W, y = ((rnd(i + 99) * H - t * H * 0.025 * (0.5 + rnd(i + 7))) % H + H) % H;
      const a = Math.max(0, Math.sin(t * (2 + rnd(i + 3) * 3) + i * 1.7)) ** 3;
      if (a < 0.02) continue;
      ctx.fillStyle = `rgba(255,${205 + Math.round(40 * rnd(i + 5))},${90 + Math.round(80 * rnd(i + 9))},${a})`;
      star(ctx, x, y, m * 0.014 * (0.5 + rnd(i + 11)) * (0.6 + 0.4 * a));
    }
    ctx.shadowBlur = 0;
  }
  if (on('snow')) {
    ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = m * 0.006;
    for (let i = 0; i < 90; i++) {
      const near = rnd(i + 50), r = m * (0.003 + 0.007 * near);
      const y = ((rnd(i) * H + t * H * (0.05 + 0.09 * near)) % (H + r * 2)) - r;
      const x = rnd(i + 20) * W + Math.sin(t * (0.5 + rnd(i + 30)) + i) * m * 0.03;
      ctx.fillStyle = `rgba(255,255,255,${0.55 + 0.4 * near})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.shadowBlur = 0;
  }
  if (on('flare')) {
    const k = (t % 7) / 1.6;
    if (k < 1) {
      const x = -W * 0.3 + k * W * 1.6, y = H * 0.28;
      ctx.globalCompositeOperation = 'screen';
      const band = ctx.createLinearGradient(x - m * 0.25, 0, x + m * 0.25, H * 0.15);
      band.addColorStop(0, 'rgba(255,255,255,0)'); band.addColorStop(0.5, 'rgba(255,240,210,.45)'); band.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = band; ctx.fillRect(0, 0, W, H);
      const g = ctx.createRadialGradient(x, y, 0, x, y, m * 0.22);
      g.addColorStop(0, 'rgba(255,250,230,.9)'); g.addColorStop(0.3, 'rgba(255,200,120,.35)'); g.addColorStop(1, 'rgba(255,160,80,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  if (on('grain')) {
    if (!grainTile) {
      grainTile = document.createElement('canvas'); grainTile.width = grainTile.height = 160;
      const g = grainTile.getContext('2d')!, img = g.createImageData(160, 160);
      for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
      g.putImageData(img, 0, 0);
    }
    const pat = ctx.createPattern(grainTile, 'repeat');
    if (pat) {
      ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = 0.14;
      ctx.translate(Math.floor(rnd(Math.floor(t * 24)) * 160), Math.floor(rnd(Math.floor(t * 24) + 5) * 160));
      ctx.fillStyle = pat; ctx.fillRect(-160, -160, W + 320, H + 320);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
  }
  // cinematic look: dark bars at the top and bottom
  if (cinema) { ctx.fillStyle = '#000'; const b = Math.round(H * 0.06); ctx.fillRect(0, 0, W, b); ctx.fillRect(0, H - b, W, b); }
  ctx.restore();
};

// ---- camera moves on photos (drone / walkthrough feel) ----
const CAM_MOVES: Array<[string, string, string]> = [
  ['auto', 'Auto mix', 'A different move for each photo'],
  ['flyin', 'Drone fly-in', 'Slow push towards the building from above, with a slight turn'],
  ['reveal', 'Drone reveal', 'Starts close, then pulls back and rises to show the whole site'],
  ['flyover', 'Fly over', 'Smooth sweep across - good for aerial views and master plans'],
  ['walk', 'Walk in', 'Moves forward at eye level with a soft step - entrances, lobbies, rooms'],
  ['look', 'Look around', 'Slow turn left or right - interiors and amenities'],
  ['gentle', 'Gentle zoom', 'Slight zoom and pan'],
  ['still', 'No movement', 'The photo stays still']
];
const AUTO_ORDER = ['flyin', 'flyover', 'walk', 'reveal', 'look'];
const CAM_SPEEDS: Array<[number, string]> = [[0.6, 'Slow'], [1, 'Normal'], [1.5, 'Fast']];
// how one clip changes into the next (during the XFADE overlap)
const TRANSITIONS: Array<[string, string, string]> = [['fade', 'Dissolve', 'The next clip slowly appears'], ['cut', 'Cut', 'Changes instantly'], ['slide', 'Slide', 'The next clip pushes in from the side'],
  ['zoom', 'Zoom', 'Zooms into the next clip'], ['whip', 'Whip', 'A very fast blurred swipe'], ['flash', 'Flash', 'A white flash'],
  ['up', 'Slide up', 'The next clip pushes in from below'], ['wipe', 'Wipe', 'A line wipes across to the next clip'], ['circle', 'Circle', 'The next clip opens in a growing circle'],
  ['spin', 'Spin', 'The next clip spins in'], ['blur', 'Blur', 'Blurs into the next clip'], ['glitch', 'Glitch', 'A quick digital glitch'],
  ['leak', 'Light burst', 'A warm burst of light'], ['doors', 'Doors', 'The next clip opens from the middle']];
const ease = (p: number) => p * p * (3 - 2 * p);
type Cam = { zoom: number; panX: number; panY: number; rot: number; dy: number };
// Where the camera is at progress p (0..1) through a photo. speed scales how far it travels.
const camAt = (move: string, p: number, index: number, speed: number): Cam => {
  const m = move === 'auto' ? AUTO_ORDER[index % AUTO_ORDER.length] : move;
  const e = ease(Math.min(1, Math.max(0, p))), k = speed;
  const dir = index % 2 ? 1 : -1;
  switch (m) {
    case 'flyin': return { zoom: 1.04 + 0.32 * k * e, panX: 0, panY: 0.35 * (1 - e), rot: dir * 0.025 * k * e, dy: 0 };
    case 'reveal': return { zoom: 1.04 + 0.42 * k * (1 - e), panX: 0, panY: -0.5 + 0.7 * e, rot: dir * 0.02 * k * (1 - e), dy: 0 };
    case 'flyover': return { zoom: 1.12 + 0.14 * k, panX: dir * (-0.75 + 1.5 * e), panY: 0.25 - 0.5 * e, rot: 0, dy: 0 };
    case 'walk': return { zoom: 1.06 + 0.3 * k * p, panX: 0, panY: 0, rot: 0, dy: Math.sin(p * Math.PI * 2 * Math.max(2, Math.round(3 * k))) * 0.006 * k };
    case 'look': return { zoom: 1.22 + 0.06 * k, panX: dir * (-0.7 + 1.4 * e), panY: 0, rot: dir * 0.008 * (e - 0.5), dy: 0 };
    case 'still': return { zoom: 1, panX: 0, panY: 0, rot: 0, dy: 0 };
    default: return { zoom: 1.02 + 0.08 * k * (index % 2 ? 1 - p : p), panX: (index % 3 === 0 ? -0.6 : index % 3 === 1 ? 0.6 : 0) * (p - 0.5), panY: 0, rot: 0, dy: 0 };
  }
};
// Draws a photo with a camera: zoom + pan, a small turn (extra zoom keeps the corners
// covered) and a small up/down step (share of the height).
const drawCam = (ctx: CanvasRenderingContext2D, el: HTMLImageElement | HTMLVideoElement, W: number, H: number, c: Cam) => {
  if (!c.rot && !c.dy) { drawCover(ctx, el, W, H, c.zoom, c.panX, c.panY); return; }
  const a = Math.abs(c.rot);
  const cover = Math.cos(a) + Math.sin(a) * Math.max(W / H, H / W) + Math.abs(c.dy) * 2.2;
  ctx.save();
  ctx.translate(W / 2, H / 2 + c.dy * H);
  ctx.rotate(c.rot);
  ctx.translate(-W / 2, -H / 2);
  drawCover(ctx, el, W, H, c.zoom * cover, c.panX, c.panY);
  ctx.restore();
};

// A logo on the video. x, y = its centre as a share of the width / height, so
// it can sit anywhere (drag it on the preview) and keeps its place in any size.
type LogoKind = 'company' | 'project';
// from / till: when the logo shows (seconds; till 0 or unset = till the end)
type LogoItem = { kind: LogoKind; url: string; img: HTMLImageElement; x: number; y: number; size: number; bg: boolean; from?: number; till?: number; onCard?: boolean; cardX?: number; cardY?: number }; // onCard false = not on the contact card; cardX/Y: moved there (centre, 0-1)
const logoShownAt = (l: LogoItem, t: number) => t >= (l.from || 0) && (!l.till || t < (l.from || 0) + l.till);
type Overlay = { texts?: TextItem[]; titleAnim?: string; cardText?: string; title: string; company: string; offer: string; phone: string; pal: Pal; logos: LogoItem[]; offerPos: OfferPos; offerStyle: string;
  // offer: centre (share of width / height) when dragged; effects in / while showing / out; shown from–till (seconds, till 0 = to the end)
  offerX: number; offerY: number; offerIn: string; offerLoop: string; offerOut: string; offerFrom: number; offerTill: number; offerOnCard?: boolean; phoneXY?: { x: number; y: number } | null; phoneOnPhotos?: boolean; phoneOnCard?: boolean; cardTextXY?: { x: number; y: number } | null; cardTextBg?: 'none' | 'box' | 'theme'; // false = phone number hidden there // phoneXY: phone moved on the contact card
  // more offers (e.g. different prices): shown one after another in the same place, or all together stacked
  moreOffers?: string[]; offerShow?: 'turns' | 'together' };
type OfferPos = 'top' | 'bottom' | 'free';
// extra text on the video (text tracks): its own words, place (centre, share of width / height), design, effects and time
type TextItem = { id: string; text: string; x: number; y: number; style: string; fxIn: string; fxLoop: string; fxOut: string; from: number; till: number; onCard?: boolean; offVideo?: boolean; cardX?: number; cardY?: number }; // onCard: also on the contact card (in its own place there); offVideo: only on the card
// a text item drawn like the offer, in its own place and time
const textOverlay = (o: Overlay, it: TextItem): Overlay => ({ ...o, offer: it.text, moreOffers: [], offerShow: 'turns', offerPos: 'free', offerX: it.x, offerY: it.y, offerStyle: it.style, offerIn: it.fxIn, offerLoop: it.fxLoop, offerOut: it.fxOut, offerFrom: it.from, offerTill: it.till, offerOnCard: false });
// the same text on the contact card: its own place there, shown for the whole card
const cardTextOverlay = (o: Overlay, it: TextItem): Overlay => ({ ...textOverlay(o, it), offerX: it.cardX ?? it.x, offerY: it.cardY ?? 0.78, offerFrom: 0, offerTill: 0 });
const textShownAt = (it: TextItem, t: number, tEnd: number) => !it.offVideo && t >= it.from && t <= (it.till > 0 ? Math.min(tEnd, it.from + it.till) : tEnd);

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

// Offer banner designs. layoutOffer measures the banner; drawOffer paints it
// with its top-left corner at (x, y); offerFx then animates it.
type OfferLayout = { lines: string[]; w: number; h: number; fs: number; lh: number };
const layoutOffer = (ctx: CanvasRenderingContext2D, W: number, H: number, o: Overlay): OfferLayout | null => {
  const text = o.offer.trim();
  if (!text) return null;
  const m = Math.min(W, H), pad = m * 0.035;
  const widest = (lines: string[]) => Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
  if (o.offerStyle === 'burst') {
    // shrink the letters until the whole offer fits in 5 lines
    let fs = m * 0.044, lines: string[] = [];
    for (; fs > m * 0.026; fs *= 0.92) {
      ctx.font = adFont(fs, 900);
      lines = wrap(ctx, text, fs * 6, 99);
      if (lines.length <= 5) break;
    }
    lines = lines.slice(0, 5);
    const lh = fs * 1.18;
    const d = Math.min(m * 0.52, Math.max(m * 0.28, Math.hypot(widest(lines), lines.length * lh) * 1.12));
    return { lines, w: d, h: d, fs, lh };
  }
  const plain = o.offerStyle === 'plain'; // no box: slightly bigger letters
  const big = o.offerStyle === 'gold3d'; // big bold 3D letters, no box
  const fs = m * (big ? 0.075 : plain ? 0.06 : 0.05), lh = m * (big ? 0.088 : plain ? 0.072 : 0.062);
  ctx.font = big ? `italic ${adFont(fs, 900)}` : adFont(fs, plain ? 900 : 800);
  const lines = wrap(ctx, text, o.offerStyle === 'strip' ? W - pad * 4 : W * 0.8, 2);
  const tw = widest(lines);
  const extra: Record<string, number> = { ribbon: m * 0.12, tag: m * 0.15, glass: m * 0.11, plain: m * 0.03, pin: m * 0.08 + fs * 0.95, festive: m * 0.16, gold3d: m * 0.06, darkbox: m * 0.09 };
  const w = o.offerStyle === 'strip' ? W : Math.min(W - pad * 2 - (o.offerStyle === 'ribbon' ? m * 0.08 : 0), tw + (extra[o.offerStyle] ?? m * 0.08));
  const h = lines.length * lh + m * 0.04 + (o.offerStyle === 'card' ? m * 0.03 : 0) + (o.offerStyle === 'strip' ? m * 0.02 : 0) + (o.offerStyle === 'festive' ? m * 0.035 : 0) + (o.offerStyle === 'darkbox' || o.offerStyle === 'pin' ? m * 0.012 : 0);
  return { lines, w, h, fs, lh };
};

// Paints the banner, still, with its top-left corner at (x, y). chars >= 0
// shows only that many letters (typewriter effect).
const drawOffer = (ctx: CanvasRenderingContext2D, W: number, H: number, o: Overlay, L: OfferLayout, x: number, y: number, chars = -1) => {
  const { c1, c2, accent } = o.pal;
  const m = Math.min(W, H);
  const { w, h, lines, fs, lh } = L;
  const ink = inkOn(c1, c2), accInk = inkOn(accent);
  const grad = () => { const g = ctx.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, c1); g.addColorStop(1, c2); return g; };
  const text = (cx: number, cy: number, color: string | CanvasGradient, weight = 800, outline = '', italic = false) => {
    ctx.font = italic ? `italic ${adFont(fs, weight)}` : adFont(fs, weight); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
    if (outline) { ctx.strokeStyle = outline; ctx.lineWidth = fs * 0.14; ctx.lineJoin = 'round'; }
    const put = (t: string, px: number, py: number) => { if (outline) ctx.strokeText(t, px, py); ctx.fillText(t, px, py); };
    let left = chars < 0 ? Infinity : chars;
    lines.forEach((l, k) => {
      const ly = cy + (k - (lines.length - 1) / 2) * lh;
      if (left >= l.length) { put(l, cx, ly); left -= l.length + 1; return; }
      if (left > 0) { ctx.textAlign = 'left'; put(l.slice(0, left), cx - ctx.measureText(l).width / 2, ly); ctx.textAlign = 'center'; }
      left = 0;
    });
  };
  const shadow = (on: boolean) => { ctx.shadowColor = on ? 'rgba(0,0,0,.4)' : 'transparent'; ctx.shadowBlur = on ? m * 0.025 : 0; ctx.shadowOffsetY = on ? m * 0.006 : 0; };
  const st = o.offerStyle;

  ctx.save();
  if (st === 'burst') { const cx = x + w / 2, cy = y + h / 2; ctx.translate(cx, cy); ctx.rotate(-0.12); ctx.translate(-cx, -cy); }

  if (st === 'plain') {
    // just the words: white with a soft dark edge so they read on any photo
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = m * 0.02; ctx.shadowOffsetY = m * 0.004;
    text(x + w / 2, y + h / 2, '#ffffff', 900, 'rgba(0,0,0,.55)');
    shadow(false);
  } else if (st === 'strip') {
    ctx.globalAlpha = 0.94; ctx.fillStyle = grad(); ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1; ctx.fillStyle = accent;
    ctx.fillRect(x, y, w, m * 0.008); ctx.fillRect(x, y + h - m * 0.008, w, m * 0.008);
    text(x + w / 2, y + h / 2, ink);
  } else if (st === 'ribbon') {
    // classic banner ribbon: two notched tails tucked behind the band, with a
    // darker fold where each tail meets it
    const tail = m * 0.07, drop = h * 0.28, fold = m * 0.03;
    [-1, 1].forEach((side) => {
      const inner = side < 0 ? x + fold : x + w - fold, outer = side < 0 ? x - tail : x + w + tail;
      ctx.beginPath(); ctx.moveTo(inner, y + drop); ctx.lineTo(outer, y + drop); ctx.lineTo(outer + side * -tail * 0.35, y + drop + h / 2); ctx.lineTo(outer, y + drop + h); ctx.lineTo(inner, y + drop + h); ctx.closePath();
      ctx.fillStyle = accent; ctx.fill(); ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fill();
      const edge = side < 0 ? x : x + w;
      ctx.beginPath(); ctx.moveTo(edge, y + h); ctx.lineTo(edge + side * -fold, y + h); ctx.lineTo(edge + side * -fold, y + h + drop); ctx.closePath();
      ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fill();
    });
    shadow(true); ctx.fillStyle = accent; ctx.fillRect(x, y, w, h); shadow(false);
    ctx.setLineDash([m * 0.012, m * 0.008]); ctx.lineWidth = m * 0.003; ctx.strokeStyle = accInk; ctx.globalAlpha = 0.5;
    ctx.beginPath(); ctx.moveTo(x + m * 0.015, y + m * 0.012); ctx.lineTo(x + w - m * 0.015, y + m * 0.012); ctx.moveTo(x + m * 0.015, y + h - m * 0.012); ctx.lineTo(x + w - m * 0.015, y + h - m * 0.012); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    text(x + w / 2, y + h / 2, accInk, 900);
  } else if (st === 'tag') {
    const tip = h * 0.45;
    shadow(true);
    ctx.beginPath(); ctx.moveTo(x, y + h / 2); ctx.lineTo(x + tip, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x + tip, y + h); ctx.closePath();
    ctx.lineJoin = 'round'; ctx.lineWidth = m * 0.012; ctx.strokeStyle = accent; ctx.fillStyle = accent; ctx.fill(); ctx.stroke(); shadow(false);
    ctx.beginPath(); ctx.arc(x + tip * 0.75, y + h / 2, m * 0.013, 0, Math.PI * 2); ctx.fillStyle = c1; ctx.fill();
    ctx.lineWidth = m * 0.004; ctx.strokeStyle = '#fff'; ctx.stroke();
    text(x + tip + (w - tip) / 2, y + h / 2, accInk, 900);
  } else if (st === 'burst') {
    const cx = x + w / 2, cy = y + h / 2, R = w / 2, spikes = 26;
    shadow(true);
    ctx.beginPath();
    for (let k = 0; k < spikes * 2; k++) { const r = k % 2 ? R * 0.86 : R; const a = (k / (spikes * 2)) * Math.PI * 2; ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
    ctx.closePath(); ctx.fillStyle = accent; ctx.fill(); shadow(false);
    ctx.setLineDash([m * 0.01, m * 0.007]); ctx.lineWidth = m * 0.004; ctx.strokeStyle = accInk; ctx.globalAlpha = 0.45;
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.8, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    text(cx, cy, accInk, 900);
  } else if (st === 'card') {
    const tabH = m * 0.05, top = y + tabH * 0.6;
    shadow(true); roundRect(ctx, x, top, w, h - tabH * 0.6, m * 0.022); ctx.fillStyle = 'rgba(255,255,255,.97)'; ctx.fill(); shadow(false);
    ctx.font = adFont(m * 0.027, 900);
    const label = 'SPECIAL OFFER', tw = ctx.measureText(label).width + m * 0.05;
    roundRect(ctx, x + m * 0.03, y, tw, tabH, tabH / 2); ctx.fillStyle = accent; ctx.fill();
    ctx.fillStyle = accInk; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, x + m * 0.03 + tw / 2, y + tabH / 2);
    text(x + w / 2, top + (h - tabH * 0.6) / 2 + m * 0.008, inkOn(c1) === '#ffffff' ? c1 : '#111827', 900);
  } else if (st === 'glass') {
    roundRect(ctx, x, y, w, h, m * 0.02); ctx.fillStyle = 'rgba(15,23,42,.62)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = m * 0.003; ctx.stroke();
    ctx.save(); roundRect(ctx, x, y, w, h, m * 0.02); ctx.clip(); ctx.fillStyle = accent; ctx.fillRect(x, y, m * 0.018, h); ctx.restore();
    text(x + w / 2 + m * 0.009, y + h / 2, '#ffffff');
  } else if (st === 'darkbox' || st === 'pin') {
    // deep glossy box in a dark shade of the main colour (like a premium label)
    const r = m * 0.022;
    shadow(true); roundRect(ctx, x, y, w, h, r);
    const g = ctx.createLinearGradient(x, y, x, y + h); g.addColorStop(0, shade(c1, 0.55)); g.addColorStop(1, shade(c1, 0.78));
    ctx.fillStyle = g; ctx.fill(); shadow(false);
    ctx.save(); roundRect(ctx, x, y, w, h, r); ctx.clip();
    const hi = ctx.createLinearGradient(x, y, x, y + h * 0.5); hi.addColorStop(0, 'rgba(255,255,255,.16)'); hi.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hi; ctx.fillRect(x, y, w, h * 0.5); ctx.restore();
    roundRect(ctx, x, y, w, h, r); ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = m * 0.002; ctx.stroke();
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = m * 0.01; ctx.shadowOffsetY = m * 0.003;
    if (st === 'pin') {
      const iw = fs * 0.95;
      drawPin(ctx, x + m * 0.035 + iw / 2, y + h / 2, fs * 1.05);
      text(x + m * 0.035 + iw + (w - m * 0.035 - iw) / 2, y + h / 2, '#ffffff', 900);
    } else text(x + w / 2, y + h / 2, '#ffffff', 900);
    shadow(false);
  } else if (st === 'festive') {
    // festive offer badge: rich red with a double gold frame, gold corners and gold letters
    const r = m * 0.03, gold = (y0: number, y1: number) => { const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, '#fff3b0'); g.addColorStop(0.45, '#f5c542'); g.addColorStop(0.55, '#d99a1e'); g.addColorStop(1, '#fde68a'); return g; };
    shadow(true); roundRect(ctx, x, y, w, h, r);
    const red = ctx.createLinearGradient(x, y, x, y + h); red.addColorStop(0, '#c81e1e'); red.addColorStop(1, '#7a0f12');
    ctx.fillStyle = red; ctx.fill(); shadow(false);
    ctx.lineWidth = m * 0.009; ctx.strokeStyle = gold(y, y + h); roundRect(ctx, x, y, w, h, r); ctx.stroke();
    const ins = m * 0.014; ctx.lineWidth = m * 0.003; roundRect(ctx, x + ins, y + ins, w - ins * 2, h - ins * 2, r * 0.7); ctx.stroke();
    // gold diamonds at the sides and dots at the corners
    ctx.fillStyle = gold(y, y + h);
    [x, x + w].forEach((ex) => { const d = m * 0.022; ctx.beginPath(); ctx.moveTo(ex, y + h / 2 - d); ctx.lineTo(ex + d * 0.7, y + h / 2); ctx.lineTo(ex, y + h / 2 + d); ctx.lineTo(ex - d * 0.7, y + h / 2); ctx.closePath(); ctx.fill(); });
    [[x + ins * 2.2, y + ins * 2.2], [x + w - ins * 2.2, y + ins * 2.2], [x + ins * 2.2, y + h - ins * 2.2], [x + w - ins * 2.2, y + h - ins * 2.2]].forEach(([px, py]) => { ctx.beginPath(); ctx.arc(px, py, m * 0.005, 0, Math.PI * 2); ctx.fill(); });
    ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = m * 0.008; ctx.shadowOffsetY = m * 0.003;
    text(x + w / 2, y + h / 2, gold(y + h * 0.2, y + h * 0.8), 900, '#5b0a0c');
    shadow(false);
  } else if (st === 'gold3d') {
    // big slanted yellow letters with a deep 3D edge and a soft shadow - no box
    const d = Math.max(1, fs * 0.018), cx = x + w / 2, cy = y + h / 2;
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = m * 0.02; ctx.shadowOffsetY = m * 0.01;
    text(cx + d * 6, cy + d * 6, '#5a3a06', 900, '', true);
    shadow(false);
    for (let k = 5; k >= 1; k--) text(cx + d * k, cy + d * k, k > 3 ? '#8a5a0b' : '#b7791f', 900, '', true);
    const g = ctx.createLinearGradient(0, cy - fs * 0.6, 0, cy + fs * 0.6); g.addColorStop(0, '#fff7c2'); g.addColorStop(0.5, '#fde047'); g.addColorStop(1, '#f2b705');
    text(cx, cy, g, 900, '', true);
  } else if (st === 'neon') {
    roundRect(ctx, x, y, w, h, m * 0.025); ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fill();
    ctx.shadowColor = accent; ctx.shadowBlur = m * 0.035; ctx.strokeStyle = accent; ctx.lineWidth = m * 0.006; ctx.stroke(); ctx.stroke();
    ctx.shadowBlur = m * 0.02; text(x + w / 2, y + h / 2, '#ffffff'); ctx.shadowBlur = 0;
  } else {
    roundRect(ctx, x, y, w, h, m * 0.025); ctx.fillStyle = grad(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = m * 0.004; ctx.stroke();
    text(x + w / 2, y + h / 2, ink);
  }
  ctx.restore();
};

// ---- offer effects ----
const FX_IN: Array<[string, string]> = [
  ['slide', 'Slide in'], ['fade', 'Dissolve'], ['flash', 'Flash'], ['zoom', 'Zoom in'], ['pop', 'Bounce pop'], ['drop', 'Drop in'],
  ['left', 'From left'], ['right', 'From right'], ['spin', 'Spin in'], ['wipe', 'Wipe'], ['type', 'Typewriter'], ['words', 'Word by word'],
  ['letters', 'Letters rise'], ['blur', 'Blur in'], ['flip', 'Flip in'], ['elastic', 'Elastic'], ['glitch', 'Glitch'], ['rise', 'Rise up'], ['none', 'No effect']
];
const FX_LOOP: Array<[string, string]> = [['none', 'Stay still'], ['pulse', 'Pulse'], ['shine', 'Shine sweep'], ['blink', 'Blink'], ['shake', 'Shake'], ['float', 'Float'],
  ['glow', 'Glow'], ['wave', 'Wave'], ['heartbeat', 'Heartbeat'], ['swing', 'Swing']];
const FX_OUT: Array<[string, string]> = [['none', 'Stay till end'], ['fade', 'Dissolve out'], ['flash', 'Flash out'], ['zoom', 'Zoom out'], ['shrink', 'Shrink away'], ['slide', 'Slide out'],
  ['blur', 'Blur out'], ['flip', 'Flip out'], ['drop', 'Drop down']];
// how the project name comes in (at the start of the video)
const TITLE_FX: Array<[string, string]> = [['none', 'Still'], ['fade', 'Fade up'], ['letters', 'Letter by letter'], ['type', 'Typewriter'], ['zoom', 'Zoom in'],
  ['left', 'Slide from left'], ['split', 'Rise from a line'], ['underline', 'Underline draw'], ['glow', 'Golden glow']];
// a colour look for the photos and videos (not the text)
const LOOKS: Array<[string, string]> = [['none', 'Natural'], ['warm', 'Warm sunset'], ['cool', 'Cool modern'], ['vivid', 'Vivid'], ['cinema', 'Cinematic'], ['bw', 'Black & white'], ['dream', 'Soft dream']];
// effects on top of the whole video (any number of them)
const EXTRAS: Array<[string, string, string]> = [['swirl', 'Golden light swirl', 'Glowing gold rings of light circle around the building'], ['sparkle', 'Sparkles', 'Twinkling gold sparkles'],
  ['snow', 'Snow', 'Soft snowflakes falling'], ['leak', 'Light leaks', 'Warm light drifting over the picture'], ['flare', 'Lens flare', 'A bright light sweeps across now and then'], ['grain', 'Film grain', 'A fine film texture']];
const elasticOut = (p: number) => (p <= 0 ? 0 : p >= 1 ? 1 : 2 ** (-10 * p) * Math.sin((p * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1);
const FX_IN_SECS = 0.8, FX_OUT_SECS = 0.6;
const easeOut = (p: number) => 1 - (1 - p) ** 3;
const backOut = (p: number) => { const c = 1.9; return 1 + (c + 1) * (p - 1) ** 3 + c * (p - 1) ** 2; };
const bounceOut = (p: number) => {
  if (p < 1 / 2.75) return 7.5625 * p * p;
  if (p < 2 / 2.75) { p -= 1.5 / 2.75; return 7.5625 * p * p + 0.75; }
  if (p < 2.5 / 2.75) { p -= 2.25 / 2.75; return 7.5625 * p * p + 0.9375; }
  p -= 2.625 / 2.75; return 7.5625 * p * p + 0.984375;
};

// Where the offer banner sits (top-left corner) for its position setting.
const offerRect = (ctx: CanvasRenderingContext2D, W: number, H: number, o: Overlay) => {
  const L = layoutOffer(ctx, W, H, o);
  if (!L) return null;
  const m = Math.min(W, H), pad = m * 0.035;
  const bottom = o.phone.trim() && o.phoneOnPhotos !== false ? H - m * 0.11 : H;
  const burst = o.offerStyle === 'burst';
  const side = o.offerStyle === 'ribbon' ? m * 0.07 : 0; // ribbon tails stick out
  if (o.offerPos === 'free') {
    const x = Math.min(W - L.w - side, Math.max(side, o.offerX * W - L.w / 2));
    const y = Math.min(H - L.h, Math.max(0, o.offerY * H - L.h / 2));
    return { L, x, y };
  }
  // keep the top banner below any logo placed near the top
  const logoBottom = Math.max(0, ...o.logos.map((l) => logoBox(l, W, H)).filter((b) => b.y < H * 0.3 && (!burst || b.x + b.w > W - pad - L.w)).map((b) => b.y + b.h + m * 0.012));
  const y = o.offerPos === 'top' ? Math.max(pad, logoBottom + pad * 0.6) : bottom - pad - L.h;
  const x = burst ? W - pad - L.w : (W - L.w) / 2;
  return { L, x, y };
};

// All the offers: one = as before; several = in turns (the shown time split
// between them) or together (stacked, each coming in a little after the last).
const drawOffers = (ctx: CanvasRenderingContext2D, W: number, H: number, o: Overlay, t: number, tEnd: number, still: boolean) => {
  const list = [o.offer, ...(o.moreOffers || [])].map((x) => x.trim()).filter(Boolean);
  if (list.length <= 1) { drawOfferFx(ctx, W, H, { ...o, offer: list[0] || '' }, t, tEnd, still); return; }
  const from = Math.max(0, o.offerFrom);
  const till = o.offerTill > 0 ? Math.min(tEnd, from + o.offerTill) : tEnd;
  if (o.offerShow !== 'together') {
    if (still) { drawOfferFx(ctx, W, H, { ...o, offer: list[0] }, t, tEnd, true); return; }
    const slot = Math.max(1, (till - from) / list.length);
    const i = Math.min(list.length - 1, Math.max(0, Math.floor((t - from) / slot)));
    drawOfferFx(ctx, W, H, { ...o, offer: list[i], offerFrom: from + i * slot, offerTill: slot }, t, Math.min(till, from + (i + 1) * slot), false);
    return;
  }
  const m = Math.min(W, H), gap = m * 0.018;
  const items = list.map((text) => ({ o: { ...o, offer: text }, r: offerRect(ctx, W, H, { ...o, offer: text }) })).filter((x) => x.r) as Array<{ o: Overlay; r: { L: OfferLayout; x: number; y: number } }>;
  if (!items.length) return;
  const heights = items.map((x) => x.r.L.h + gap);
  const total = heights.reduce((a, b) => a + b, 0) - gap;
  const r0 = items[0].r;
  // stack downwards from the first banner, or upwards when it sits low; keep inside the frame
  let top = r0.y + r0.L.h / 2 > H / 2 && o.offerPos !== 'free' ? r0.y + r0.L.h - total : r0.y;
  top = Math.max(m * 0.02, Math.min(H - total - m * 0.02, top));
  let y = top;
  items.forEach((it, i) => {
    drawOfferFx(ctx, W, H, { ...it.o, offerFrom: from + i * 0.4, offerTill: o.offerTill > 0 ? Math.max(1, o.offerTill - i * 0.4) : 0 }, t, tEnd, still, y - it.r.y);
    y += heights[i];
  });
};

let fxCanvas: HTMLCanvasElement | null = null;
// Draws the offer at video time t with its effects: the banner is painted on
// a small canvas of its own, then moved / scaled / faded / wiped onto the frame.
const drawOfferFx = (ctx: CanvasRenderingContext2D, W: number, H: number, o: Overlay, t: number, tEnd: number, still: boolean, shiftY = 0) => {
  const r = offerRect(ctx, W, H, o);
  if (!r) return;
  const { L, x } = r;
  const y = r.y + shiftY;
  const m = Math.min(W, H);
  const from = Math.max(0, o.offerFrom);
  const till = o.offerTill > 0 ? Math.min(tEnd, from + o.offerTill) : tEnd;
  if (!still && (t < from || t > till)) return;
  const local = still ? 99 : t - from;
  const left = still ? 99 : till - t;
  const totalChars = L.lines.join(' ').length;
  const typeSecs = Math.max(FX_IN_SECS, totalChars * 0.06);
  const words = L.lines.join(' ').split(' ');
  const inSecs = o.offerIn === 'type' ? typeSecs : o.offerIn === 'words' ? Math.max(FX_IN_SECS, words.length * 0.22) : o.offerIn === 'letters' ? Math.max(FX_IN_SECS, totalChars * 0.035) : FX_IN_SECS;
  const p = Math.min(1, local / inSecs), e = easeOut(p);
  const q = o.offerOut !== 'none' ? Math.min(1, Math.max(0, 1 - left / FX_OUT_SECS)) : 0;
  const cx = x + L.w / 2, cy = y + L.h / 2;
  const fromTop = cy < H / 2;
  let alpha = 1, dx = 0, dy = 0, scale = 1, rot = 0, wipe = 1, flash = 0, screenFlash = 0, shine = -1, chars = -1, sy = 1, blur = 0, rise = 0, glow = 0, skew = 0;

  switch (o.offerIn) {
    case 'slide': dy = (1 - e) * (fromTop ? -(y + L.h + m * 0.05) : H - y); alpha = Math.min(1, p * 2); break;
    case 'fade': alpha = p; break;
    case 'flash': flash = 1 - p; screenFlash = p < 0.35 ? 0.7 * (1 - p / 0.35) : 0; alpha = Math.min(1, p * 5); break;
    case 'zoom': scale = 0.2 + 0.8 * e; alpha = e; break;
    case 'pop': scale = Math.max(0, backOut(p)); alpha = Math.min(1, p * 4); break;
    case 'drop': dy = -(1 - bounceOut(p)) * (y + L.h + m * 0.05); break;
    case 'left': dx = -(1 - e) * (x + L.w + m * 0.08); break;
    case 'right': dx = (1 - e) * (W - x + m * 0.08); break;
    case 'spin': rot = -(1 - e) * Math.PI * 2; scale = 0.1 + 0.9 * e; alpha = e; break;
    case 'wipe': wipe = e; break;
    case 'type': chars = p >= 1 ? -1 : Math.floor(p * totalChars); break;
    case 'words': { const n = Math.floor(p * words.length) + 1; chars = p >= 1 || n >= words.length ? -1 : words.slice(0, n).join(' ').length; alpha = Math.min(1, p * 6); break; }
    case 'letters': chars = p >= 1 ? -1 : Math.min(totalChars, Math.floor(p * totalChars) + 1); dy = (1 - e) * m * 0.04; alpha = Math.min(1, p * 3); break;
    case 'blur': blur = (1 - e) * m * 0.03; alpha = e; break;
    case 'flip': sy = Math.max(0.001, backOut(p)); alpha = Math.min(1, p * 4); break;
    case 'elastic': scale = Math.max(0.001, elasticOut(p)); alpha = Math.min(1, p * 5); break;
    case 'glitch': if (p < 1) { dx = Math.sin(p * 97) * m * 0.04 * (1 - p); skew = Math.sin(p * 53) * 0.35 * (1 - p); alpha = p < 0.1 ? 0 : Math.floor(p * 14) % 3 === 1 ? 0.3 : 1; } break;
    case 'rise': rise = 1 - e; break;
    default: break;
  }
  // while on screen (after it has come in)
  const on = local - inSecs;
  if (on > 0 && q === 0) {
    switch (o.offerLoop) {
      case 'pulse': scale *= 1 + 0.045 * Math.sin(on * Math.PI * 2 * 0.9); break;
      case 'blink': alpha *= on % 1.2 < 0.9 ? 1 : 0.25; break;
      case 'shake': { const k = on % 2.2; if (k < 0.5) rot += 0.07 * Math.sin(k * 45) * (1 - k / 0.5); break; }
      case 'float': dy += Math.sin(on * Math.PI * 2 * 0.5) * m * 0.012; break;
      case 'shine': { const k = on % 2.4; if (k < 0.9) shine = k / 0.9; break; }
      case 'glow': glow = 0.5 + 0.5 * Math.sin(on * Math.PI * 2 * 0.8); break;
      case 'wave': rot += Math.sin(on * Math.PI * 2 * 0.7) * 0.035; dy += Math.sin(on * Math.PI * 2 * 0.7 + 1) * m * 0.008; break;
      case 'heartbeat': { const k = on % 1.4; scale *= 1 + (k < 0.12 ? Math.sin((k / 0.12) * Math.PI) * 0.07 : k > 0.24 && k < 0.36 ? Math.sin(((k - 0.24) / 0.12) * Math.PI) * 0.05 : 0); break; }
      case 'swing': rot += Math.sin(on * Math.PI * 2 * 0.55) * 0.06; break;
      default: break;
    }
  }
  // going out
  if (q > 0) {
    switch (o.offerOut) {
      case 'fade': alpha *= 1 - q; break;
      case 'flash': flash = Math.max(flash, Math.min(1, q * 2)); alpha *= q < 0.5 ? 1 : (1 - q) * 2; screenFlash = Math.max(screenFlash, 0.6 * Math.sin(q * Math.PI)); break;
      case 'zoom': scale *= 1 + q * 0.8; alpha *= 1 - q; break;
      case 'shrink': scale *= Math.max(0, 1 - easeOut(q)); break;
      case 'slide': dy += q * q * (fromTop ? -(y + L.h + m * 0.05) : H - y); break;
      case 'blur': blur = Math.max(blur, q * m * 0.03); alpha *= 1 - q; break;
      case 'flip': sy *= Math.max(0.001, 1 - easeOut(q)); break;
      case 'drop': dy += q * q * (H - y + m * 0.1); rot += q * 0.25; break;
      default: break;
    }
  }
  if (alpha <= 0.001 || scale <= 0.001) return;

  // paint the banner on its own canvas (room for shadows, tails and the tilt)
  const marg = Math.round(m * 0.1);
  const ow = Math.ceil(L.w + marg * 2), oh = Math.ceil(L.h + marg * 2);
  if (!fxCanvas) fxCanvas = document.createElement('canvas');
  if (fxCanvas.width !== ow || fxCanvas.height !== oh) { fxCanvas.width = ow; fxCanvas.height = oh; } else fxCanvas.getContext('2d')!.clearRect(0, 0, ow, oh);
  const fc = fxCanvas.getContext('2d')!;
  fc.save();
  drawOffer(fc, W, H, o, L, marg, marg, chars);
  fc.restore();
  fc.save();
  fc.globalCompositeOperation = 'source-atop';
  if (shine >= 0) {
    const sx = -ow * 0.3 + shine * ow * 1.6;
    const g = fc.createLinearGradient(sx - m * 0.12, 0, sx + m * 0.12, oh);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,.65)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    fc.fillStyle = g; fc.fillRect(0, 0, ow, oh);
  }
  if (flash > 0) { fc.fillStyle = `rgba(255,255,255,${flash})`; fc.fillRect(0, 0, ow, oh); }
  fc.restore();

  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.translate(cx + dx, cy + dy); ctx.rotate(rot); if (skew) ctx.transform(1, 0, skew, 1, 0, 0); ctx.scale(scale, scale * Math.max(0.001, sy));
  if (wipe < 1) { ctx.beginPath(); ctx.rect(-ow / 2, -oh / 2, ow * wipe, oh); ctx.clip(); }
  if (rise > 0) { ctx.beginPath(); ctx.rect(-L.w / 2 - m * 0.02, -L.h / 2 - m * 0.02, L.w + m * 0.04, L.h + m * 0.04); ctx.clip(); ctx.translate(0, rise * (L.h + m * 0.04)); }
  if (blur > 0.3) ctx.filter = `blur(${blur.toFixed(1)}px)`;
  if (glow > 0) { ctx.shadowColor = 'rgba(255,225,140,.95)'; ctx.shadowBlur = m * 0.05 * glow; }
  ctx.drawImage(fxCanvas, -ow / 2, -oh / 2);
  ctx.restore();
  if (screenFlash > 0) { ctx.save(); ctx.fillStyle = `rgba(255,255,255,${screenFlash})`; ctx.fillRect(0, 0, W, H); ctx.restore(); }
};

const drawOverlays = (ctx: CanvasRenderingContext2D, W: number, H: number, o: Overlay, t: number, tEnd = Infinity, still = false) => {
  const { c1, c2 } = o.pal;
  const m = Math.min(W, H);
  const pad = m * 0.035;
  const font = adFont;
  const grad = (y0: number, y1: number) => { const g = ctx.createLinearGradient(0, y0, W, y1); g.addColorStop(0, c1); g.addColorStop(1, c2); return g; };

  // phone bar at the bottom
  let bottom = H;
  if (o.phone.trim() && o.phoneOnPhotos !== false) {
    const bh = m * 0.11;
    ctx.fillStyle = grad(H - bh, H);
    ctx.fillRect(0, H - bh, W, bh);
    ctx.fillStyle = inkOn(c1, c2); ctx.font = font(m * 0.055); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`📞 Call ${o.phone.trim()}`, W / 2, H - bh / 2);
    bottom = H - bh;
  }
  const L = layoutOffer(ctx, W, H, o);
  const burst = L && o.offerStyle === 'burst';
  // project name (large) and "by company" (small) above the phone bar - each only
  // when there is no logo for it (the logo shows the name instead)
  const nameT = o.logos.some((l) => l.kind === 'project') ? '' : o.title.trim();
  const nameC = o.logos.some((l) => l.kind === 'company') ? '' : o.company.trim();
  if (nameT || nameC) {
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = font(m * 0.06);
    // a star burst at the bottom sits to the right of the name
    const maxW = W - pad * 2 - (burst && o.offerPos === 'bottom' ? L.w + pad : 0);
    const lines = nameT ? wrap(ctx, nameT, maxW, 2) : [];
    const lh = m * 0.07;
    const companyH = nameC ? m * 0.05 : 0;
    let y = bottom - pad - companyH - Math.max(0, lines.length - 1) * lh;
    if (o.offerPos === 'bottom' && L && !burst) y -= L.h + pad * 0.9;
    // the name's animation plays at the start of the video (not in the still preview)
    const ta = still ? 'none' : o.titleAnim || 'none';
    const nChars = lines.join('').length;
    const tp = Math.min(1, Math.max(0, t / (ta === 'type' || ta === 'letters' ? Math.max(1, nChars * 0.07) : 1.1))), te = easeOut(tp);
    const blockH = lines.length * lh + companyH;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.75)'; ctx.shadowBlur = m * 0.02;
    ctx.fillStyle = '#fff';
    if (ta === 'fade') { ctx.globalAlpha = te; ctx.translate(0, (1 - te) * m * 0.05); }
    else if (ta === 'zoom') { ctx.globalAlpha = te; ctx.translate(pad, y); ctx.scale(0.55 + 0.45 * te, 0.55 + 0.45 * te); ctx.translate(-pad, -y); }
    else if (ta === 'left') ctx.translate(-(1 - te) * (maxW + pad * 2), 0);
    else if (ta === 'split') { ctx.beginPath(); ctx.rect(0, y - lh, W, blockH + m * 0.03); ctx.clip(); ctx.translate(0, (1 - te) * (blockH + lh)); }
    else if (ta === 'glow') { ctx.shadowColor = 'rgba(255,200,80,.95)'; ctx.shadowBlur = m * (0.025 + 0.035 * (0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 0.6))); }
    const typing = (ta === 'type' || ta === 'letters') && tp < 1;
    if (typing) {
      let rem = tp * nChars;
      lines.forEach((l, k) => {
        if (rem >= l.length) { ctx.fillText(l, pad, y + k * lh); rem -= l.length; return; }
        if (rem < 0) return;
        const n = Math.floor(rem), frac = rem - n, shown = l.slice(0, n);
        ctx.fillText(shown, pad, y + k * lh);
        const fx = pad + ctx.measureText(shown).width;
        if (ta === 'letters') { ctx.save(); ctx.globalAlpha *= frac; ctx.fillText(l[n], fx, y + k * lh + (1 - frac) * m * 0.025); ctx.restore(); }
        else if (Math.floor(t * 3) % 2 === 0) ctx.fillText('|', fx, y + k * lh);
        rem = -1;
      });
    } else lines.forEach((l, k) => ctx.fillText(l, pad, y + k * lh));
    if (ta === 'underline' && lines.length) {
      const wide = Math.max(...lines.map((l) => ctx.measureText(l).width));
      ctx.shadowBlur = m * 0.01; ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = m * 0.008; ctx.lineCap = 'round';
      const uy = y + (lines.length - 1) * lh + m * 0.014;
      ctx.beginPath(); ctx.moveTo(pad, uy); ctx.lineTo(pad + wide * te, uy); ctx.stroke();
    }
    if (nameC && !typing) {
      ctx.font = font(m * 0.036, 700);
      const cy = lines.length ? y + (lines.length - 1) * lh + companyH : y;
      ctx.fillText(`by ${nameC}`.slice(0, 70), pad, cy);
    }
    ctx.restore();
  }
  // offer banner(s), with their effects
  drawOffers(ctx, W, H, o, t, tEnd, still);
  // extra text items (text tracks); the still preview shows the ones on screen at the playhead
  (o.texts || []).forEach((it) => { if (it.text.trim() && !it.offVideo && (!still || textShownAt(it, t, tEnd))) drawOfferFx(ctx, W, H, textOverlay(o, it), t, tEnd, still); });
  // logos, wherever they were placed
  o.logos.filter((l) => still || logoShownAt(l, t)).forEach((l) => drawLogo(ctx, l, W, H));
};

// Where the logos sit on the contact card (centre, in pixels): stacked at the
// top unless the builder dragged them somewhere else. y = where the text starts.
// where the phone button was last drawn on the contact card (for dragging it)
type CardBox = { x: number; y: number; w: number; h: number; cx: number; cy: number; W: number; H: number };
let cardPillBox: CardBox | null = null;
let cardTextBox: CardBox | null = null; // the extra text on the contact card (for dragging it)
const endCardPlan = (W: number, H: number, o: Overlay) => {
  const m = Math.min(W, H);
  const company = o.logos.find((l) => l.kind === 'company' && l.onCard !== false);
  const project = o.logos.find((l) => l.kind === 'project' && l.onCard !== false);
  const sC = project ? 0.16 : 0.24, sP = 0.22;
  const hOf = (img: HTMLImageElement, size: number) => logoBox({ img, size, x: 0, y: 0 }, W, H).h;
  const freeC = !!company && company.cardX !== undefined, freeP = !!project && project.cardX !== undefined;
  const spots: Array<{ kind: LogoKind; img: HTMLImageElement; size: number; x: number; y: number }> = [];
  let y = H * (project && company && !freeC && !freeP ? 0.2 : 0.28);
  if (company && !freeC) { spots.push({ kind: 'company', img: company.img, size: sC, x: W / 2, y }); y += hOf(company.img, sC) / 2 + m * 0.08; }
  if (project && !freeP) { y += hOf(project.img, sP) / 2; spots.push({ kind: 'project', img: project.img, size: sP, x: W / 2, y }); y += hOf(project.img, sP) / 2 + m * 0.08; }
  if (company && freeC) spots.push({ kind: 'company', img: company.img, size: sC, x: (company.cardX ?? 0.5) * W, y: (company.cardY ?? 0.2) * H });
  if (project && freeP) spots.push({ kind: 'project', img: project.img, size: sP, x: (project.cardX ?? 0.5) * W, y: (project.cardY ?? 0.3) * H });
  return { spots, y, hasCompany: !!company, hasProject: !!project };
};
const drawEndCard = (ctx: CanvasRenderingContext2D, W: number, H: number, o: Overlay) => {
  const { c1, c2, accent } = o.pal;
  const m = Math.min(W, H);
  const ink = inkOn(c1, c2);
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, c1); g.addColorStop(1, c2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const font = (px: number, weight = 800) => `${weight} ${Math.round(px)}px "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = ink;
  const plan = endCardPlan(W, H, o);
  const company = plan.hasCompany, project = plan.hasProject;
  const boxed = (img: HTMLImageElement, size: number, cy: number, cx = W / 2) => {
    const b = logoBox({ img, size, x: cx / W, y: cy / H }, W, H);
    roundRect(ctx, b.x - m * 0.02, b.y - m * 0.02, b.w + m * 0.04, b.h + m * 0.04, m * 0.03);
    ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.fill();
    ctx.drawImage(img, b.x, b.y, b.w, b.h);
    ctx.fillStyle = ink;
    return b.h;
  };
  plan.spots.forEach((sp) => boxed(sp.img, sp.size, sp.y, sp.x));
  let y = plan.y;
  if (!project && o.title.trim()) { ctx.font = font(m * 0.075); wrap(ctx, o.title.trim(), W * 0.86, 2).forEach((l) => { ctx.fillText(l, W / 2, y); y += m * 0.09; }); }
  if (!company && o.company.trim()) { ctx.font = font(m * 0.042, 600); ctx.fillText(`by ${o.company.trim()}`.slice(0, 60), W / 2, y); y += m * 0.08; }
  if (o.offerOnCard !== false && o.offer.trim()) { ctx.font = font(m * 0.05, 700); wrap(ctx, o.offer.trim(), W * 0.86, 3).forEach((l) => { ctx.fillText(l, W / 2, y); y += m * 0.065; }); }
  // the phone (and the builder's own words under it, e.g. site visit timings): where it was dragged, or next in line
  let cx = W / 2;
  const cardPhone = o.phoneOnCard !== false ? o.phone.trim() : '';
  if (o.phoneXY && cardPhone) { cx = o.phoneXY.x * W; y = o.phoneXY.y * H; } else if (cardPhone) y += m * 0.04;
  cardPillBox = null;
  if (cardPhone) {
    ctx.font = font(m * 0.065);
    const text = `📞 ${cardPhone}`;
    const bw = ctx.measureText(text).width + m * 0.1, bh = m * 0.12;
    roundRect(ctx, cx - bw / 2, y - bh / 2, bw, bh, bh / 2); ctx.fillStyle = accent; ctx.fill();
    ctx.fillStyle = inkOn(accent); ctx.fillText(text, cx, y);
    cardPillBox = { x: cx - bw / 2, y: y - bh / 2, w: bw, h: bh, cx, cy: y, W, H };
    y += bh / 2 + m * 0.07;
  }
  const extra = (o.cardText || '').trim();
  cardTextBox = null;
  if (extra) {
    ctx.fillStyle = ink; ctx.font = font(m * 0.044, 700);
    const lines = wrap(ctx, extra, W * 0.86, 3), lh = m * 0.058;
    const tw = Math.max(...lines.map((l) => ctx.measureText(l).width));
    // dragged on its own: centred on its place; else under the phone number
    let tx = Math.min(W - tw / 2 - m * 0.02, Math.max(tw / 2 + m * 0.02, cx)), ty = y;
    if (o.cardTextXY) { tx = Math.min(W - tw / 2 - m * 0.02, Math.max(tw / 2 + m * 0.02, o.cardTextXY.x * W)); ty = o.cardTextXY.y * H - (lines.length - 1) * lh / 2; }
    const top = ty - lh / 2, h = lines.length * lh;
    if (o.cardTextBg === 'box' || o.cardTextBg === 'theme') {
      const px = m * 0.035, py = m * 0.018;
      roundRect(ctx, tx - tw / 2 - px, top - py, tw + px * 2, h + py * 2, m * 0.03);
      ctx.fillStyle = o.cardTextBg === 'box' ? 'rgba(255,255,255,.95)' : accent; ctx.fill();
      ctx.fillStyle = o.cardTextBg === 'box' ? '#0f172a' : inkOn(accent);
    }
    lines.forEach((l, k) => ctx.fillText(l, tx, ty + k * lh));
    cardTextBox = { x: tx - tw / 2, y: top, w: tw, h, cx: tx, cy: top + h / 2, W, H };
  }
};

// Small picture of one offer-banner design, drawn with the real drawing code
// in the chosen colours, so the picker shows exactly what the video will get.
const OfferPreview: React.FC<{ style: string; pal: Pal; text: string }> = ({ style, pal, text }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    // drawn as on a 320x180 frame, cropped to the middle 240x96 so the banner fills the tile
    const W = 320, H = 180, CW = 240, CH = 96;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const g = ctx.createLinearGradient(0, 0, CW, CH); g.addColorStop(0, '#94a3b8'); g.addColorStop(1, '#334155');
    ctx.fillStyle = g; ctx.fillRect(0, 0, CW, CH);
    ctx.translate(-(W - CW) / 2, -(H - CH) / 2);
    const o: Overlay = { title: '', company: '', offer: text, phone: '', pal, logos: [], offerPos: 'free', offerStyle: style, offerX: 0.5, offerY: 0.5, offerIn: 'none', offerLoop: 'none', offerOut: 'none', offerFrom: 0, offerTill: 0 };
    drawOfferFx(ctx, W, H, o, 0, Infinity, true);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }, [style, pal, text]);
  return <canvas ref={ref} width={240} height={96} className="block w-full rounded" />;
};

// A settings box that opens and closes; when closed it shows a one-line summary.
// Opening it scrolls it to the top of the settings panel (the page on phones) and
// lights it up for a moment.
const Section: React.FC<{ id?: string; title: React.ReactNode; summary?: string; open: boolean; onToggle: () => void; children: React.ReactNode }> = ({ id, title, summary, open, onToggle, children }) => {
  const sheet = React.useContext(SheetCtx);
  const boxRef = useRef<HTMLDivElement>(null);
  const clicked = useRef(false);
  const focus = React.useContext(FocusCtx);
  const seenFocus = useRef(focus.n);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    const asked = focus.id === id && focus.n !== seenFocus.current;
    seenFocus.current = focus.n;
    if (!open || !(clicked.current || asked)) return;
    clicked.current = false;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 900);
    // wait a frame so the section that closed above has shrunk first
    const raf = requestAnimationFrame(() => {
      const el = boxRef.current;
      if (!el) return;
      const panel = el.closest('fieldset');
      const panelScrolls = panel && getComputedStyle(panel).overflowY !== 'visible' && panel.scrollHeight > panel.clientHeight + 1;
      if (panel && panelScrolls) {
        panel.scrollTo({ top: panel.scrollTop + el.getBoundingClientRect().top - panel.getBoundingClientRect().top, behavior: 'smooth' });
      } else {
        window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 72, behavior: 'smooth' });
      }
    });
    return () => { clearTimeout(t); cancelAnimationFrame(raf); };
  }, [open, focus.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // phone editor: only the section opened from the toolbar, without its header
  if (sheet !== undefined) return id === sheet ? <div className="space-y-3">{children}</div> : null;
  return (
    <div ref={boxRef} className={`rounded-lg border bg-white shadow-sm transition-shadow duration-700 ${open ? `border-teal-500 ${flash ? 'ring-4 ring-teal-400/50' : 'ring-2 ring-teal-500/15'}` : 'border-slate-200'}`}>
      <button type="button" onClick={() => { clicked.current = !open; onToggle(); }} aria-expanded={open} className={`flex w-full items-center gap-3 px-4 py-3 text-left ${open ? 'rounded-t-lg bg-teal-50' : 'rounded-lg hover:bg-slate-50'}`}>
        <span className="min-w-0 flex-1">
          <span className={`flex items-center gap-1.5 font-bold ${open ? 'text-teal-800' : 'text-slate-900'}`}>{title}</span>
          {!open && summary && <span className="mt-0.5 block truncate text-xs text-slate-500">{summary}</span>}
        </span>
        <ChevronDown className={`h-5 w-5 shrink-0 transition-transform ${open ? 'rotate-180 text-teal-600' : 'text-slate-400'}`} />
      </button>
      {open && <div className="space-y-3 border-t border-teal-100 px-4 pb-4 pt-3">{children}</div>}
    </div>
  );
};

const AdVideoMaker: React.FC<{ isAdmin?: boolean; onNew?: () => void }> = ({ isAdmin = false, onNew }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // opening the tab scrolls the tool up to just under the site header
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => { rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, []);
  const [clips, setClips] = useState<Clip[]>([]);
  const [format, setFormat] = useState<Format>('portrait');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState(() => localStorage.getItem('builderCompanyName') || '');
  const [offer, setOffer] = useState('');
  const [moreOffers, setMoreOffers] = useState<string[]>([]);
  const [offerShow, setOfferShow] = useState<'turns' | 'together'>('turns');
  const [phone, setPhone] = useState(() => localStorage.getItem('phone') || '');
  const [theme, setTheme] = useState('teal');
  const [custom, setCustom] = useState<Pal>({ name: 'Your colours', c1: '#0d9488', c2: '#0e7490', accent: '#facc15' });
  const [offerStyle, setOfferStyle] = useState('classic');
  // which settings box is open (one at a time, so the panel stays short)
  const [openSec, setOpenSec] = useState('text');
  const [allTrans, setAllTrans] = useState('fade'); // change between clips (a clip's own trans wins)
  const [allMove, setAllMove] = useState('auto'); // camera move for all photos ('mixed' = set per photo)
  const [camSpeed, setCamSpeed] = useState(1);
  const [palOpen, setPalOpen] = useState(false);
  const sec = (id: string) => ({ id, open: openSec === id, onToggle: () => setOpenSec((cur) => (cur === id ? '' : id)) });
  const [focusReq, setFocusReq] = useState({ id: '', n: 0 });
  const deskPanelRef = useRef<HTMLDivElement>(null);
  const pal = useMemo(() => palOf(theme, custom), [theme, custom]);
  const [logos, setLogos] = useState<LogoItem[]>([]);
  const dragRef = useRef<{ kind: LogoKind | 'offer' | 'phone' | 'cardText' | 'text' | 'cardItem'; dx: number; dy: number; card?: boolean; id?: string } | null>(null);
  const tapRef = useRef<{ x: number; y: number } | null>(null); // pointer-down point, to tell a tap (play/pause) from a drag
  const [hoverLogo, setHoverLogo] = useState(false);
  const [offerPos, setOfferPos] = useState<OfferPos>('top');
  const [offerXY, setOfferXY] = useState({ x: 0.5, y: 0.5 });
  const [offerIn, setOfferIn] = useState('slide');
  const [offerLoop, setOfferLoop] = useState('none');
  const [offerOut, setOfferOut] = useState('none');
  const [titleAnim, setTitleAnim] = useState('none'); // project name animation
  const [look, setLook] = useState('none'); // colour look of the photos and videos
  const [fxExtras, setFxExtras] = useState<string[]>([]); // effects on top: swirl, sparkle, snow, leak, flare, grain
  const [fxTimes, setFxTimes] = useState<Record<string, { from: number; till: number }>>({}); // when each extra effect shows (from = start s, till = how long, 0 = to the end)
  const [fxTarget, setFxTarget] = useState<Record<string, string>>({}); // tie an effect to a track: '' = whole video (use fxTimes), 'offer', or 'text:<id>' — it then shows only while that text is on screen
  const [texts, setTexts] = useState<TextItem[]>([]); // extra text on the video (text tracks)
  const [selText, setSelText] = useState('');
  const patchText = (id: string, p: Partial<TextItem>) => setTexts((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x)));
  // where text on the photos ends: the start of the contact card (or the end of the video)
  const textEnd = () => segs.find((g) => g.kind === 'end')?.start ?? total;
  const addText = () => {
    const id = uid(), from = Math.max(0, Math.min(Math.round(headRef.current * 2) / 2, textEnd() - 1));
    const card = headRef.current >= textEnd() && segs.some((g) => g.kind === 'end'); // the playhead is on the contact card: a text for the card only
    setTexts((l) => [...l, { id, text: 'Your text here', x: 0.5, y: 0.3 + 0.12 * (l.length % 4), style: 'darkbox', fxIn: 'pop', fxLoop: 'none', fxOut: 'fade', from, till: 4, ...(card ? { onCard: true, offVideo: true, cardX: 0.5, cardY: 0.72 + 0.08 * (l.filter((x) => x.onCard).length % 3) } : {}) }]);
    setSelText(id);
  };
  const [offerFrom, setOfferFrom] = useState(0);
  const [offerTill, setOfferTill] = useState(0);
  const [offerOnCard, setOfferOnCard] = useState(true);
  const [phoneOnPhotos, setPhoneOnPhotos] = useState(true); // phone strip at the bottom of the photos
  const [phoneOnCard, setPhoneOnCard] = useState(true);
  const [phoneXY, setPhoneXY] = useState<{ x: number; y: number } | null>(null);
  const [cardTextXY, setCardTextXY] = useState<{ x: number; y: number } | null>(null);
  const [cardTextBg, setCardTextBg] = useState<'none' | 'box' | 'theme'>('none'); // background behind the extra text // extra text moved on the contact card // phone moved on the contact card
  const [cardText, setCardText] = useState(''); // builder's own words on the contact card // the offer is also on the contact card at the end
  const [endCard, setEndCard] = useState(true);
  const [endDur, setEndDur] = useState(3);

  const [voices, setVoices] = useState<VoiceClip[]>([]);
  const [selVoice, setSelVoice] = useState('new'); // the voice piece being edited; 'new' = the next one is added
  const [duck, setDuck] = useState(0.3); // music level while a voice plays
  const [steadyMusic, setSteadyMusic] = useState(true); // with a voice-over: keep the music at that level for the whole video (no rise in the gaps)
  const [voiceClean, setVoiceClean] = useState(true); // cut rumble / hum and even out the voice
  const [head, setHead] = useState(0); // playhead (seconds)
  const headRef = useRef(0); headRef.current = head;
  const curVoice = voices.find((v) => v.id === selVoice) || null;
  const voiceBuf = curVoice?.buf || null;
  const voiceUrl = curVoice?.url || '';
  const voiceStart = curVoice?.start ?? 0.5;
  const voiceVol = curVoice?.vol ?? 1;
  const patchVoice = (id: string, p: Partial<VoiceClip>) => setVoices((l) => l.map((v) => (v.id === id ? { ...v, ...p } : v)));
  const setVoiceStart = (n: number) => { if (curVoice) patchVoice(curVoice.id, { start: n }); };
  const setVoiceVol = (n: number) => { if (curVoice) patchVoice(curVoice.id, { vol: n }); };
  const removeVoice = (id: string) => setVoices((l) => { const v = l.find((x) => x.id === id); if (v) URL.revokeObjectURL(v.url); return l.filter((x) => x.id !== id); });
  const setVoiceBuf = (_: null) => { if (curVoice) { removeVoice(curVoice.id); setSelVoice('new'); } };
  const setVoiceUrl = (_: string) => {};
  const [recording, setRecording] = useState(false);
  const [recSecs, setRecSecs] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  // AI voice-over from a typed script
  const [script, setScript] = useState('');
  const [aiLang, setAiLang] = useState('en-IN');
  const [scriptBefore, setScriptBefore] = useState('');
  const [aiGender, setAiGender] = useState<'ads' | 'female' | 'male' | 'mine'>('female');
  const [aiPitch, setAiPitch] = useState(0);
  // your own voice for the AI: null = not made yet, undefined = still checking
  const [myVoice, setMyVoice] = useState<{ language: string; createdAt: string } | null | undefined>(undefined);
  const [mvSample, setMvSample] = useState<{ blob: Blob; url: string; secs: number } | null>(null);
  const [mvRecording, setMvRecording] = useState(false);
  const [mvSecs, setMvSecs] = useState(0);
  const [mvConsent, setMvConsent] = useState(false);
  const [mvRedo, setMvRedo] = useState(false);
  const [mvFrom, setMvFrom] = useState(''); // title of the My voice library piece the sample came from
  const mvRecRef = useRef<MediaRecorder | null>(null);
  const [aiVoice, setAiVoice] = useState('priya');
  const [aiPace, setAiPace] = useState(1);
  const [aiBusy, setAiBusy] = useState('');
  // AI Director: Claude plans the whole ad from the photos and details
  const [dirOpen, setDirOpen] = useState(false);
  const [dirNotes, setDirNotes] = useState('');
  const [dirLen, setDirLen] = useState(30);
  // photos, plans, video and brochure already uploaded with the user's projects
  const [projects, setProjects] = useState<ProjectMedia[] | null>(null);
  const [projId, setProjId] = useState('');
  const [projPick, setProjPick] = useState<string[]>([]);
  const [broFinds, setBroFinds] = useState<BroFind[] | null>(null); // floor plans / amenity pictures cut out of the brochure
  const [broPick, setBroPick] = useState<string[]>([]);
  const [broStep, setBroStep] = useState('');
  const [useBrochure, setUseBrochure] = useState(true);
  const [refs, setRefs] = useState<RefVideo[] | null>(null); // reference library (null = loading)
  const [refId, setRefId] = useState(''); // the reference the AI Director copies ('' = none)
  const [refWatch, setRefWatch] = useState(''); // the reference playing in its card
  const [refForm, setRefForm] = useState<{ title: string; notes: string; file: File | null; music: boolean }>({ title: '', notes: '', file: null, music: false });
  const [refBusy, setRefBusy] = useState('');
  const [refPct, setRefPct] = useState(0); // making a big reference video smaller (%)
  const [logoFinds, setLogoFinds] = useState<LogoFind[] | null>(null); // null = not searched yet
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [dirStep, setDirStep] = useState(0);
  const [dirReview, setDirReview] = useState(true); // true: stop before the voice-over so the builder can check the script
  const [restored, setRestored] = useState(false); // the saved video (if any) has been put back
  const [dirMade, setDirMade] = useState(false); // the AI Director already made this video and script (kept until New video / a new plan)
  const [dirMin, setDirMin] = useState(false); // "Check the script" box minimized
  const [aiScriptMin, setAiScriptMin] = useState(false); // "AI voice from your script" box minimized
  const [dirPending, setDirPending] = useState<{ sceneMode: boolean; done: string } | null>(null); // AI Director progress: 1 video, 2 script, 3 music, 4 voice-over, 5 done
  const sampleRef = useRef<HTMLAudioElement | null>(null);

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
  const [resultSaved, setResultSaved] = useState(false); // the finished video is in Ad Campaigns (My AD videos)
  const [adSave, setAdSave] = useState<{ pct: number; stage: string } | null>(null);
  const [msg, setMsg] = useState('');
  const acRef = useRef<AudioContext | null>(null);
  const onPlayTick = useRef<((t: number, playing: boolean) => void) | null>(null); // phone editor: move the timeline while playing
  const [sheet, setSheet] = useState<string | null>(null);
  const [sel, setSel] = useState<{ kind: 'clip' | 'voice'; id: string } | null>(null);
  const [pps, setPps] = useState(40); // timeline pixels per second
  const [tlW, setTlW] = useState(300);
  const tlRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const voiceDrag = useRef<{ id: string; x: number; start: number; moved: boolean } | null>(null);
  const scrollRaf = useRef(0);
  const userZoom = useRef(false); // desktop fits the whole video in the timeline until the user zooms
  const headLineRef = useRef<HTMLDivElement>(null); // desktop: the playhead line moves along the timeline
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const on = () => setIsMobile(mq.matches);
    mq.addEventListener ? mq.addEventListener('change', on) : mq.addListener(on);
    return () => { mq.removeEventListener ? mq.removeEventListener('change', on) : mq.removeListener(on); };
  }, []);
  const stopRef = useRef<(() => void) | null>(null);

  const [newTrack, setNewTrack] = useState<{ title: string; mood: string; file: File | null }>({ title: '', mood: '', file: null });

  const [W, H] = SIZES[format];
  const { segs, total } = useMemo(() => buildTimeline(clips, endCard, endDur), [clips, endCard, endDur]);
  const overlay: Overlay = { texts, titleAnim, phoneXY, cardTextXY, cardTextBg, phoneOnPhotos, phoneOnCard, cardText, title, company, offer, phone, pal, logos, offerPos, offerStyle, offerX: offerXY.x, offerY: offerXY.y, offerIn, offerLoop, offerOut, offerFrom, offerTill, offerOnCard, moreOffers, offerShow };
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
  // the sound of an uploaded video, if it has real sound (voice, talk); null for silent clips
  const videoSound = async (f: File, maxSec: number): Promise<AudioBuffer | null> => {
    if (f.size > 300 * 1024 * 1024) return null;
    try {
      const full = await ac().decodeAudioData(await f.arrayBuffer());
      const n = Math.min(full.length, Math.floor(full.sampleRate * maxSec));
      let sum = 0, cnt = 0;
      for (let c = 0; c < full.numberOfChannels; c++) { const d = full.getChannelData(c); for (let i = 0; i < n; i += 16) { sum += d[i] * d[i]; cnt++; } }
      if (!cnt || Math.sqrt(sum / cnt) < 0.02) return null; // silent or almost silent
      const out = ac().createBuffer(full.numberOfChannels, n, full.sampleRate);
      for (let c = 0; c < full.numberOfChannels; c++) out.copyToChannel(full.getChannelData(c).subarray(0, n), c);
      return out;
    } catch { return null; } // no sound track, or the browser cannot read it
  };
  const addFiles = async (files: FileList | File[] | null, after = -1): Promise<Clip[]> => {
    if (!files) return clips;
    setMsg('');
    const added: Clip[] = [];
    const sounds: Array<{ clipId: string; buf: AudioBuffer; name: string }> = [];
    for (const f of Array.from(files)) {
      if (clips.length + added.length >= MAX_CLIPS) { setMsg(`Up to ${MAX_CLIPS} photos / clips per video.`); break; }
      const url = URL.createObjectURL(f);
      try {
        if (f.type.startsWith('image/')) {
          const img = new Image(); img.src = url; await img.decode();
          // floor / site / unit plans (uploaded or picked from the project library) show the whole picture, never cropped
          const mediaLabel = f.name.replace(/\.[^.]+$/, '').split(' - ').slice(1).join(' - ');
          const isPlan = /\bplan\b/i.test(mediaLabel);
          added.push({ id: uid(), kind: 'image', name: f.name, url, el: img, duration: 3, maxDuration: 10, move: allMove === 'mixed' ? 'auto' : allMove, ...(isPlan ? { fit: 'whole' as const } : {}) });
        } else if (f.type.startsWith('video/')) {
          const v = document.createElement('video');
          v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
          await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error('bad video')); });
          const d = Number.isFinite(v.duration) ? v.duration : 5;
          const id = uid(), maxDuration = Math.min(VIDEO_MAX, Math.max(1, d));
          // a talking video keeps its full length; a silent one starts at a sensible default and can be dragged out to its original length
          const sound = await videoSound(f, maxDuration);
          const duration = sound ? Math.max(1, Math.floor(sound.duration * 10) / 10) : Math.min(VIDEO_ADD_DEFAULT, Math.max(1, Math.floor(maxDuration * 10) / 10));
          added.push({ id, kind: 'video', name: f.name, url, el: v, duration, maxDuration, trimStart: 0, srcDur: d, thumb: thumbOf(v) });
          if (sound) sounds.push({ clipId: id, buf: sound, name: f.name });
        }
      } catch {
        URL.revokeObjectURL(url);
        setMsg(`Could not open ${f.name}. Use JPG / PNG photos and MP4 videos.`);
      }
    }
    const next = after >= 0 && after < clips.length ? [...clips.slice(0, after + 1), ...added, ...clips.slice(after + 1)] : [...clips, ...added];
    setClips(next);
    if (sounds.length) {
      // keep each video's own voice as a voice-over piece at the clip's place (user can delete and add a new one)
      const at = buildTimeline(next, false, endDur).segs;
      setVoices((l) => [...l, ...sounds.map((x) => ({ id: uid(), buf: x.buf, url: URL.createObjectURL(toWav(x.buf, Math.ceil(x.buf.duration) + 1)), start: Math.round((at.find((sg) => sg.clip?.id === x.clipId)?.start || 0) * 10) / 10, vol: 1, label: `Video sound · ${x.name.replace(/\.[^.]+$/, '').slice(0, 24)}`, wave: waveOf(x.buf) }))]);
      setSelVoice('new');
      // the video talks for itself: drop the default music and the default contact card
      const dropMusic = musicId === 'corporate-uplift';
      if (dropMusic) setMusicId('none');
      setEndCard(false);
      setMsg(`Kept the video's own voice as a voice-over${dropMusic ? ', and removed the default music' : ''} and the contact card. To use a different voice, delete it in Voice-over and add a new one. You can turn music and the contact card on again any time.`);
    }
    return next;
  };
  // Put clip i at place `to` (0 = first). Voice pieces said over a clip (its own video sound, scene lines) move with it; music stays.
  const reorder = (i: number, to: number) => {
    if (i < 0 || i >= clips.length || to < 0 || to >= clips.length || to === i) return;
    snap();
    const next = [...clips]; const [c] = next.splice(i, 1); next.splice(to, 0, c);
    const was = buildTimeline(clips, endCard, endDur).segs, now = buildTimeline(next, endCard, endDur).segs;
    const key = (sg: Seg) => sg.clip?.id || 'end';
    const shift = new Map(was.map((sg) => [key(sg), (now.find((x) => key(x) === key(sg))?.start ?? sg.start) - sg.start]));
    setClips(next);
    setVoices((l) => l.map((v) => {
      if (v.bg) return v;
      const sg = [...was].reverse().find((x) => x.start <= v.start + 0.05);
      const d = sg ? shift.get(key(sg)) || 0 : 0;
      return d ? { ...v, start: Math.max(0, Math.round((v.start + d) * 10) / 10) } : v;
    }));
  };
  const move = (i: number, d: number) => reorder(i, i + d);
  // drag a clip along the timeline to put it somewhere else (mouse: any clip; touch: the selected clip)
  const [clipDrag, setClipDrag] = useState<{ id: string; dx: number } | null>(null);
  const clipDragRef = useRef<{ id: string; x: number; moved: boolean } | null>(null);
  const clipDragged = useRef(false);
  const [moveTo, setMoveTo] = useState(false);
  const selId = sel?.kind === 'clip' ? sel.id : '';
  useEffect(() => { setMoveTo(false); }, [selId]);
  const remove = (i: number) => setClips((c) => { if (!c.some((x, k) => k !== i && x.url === c[i].url)) URL.revokeObjectURL(c[i].url); return c.filter((_, k) => k !== i); });
  // video: skip the first ts seconds (the length is kept within what is left)
  const setTrim = (i: number, ts: number) => setClips((c) => c.map((x, k) => {
    if (k !== i || x.kind !== 'video') return x;
    const src = x.srcDur || x.maxDuration, t = Math.max(0, Math.min(src - 1, ts));
    const maxDuration = Math.min(VIDEO_MAX, Math.max(1, src - t));
    return { ...x, trimStart: t, maxDuration, duration: Math.min(x.duration, Math.floor(maxDuration * 10) / 10) };
  }));
  // Cut the clip under the playhead in two (to remove a part, split twice and delete the middle).
  const splitAt = async (t: number) => {
    const seg = segs.filter((sg) => sg.clip && t > sg.start + 0.3 && t < sg.start + sg.duration - 0.3).pop();
    if (!seg || !seg.clip) { setMsg('Move the playhead onto a clip (not too close to its start or end) to split it.'); return null; }
    if (clips.length >= MAX_CLIPS) { setMsg(`Up to ${MAX_CLIPS} photos / clips per video.`); return null; }
    snap();
    const c = seg.clip, local = Math.round((t - seg.start) * 10) / 10;
    let el: HTMLImageElement | HTMLVideoElement = c.el;
    if (c.kind === 'video') {
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = c.url;
      await new Promise<void>((res) => { v.onloadeddata = () => res(); v.onerror = () => res(); });
      el = v;
    }
    const a: Clip = { ...c, duration: local };
    const b: Clip = { ...c, id: uid(), el, duration: Math.round((c.duration - local + XFADE) * 10) / 10, trimStart: c.kind === 'video' ? (c.trimStart || 0) + local - XFADE : undefined };
    if (b.kind === 'video') b.maxDuration = Math.min(VIDEO_MAX, Math.max(1, (b.srcDur || c.maxDuration) - (b.trimStart || 0)));
    setClips((list) => list.flatMap((x) => (x.id === c.id ? [a, b] : [x])));
    return b.id;
  };
  // Undo / redo for changes to the clips and voice pieces (the last 50 steps, kept until a new video)
  type Step = { clips: Clip[]; voices: VoiceClip[] };
  const UNDO_MAX = 50;
  const undoStack = useRef<Step[]>([]);
  const redoStack = useRef<Step[]>([]);
  const [undoN, setUndoN] = useState(0);
  const [redoN, setRedoN] = useState(0);
  const snap = () => { undoStack.current = [...undoStack.current.slice(-(UNDO_MAX - 1)), { clips, voices }]; redoStack.current = []; setUndoN(undoStack.current.length); setRedoN(0); };
  const undo = () => {
    const last = undoStack.current.pop(); setUndoN(undoStack.current.length);
    if (!last) return;
    redoStack.current = [...redoStack.current.slice(-(UNDO_MAX - 1)), { clips, voices }]; setRedoN(redoStack.current.length);
    setClips(last.clips); setVoices(last.voices); setSel(null);
  };
  const redo = () => {
    const next = redoStack.current.pop(); setRedoN(redoStack.current.length);
    if (!next) return;
    undoStack.current = [...undoStack.current.slice(-(UNDO_MAX - 1)), { clips, voices }]; setUndoN(undoStack.current.length);
    setClips(next.clips); setVoices(next.voices); setSel(null);
  };
  // Ctrl+Z = undo, Ctrl+Y / Ctrl+Shift+Z = redo (not while typing in a box)
  const undoKeys = useRef<(e: KeyboardEvent) => void>(() => {});
  undoKeys.current = (e) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { if (undoStack.current.length) { e.preventDefault(); undo(); } }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { if (redoStack.current.length) { e.preventDefault(); redo(); } }
      return;
    }
    // Delete / Backspace removes the selected clip or voice-over piece, like the Delete button.
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      if (sel.kind === 'clip' && selClip) { e.preventDefault(); delClip(selClipIdx); }
      else if (sel.kind === 'voice' && selVoiceClip) { e.preventDefault(); delVoice(selVoiceClip.id); }
    }
  };
  useEffect(() => { const h = (e: KeyboardEvent) => undoKeys.current(e); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);
  // the clip under the playhead, if it is the selected one
  const clipAtHead = (id: string) => {
    const sg = segs.find((x) => x.clip?.id === id);
    if (!sg) return null;
    const local = Math.round((headRef.current - sg.start) * 10) / 10;
    if (local < 0.3 || local > sg.duration - 0.3) { setMsg('Move the playhead inside this clip (not too close to its start or end), then cut.'); return null; }
    return { c: sg.clip as Clip, local };
  };
  // remove the part of the clip before / after the playhead
  const cutClip = (id: string, side: 'before' | 'after') => {
    const hit = clipAtHead(id); if (!hit) return;
    const { c, local } = hit;
    snap();
    setClips((list) => list.map((x) => {
      if (x.id !== c.id) return x;
      if (side === 'after') return { ...x, duration: Math.max(0.5, local) };
      const dur = Math.max(0.5, Math.round((x.duration - local) * 10) / 10);
      if (x.kind !== 'video') return { ...x, duration: dur };
      const trimStart = (x.trimStart || 0) + local;
      return { ...x, trimStart, duration: dur, maxDuration: Math.min(VIDEO_MAX, Math.max(1, (x.srcDur || x.maxDuration) - trimStart)) };
    }));
    if (side === 'before') setHead(segs.find((x) => x.clip?.id === id)?.start || 0);
  };
  const delClip = (i: number) => { snap(); setClips((c) => c.filter((_, k) => k !== i)); setSel(null); };
  // voice pieces: copy part of the sound into a new piece
  const sliceVoice = (v: VoiceClip, from: number, to: number) => {
    const sr = v.buf.sampleRate, a = Math.max(0, Math.floor(from * sr)), b = Math.min(v.buf.length, Math.floor(to * sr));
    const buf = ac().createBuffer(v.buf.numberOfChannels, Math.max(1, b - a), sr);
    for (let ch = 0; ch < v.buf.numberOfChannels; ch++) buf.copyToChannel(v.buf.getChannelData(ch).subarray(a, b), ch);
    return { buf, url: URL.createObjectURL(toWav(buf, 600)), wave: waveOf(buf) };
  };
  const voiceAtHead = (v: VoiceClip) => {
    const local = Math.round((headRef.current - v.start) * 100) / 100;
    if (local < 0.2 || local > v.buf.duration - 0.2) { setMsg('Move the playhead inside this voice-over (not too close to its start or end), then cut.'); return null; }
    return local;
  };
  const splitVoice = (v: VoiceClip) => {
    const local = voiceAtHead(v); if (local === null) return;
    snap();
    const a = sliceVoice(v, 0, local), b = sliceVoice(v, local, v.buf.duration), id = uid();
    const base = v.label.replace(/ · \d+$/, '');
    setVoices((l) => l.flatMap((x) => (x.id === v.id ? [{ ...x, ...a }, { ...x, ...b, id, start: Math.round((v.start + local) * 100) / 100, label: `${base} · ${l.length + 1}` }] : [x])));
    setSel({ kind: 'voice', id }); setSelVoice(id);
  };
  const cutVoice = (v: VoiceClip, side: 'before' | 'after') => {
    const local = voiceAtHead(v); if (local === null) return;
    snap();
    const part = side === 'after' ? sliceVoice(v, 0, local) : sliceVoice(v, local, v.buf.duration);
    patchVoice(v.id, side === 'after' ? part : { ...part, start: Math.round((v.start + local) * 100) / 100 });
  };
  const copyVoiceHere = (v: VoiceClip) => {
    snap();
    const id = uid(), at = Math.min(Math.round(headRef.current * 10) / 10, Math.max(0, total - 0.2));
    setVoices((l) => [...l, { ...v, ...sliceVoice(v, 0, v.buf.duration), id, start: at, label: `${v.label.replace(/ · \d+$/, '')} · ${l.length + 1}` }]);
    setSel({ kind: 'voice', id }); setSelVoice(id);
  };
  // drag the yellow handles on a selected clip / voice-over to make it shorter (or longer, up to what the file has)
  type TrimDrag = { kind: 'clip' | 'voice'; id: string; side: 'l' | 'r'; x0: number; d: number; lo: number; hi: number };
  const [trimDrag, setTrimDrag] = useState<TrimDrag | null>(null);
  const trimRef = useRef<TrimDrag | null>(null); trimRef.current = trimDrag;
  const applyTrim = () => {
    const t = trimRef.current; setTrimDrag(null);
    if (!t || Math.abs(t.d) < 0.05) return;
    snap();
    if (t.kind === 'clip') {
      setClips((list) => list.map((x) => {
        if (x.id !== t.id) return x;
        if (t.side === 'r') return { ...x, duration: Math.round((x.duration + t.d) * 10) / 10 };
        const duration = Math.round((x.duration - t.d) * 10) / 10;
        if (x.kind !== 'video') return { ...x, duration };
        const trimStart = Math.max(0, (x.trimStart || 0) + t.d);
        return { ...x, trimStart, duration, maxDuration: Math.min(VIDEO_MAX, Math.max(1, (x.srcDur || x.maxDuration) - trimStart)) };
      }));
    } else {
      const v = voices.find((x) => x.id === t.id); if (!v) return;
      if (t.side === 'r') patchVoice(v.id, sliceVoice(v, 0, v.buf.duration + t.d));
      else patchVoice(v.id, { ...sliceVoice(v, t.d, v.buf.duration), start: Math.round((v.start + t.d) * 100) / 100 });
    }
  };
  const trimHandle = (kind: 'clip' | 'voice', id: string, side: 'l' | 'r', lo: number, hi: number) => (
    <span aria-label={side === 'l' ? 'Drag to cut the start' : 'Drag to cut the end'} title={side === 'l' ? 'Drag to cut the start' : 'Drag to cut the end'}
      onPointerDown={(e) => { e.stopPropagation(); if (busy) return; e.currentTarget.setPointerCapture(e.pointerId); setTrimDrag({ kind, id, side, x0: e.clientX, d: 0, lo, hi }); }}
      onPointerMove={(e) => { e.stopPropagation(); const x = e.clientX; setTrimDrag((t) => (t && t.id === id && t.side === side ? { ...t, d: Math.max(t.lo, Math.min(t.hi, Math.round(((x - t.x0) / pps) * 10) / 10)) } : t)); }}
      onPointerUp={(e) => { e.stopPropagation(); applyTrim(); }}
      onPointerCancel={(e) => { e.stopPropagation(); setTrimDrag(null); }}
      onClick={(e) => e.stopPropagation()}
      className={`absolute inset-y-0 z-20 flex w-3.5 cursor-ew-resize touch-none items-center justify-center bg-amber-400 ${side === 'l' ? 'left-0' : 'right-0'}`}>
      <span className="h-3 w-0.5 rounded bg-white" />
    </span>
  );
  const delVoice = (id: string) => { snap(); setVoices((l) => l.filter((x) => x.id !== id)); setSel(null); setSelVoice('new'); };
  const setMove = (i: number, mv: string) => setClips((c) => c.map((x, k) => (k === i ? { ...x, move: mv } : x)));
  const patchClip = (id: string, patch: Partial<Clip>) => setClips((c) => c.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  // put the next photo into this photo's frame (2-3 photos in one frame)
  const joinNext = (id: string) => setClips((c) => {
    const i = c.findIndex((x) => x.id === id), next = c[i + 1];
    if (i < 0 || !next || next.kind !== 'image' || c[i].kind !== 'image' || (c[i].parts?.length || 0) >= 2) return c;
    const extra = [{ url: next.url, el: next.el as HTMLImageElement, name: next.name }, ...(next.parts || [])].slice(0, 2 - (c[i].parts?.length || 0));
    const joined = { ...c[i], parts: [...(c[i].parts || []), ...extra], duration: Math.max(c[i].duration, 4), maxDuration: Math.max(c[i].maxDuration, 10) };
    return [...c.slice(0, i), joined, ...c.slice(i + 2)];
  });
  // split them back into separate photos, right after this one
  const splitParts = (id: string) => setClips((c) => {
    const i = c.findIndex((x) => x.id === id); if (i < 0 || !c[i].parts?.length) return c;
    const back: Clip[] = c[i].parts!.map((x) => ({ id: uid(), kind: 'image', name: x.name, url: x.url, el: x.el, duration: 3, maxDuration: 10, move: c[i].move }));
    return [...c.slice(0, i), { ...c[i], parts: undefined }, ...back, ...c.slice(i + 1)];
  });
  const setAllMoves = (mv: string) => { setAllMove(mv); setClips((c) => c.map((x) => (x.kind === 'image' ? { ...x, move: mv } : x))); };
  // A photo can stay on screen as long as you like (up to 20s); a video can only
  // use what the file has, so its cap stays its own length.
  const setDur = (i: number, d: number) => setClips((c) => c.map((x, k) => (k === i ? { ...x, duration: d, maxDuration: x.kind === 'image' ? Math.max(x.maxDuration, d) : x.maxDuration } : x)));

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
  // the offer banner's box on the preview, for dragging it
  const offerBoxAt = (x: number, y: number) => {
    const ctx = canvasRef.current?.getContext('2d');
    const r = ctx && offerRect(ctx, W, H, overlay);
    if (!r) return null;
    const grow = Math.min(W, H) * 0.02;
    return x >= r.x - grow && x <= r.x + r.L.w + grow && y >= r.y - grow && y <= r.y + r.L.h + grow ? r : null;
  };
  // on the contact card (playhead there): its logos are dragged instead
  const onCardNow = () => { const sg = segsRef.current.find((g) => g.kind === 'end'); return !!sg && headRef.current >= sg.start + XFADE * 0.5; };
  const cardLogoAt = (x: number, y: number) => [...endCardPlan(W, H, overlay).spots].reverse().find((sp) => { const b = logoBox({ img: sp.img, size: sp.size, x: sp.x / W, y: sp.y / H }, W, H); const g = Math.min(W, H) * 0.02; return x >= b.x - g && x <= b.x + b.w + g && y >= b.y - g && y <= b.y + b.h + g; });
  const phoneAt = (x: number, y: number) => { const b = cardPillBox; if (!b || b.W !== W || b.H !== H || !phone.trim()) return null; const g = Math.min(W, H) * 0.02; return x >= b.x - g && x <= b.x + b.w + g && y >= b.y - g && y <= b.y + b.h + g ? b : null; };
  const cardTextAt = (x: number, y: number) => { const b = cardTextBox; if (!b || b.W !== W || b.H !== H || !cardText.trim()) return null; const g = Math.min(W, H) * 0.02; return x >= b.x - g && x <= b.x + b.w + g && y >= b.y - g && y <= b.y + b.h + g ? b : null; };
  // a text item on the contact card under the pointer
  const cardItemAt = (x: number, y: number) => {
    const ctx = canvasRef.current?.getContext('2d'); if (!ctx) return null;
    const g = Math.min(W, H) * 0.02;
    for (const it of [...texts].reverse()) {
      if (!it.onCard || !it.text.trim()) continue;
      const r = offerRect(ctx, W, H, cardTextOverlay(overlay, it));
      if (r && x >= r.x - g && x <= r.x + r.L.w + g && y >= r.y - g && y <= r.y + r.L.h + g) return { it, r };
    }
    return null;
  };
  // the text item under the pointer (one on screen at the playhead), for dragging it
  const textAt = (x: number, y: number) => {
    const ctx = canvasRef.current?.getContext('2d'); if (!ctx) return null;
    const end = segsRef.current.find((g) => g.kind === 'end')?.start ?? total, g = Math.min(W, H) * 0.02;
    for (const it of [...texts].reverse()) {
      if (!it.text.trim() || !textShownAt(it, headRef.current, end)) continue;
      const r = offerRect(ctx, W, H, textOverlay(overlay, it));
      if (r && x >= r.x - g && x <= r.x + r.L.w + g && y >= r.y - g && y <= r.y + r.L.h + g) return { it, r };
    }
    return null;
  };
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    tapRef.current = { x: e.clientX, y: e.clientY };
    if (playing || exporting) return;
    const p = canvasPoint(e);
    if (onCardNow()) {
      const ci = cardItemAt(p.x, p.y);
      if (ci) {
        const c = { x: ci.r.x + ci.r.L.w / 2, y: ci.r.y + ci.r.L.h / 2 };
        patchText(ci.it.id, { cardX: c.x / W, cardY: c.y / H }); setSelText(ci.it.id);
        dragRef.current = { kind: 'cardItem', id: ci.it.id, dx: p.x - c.x, dy: p.y - c.y, card: true };
        e.currentTarget.setPointerCapture(e.pointerId); return;
      }
      const sp = cardLogoAt(p.x, p.y);
      const pb = sp ? null : phoneAt(p.x, p.y);
      const tb = sp || pb ? null : cardTextAt(p.x, p.y);
      if (pb) dragRef.current = { kind: 'phone', dx: p.x - pb.cx, dy: p.y - pb.cy, card: true };
      else if (tb) dragRef.current = { kind: 'cardText', dx: p.x - tb.cx, dy: p.y - tb.cy, card: true };
      else if (sp) dragRef.current = { kind: sp.kind, dx: p.x - sp.x, dy: p.y - sp.y, card: true };
      else return;
      e.currentTarget.setPointerCapture(e.pointerId); return;
    }
    const l = logoAt(p.x, p.y);
    if (l) dragRef.current = { kind: l.kind, dx: p.x - l.x * W, dy: p.y - l.y * H };
    else if (textAt(p.x, p.y)) {
      const { it, r } = textAt(p.x, p.y)!;
      const c = { x: r.x + r.L.w / 2, y: r.y + r.L.h / 2 };
      patchText(it.id, { x: c.x / W, y: c.y / H }); setSelText(it.id);
      dragRef.current = { kind: 'text', id: it.id, dx: p.x - c.x, dy: p.y - c.y };
    } else {
      const r = offerBoxAt(p.x, p.y);
      if (!r) return;
      const c = { x: r.x + r.L.w / 2, y: r.y + r.L.h / 2 };
      setOfferXY({ x: c.x / W, y: c.y / H }); setOfferPos('free');
      dragRef.current = { kind: 'offer', dx: p.x - c.x, dy: p.y - c.y };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = canvasPoint(e);
    const d = dragRef.current;
    if (d?.kind === 'cardItem' && d.id) patchText(d.id, { cardX: Math.min(1, Math.max(0, (p.x - d.dx) / W)), cardY: Math.min(1, Math.max(0, (p.y - d.dy) / H)) });
    else if (d?.kind === 'cardText') setCardTextXY({ x: Math.min(0.95, Math.max(0.05, (p.x - d.dx) / W)), y: Math.min(0.95, Math.max(0.05, (p.y - d.dy) / H)) });
    else if (d?.kind === 'phone') setPhoneXY({ x: Math.min(0.9, Math.max(0.1, (p.x - d.dx) / W)), y: Math.min(0.95, Math.max(0.05, (p.y - d.dy) / H)) });
    else if (d?.card && d.kind !== 'offer') { const k = d.kind; setLogos((list) => list.map((l) => (l.kind === k ? { ...l, cardX: Math.min(0.95, Math.max(0.05, (p.x - d.dx) / W)), cardY: Math.min(0.95, Math.max(0.05, (p.y - d.dy) / H)) } : l))); }
    else if (d?.kind === 'text' && d.id) patchText(d.id, { x: Math.min(1, Math.max(0, (p.x - d.dx) / W)), y: Math.min(1, Math.max(0, (p.y - d.dy) / H)) });
    else if (d && d.kind === 'offer') setOfferXY({ x: Math.min(1, Math.max(0, (p.x - d.dx) / W)), y: Math.min(1, Math.max(0, (p.y - d.dy) / H)) });
    else if (d) updateLogo(d.kind, { x: (p.x - d.dx) / W, y: (p.y - d.dy) / H });
    else setHoverLogo(!playing && !exporting && Boolean(onCardNow() ? cardItemAt(p.x, p.y) || cardLogoAt(p.x, p.y) || phoneAt(p.x, p.y) || cardTextAt(p.x, p.y) : logoAt(p.x, p.y) || textAt(p.x, p.y) || offerBoxAt(p.x, p.y)));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const grabbed = !!dragRef.current;
    dragRef.current = null;
    const d = tapRef.current; tapRef.current = null;
    if (exporting || recording) return;
    // a tap (no real drag, nothing grabbed) on the video plays / pauses it
    const moved = !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6;
    if (!moved && !grabbed) togglePlay();
  };

  // ---- voice-over ----
  // A new voice recording / AI voice / file: replaces the voice piece being edited,
  // or is added as a new piece starting at the playhead.
  // a new voice piece: at the playhead, else after the last piece - but never past the end of the video (it would not be heard)
  const nextVoiceAt = () => {
    if (headRef.current > 0.05 && headRef.current < total - 0.3) return Math.round(headRef.current * 10) / 10;
    const after = voices.length ? Math.round((Math.max(...voices.map((v) => v.start + v.buf.duration)) + 0.3) * 10) / 10 : 0.5;
    return after < total - 0.5 ? after : 0.5;
  };
  const decodeVoice = async (blob: Blob, label = 'Voice-over') => {
    try {
      const buf = await ac().decodeAudioData(await blob.arrayBuffer());
      const url = URL.createObjectURL(blob), wave = waveOf(buf);
      if (curVoice) {
        URL.revokeObjectURL(curVoice.url);
        patchVoice(curVoice.id, { buf, url, wave, label });
      } else {
        const id = uid();
        const at = nextVoiceAt();
        setVoices((l) => [...l, { id, buf, url, start: at, vol: 1, label, wave }]);
        setSelVoice(id);
      }
    } catch { setMsg('Could not read that voice recording. Please try again.'); }
  };
  const startRec = async () => {
    setMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); decodeVoice(new Blob(chunks, { type: rec.mimeType }), 'Recorded voice'); setRecording(false); };
      rec.start(); recRef.current = rec; setRecording(true); setRecSecs(0);
    } catch {
      setMsg('Microphone not available. Allow microphone access in the browser, or upload a voice file.');
    }
  };
  // a script built from the text on the video; phone digits spaced so they are read one by one
  const writeScript = () => {
    const name = title.trim(), by = company.trim(), off = offer.trim();
    const digits = phone.replace(/\D/g, '');
    const parts = [
      name ? `Introducing ${name}${by ? ` by ${by}` : ''}.` : by ? `${by} presents your dream home.` : 'Your dream home is ready.',
      'Spacious homes, great location and quality construction.',
      off ? `Special offer: ${off}.` : '',
      ...moreOffers.map((x) => x.trim()).filter(Boolean).map((x) => `${x}.`),
      digits ? `Call now: ${digits.split('').join(' ')}.` : 'Book your site visit today.'
    ];
    setScript(parts.filter(Boolean).join(' ')); setScriptBefore('');
  };
  const authHeader = () => ({ Authorization: `Bearer ${localStorage.getItem('token') || ''}` });
  // ---- My voice library: voice pieces the builder saved (e.g. the sound of their own video) to use again ----
  type LibVoice = { id: string; title: string; url: string; seconds: number };
  const [voiceLib, setVoiceLib] = useState<LibVoice[] | null>(null);
  const [libBusy, setLibBusy] = useState('');
  const [libPlay, setLibPlay] = useState('');
  const libAudio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    fetch(`${API_BASE}/ads/my-voice-clips`, { headers: authHeader() }).then((r) => (r.ok ? r.json() : { clips: [] })).then((d) => setVoiceLib(Array.isArray(d.clips) ? d.clips : [])).catch(() => setVoiceLib([]));
    return () => { libAudio.current?.pause(); };
  }, []);
  const saveVoiceToLib = async (v: VoiceClip) => {
    const def = v.label.replace(/^Video sound · /, '').replace(/ · \d+$/, '').trim().slice(0, 80) || 'My voice';
    const title = window.prompt('Name for this voice in My voice library:', def);
    if (title === null) return;
    setLibBusy(v.id);
    try {
      // a small mono WAV (22 kHz) so it uploads quickly
      const sr = 22050, off = new OfflineAudioContext(1, Math.max(1, Math.ceil(v.buf.duration * sr)), sr);
      const src = off.createBufferSource(); src.buffer = v.buf; src.connect(off.destination); src.start();
      const blob = toWav(await off.startRendering(), 600);
      const fd = new FormData(); fd.append('file', blob, 'voice.wav'); fd.append('title', title.trim() || def); fd.append('seconds', String(Math.round(v.buf.duration * 10) / 10));
      const r = await fetch(`${API_BASE}/ads/my-voice-clips`, { method: 'POST', headers: authHeader(), body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not save the voice.');
      setVoiceLib((l) => [d.clip, ...(l || [])]);
      setMsg(`Saved "${d.clip.title}" to My voice library. Use it in any video: Voice-over -> My voice library -> Add to video.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not save the voice.'); } finally { setLibBusy(''); }
  };
  const addLibVoice = async (c: LibVoice) => {
    setLibBusy(c.id);
    try {
      const blob = await fetch(c.url).then((r) => { if (!r.ok) throw new Error('fetch'); return r.blob(); });
      const buf = await ac().decodeAudioData(await blob.arrayBuffer());
      snap();
      const id = uid(), at = Math.min(Math.round(headRef.current * 10) / 10, Math.max(0, total - 0.2));
      setVoices((l) => [...l, { id, buf, url: URL.createObjectURL(blob), start: at, vol: 1, label: c.title, wave: waveOf(buf) }]);
      setSel({ kind: 'voice', id }); setSelVoice(id);
      setMsg(`Added "${c.title}" at ${fmtTime(at)} (where the playhead is). Drag it on the voice-over row to move it.`);
    } catch { setMsg('Could not open that voice. Check your internet connection and try again.'); } finally { setLibBusy(''); }
  };
  const playLib = (c: LibVoice) => {
    libAudio.current?.pause();
    if (libPlay === c.id) { setLibPlay(''); return; }
    const a = new Audio(c.url); libAudio.current = a; a.onended = () => setLibPlay('');
    a.play().catch(() => setLibPlay('')); setLibPlay(c.id);
  };
  const removeLib = async (c: LibVoice) => {
    if (!window.confirm(`Remove "${c.title}" from My voice library? Videos already using it keep it.`)) return;
    const r = await fetch(`${API_BASE}/ads/my-voice-clips/${c.id}`, { method: 'DELETE', headers: authHeader() }).catch(() => null);
    if (r?.ok) { if (libPlay === c.id) { libAudio.current?.pause(); setLibPlay(''); } setVoiceLib((l) => (l || []).filter((x) => x.id !== c.id)); } else setMsg('Could not remove it. Please try again.');
  };
  const readError = async (r: Response) => { try { return (await r.json()).error as string; } catch { return ''; } };
  // text: a line of the builder's own script, heard with the chosen pitch and speed
  const playSample = async (voice: string, text = '') => {
    setMsg(''); setAiBusy('sample:' + voice);
    try {
      const own = text ? `&text=${encodeURIComponent(text)}&pace=${aiPace}` : '';
      const r = await fetch(`${API_BASE}/ads/voice-sample?voice=${voice}&language=${aiLang}&pitch=${aiPitch}${own}`, { headers: authHeader() });
      if (!r.ok) throw new Error((await readError(r)) || 'Could not play the sample.');
      const url = URL.createObjectURL(await r.blob());
      sampleRef.current?.pause();
      const a = new Audio(url); sampleRef.current = a;
      a.onended = () => URL.revokeObjectURL(url);
      await a.play();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not play the sample.'); }
    setAiBusy('');
  };
  // ---- your own voice for the AI ----
  useEffect(() => {
    fetch(`${API_BASE}/ads/my-voice`, { headers: authHeader() }).then((r) => (r.ok ? r.json() : { voice: null })).then((d) => setMyVoice(d.voice || null)).catch(() => setMyVoice(null));
  }, []);
  const takeSample = async (blob: Blob, from = '') => {
    try {
      const buf = await ac().decodeAudioData(await blob.arrayBuffer());
      if (buf.duration < 6) { setMsg(from ? `"${from}" is too short. The AI needs at least 6 seconds of the voice (10 to 15 is best).` : 'Please record at least 10 seconds (read the whole line).'); return false; }
      const wav = toWav(buf, 30);
      if (mvSample) URL.revokeObjectURL(mvSample.url);
      setMvSample({ blob: wav, url: URL.createObjectURL(wav), secs: Math.min(30, buf.duration) }); setMvFrom(from);
      return true;
    } catch { setMsg('Could not read that recording. Please try again.'); return false; }
  };
  // a voice from My voice library becomes the AI's "My voice": the AI learns its sound (pitch, tone)
  // from the first 30 seconds and speaks any script in it (saved after the consent tick)
  const cloneLibVoice = async (c: LibVoice) => {
    setMsg(''); setLibBusy('clone:' + c.id);
    try {
      const r = await fetch(c.url);
      if (!r.ok) throw new Error('fetch');
      if (await takeSample(await r.blob(), c.title)) setMvRedo(true);
    } catch { setMsg('Could not open that voice. Please try again.'); }
    setLibBusy('');
  };
  const startMvRec = async () => {
    setMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); setMvRecording(false); takeSample(new Blob(chunks, { type: rec.mimeType })); };
      rec.start(); mvRecRef.current = rec; setMvRecording(true); setMvSecs(0);
    } catch { setMsg('Microphone not available. Allow microphone access in the browser, or upload a voice file.'); }
  };
  useEffect(() => {
    if (!mvRecording) return;
    const t = setInterval(() => setMvSecs((x) => { if (x >= 19) mvRecRef.current?.stop(); return x + 1; }), 1000);
    return () => clearInterval(t);
  }, [mvRecording]);
  const createMyVoice = async () => {
    if (!mvSample) return;
    if (!mvConsent) { setMsg('Please tick the box to confirm this is your own voice.'); return; }
    setMsg(''); setAiBusy('create');
    try {
      const fd = new FormData();
      fd.append('file', mvSample.blob, 'my-voice.wav'); fd.append('language', aiLang); fd.append('consent', 'true');
      const r = await fetch(`${API_BASE}/ads/my-voice`, { method: 'POST', headers: authHeader(), body: fd });
      if (!r.ok) throw new Error((await readError(r)) || 'Could not save your voice. Please try again.');
      setMyVoice((await r.json()).voice); setMvRedo(false); setMvConsent(false); setMvFrom('');
      setMsg('Your voice is ready. The AI will speak the voice-over in it.');
      URL.revokeObjectURL(mvSample.url); setMvSample(null);
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not save your voice.'); }
    setAiBusy('');
  };
  const deleteMyVoice = async () => {
    if (!window.confirm('Delete your voice from the AI? You can record it again any time.')) return;
    setAiBusy('delete');
    try {
      const r = await fetch(`${API_BASE}/ads/my-voice`, { method: 'DELETE', headers: authHeader() });
      if (!r.ok) throw new Error((await readError(r)) || 'Could not delete your voice.');
      setMyVoice(null); setMvRedo(false);
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not delete your voice.'); }
    setAiBusy('');
  };
  const mine = aiGender === 'mine';
  const scriptMax = mine ? MY_SCRIPT_MAX : SCRIPT_MAX;
  const showRecorder = mine && myVoice !== undefined && (!myVoice || mvRedo);
  const libClone = (head: string) => voiceLib && voiceLib.length ? (
    <div className="space-y-1">
      <p className="text-[11px] font-semibold text-slate-600">{head}</p>
      {voiceLib.map((c) => (
        <div key={c.id} className="flex items-center gap-2 rounded-md bg-violet-50 px-2 py-1 text-xs">
          <button type="button" onClick={() => playLib(c)} aria-label={`${libPlay === c.id ? 'Stop' : 'Play'} ${c.title}`} className="rounded-full bg-violet-100 p-1 text-violet-700 hover:bg-violet-200">{libPlay === c.id ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}</button>
          <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{c.title}</span>
          {c.seconds > 0 && <span className="shrink-0 text-slate-500">{fmtTime(c.seconds)}</span>}
          <button type="button" onClick={() => cloneLibVoice(c)} disabled={!!libBusy || !!aiBusy || mvRecording} aria-label={`Use the voice ${c.title}`} className="shrink-0 rounded-md bg-violet-600 px-2 py-0.5 font-bold text-white hover:bg-violet-700 disabled:opacity-50">{libBusy === 'clone:' + c.id ? 'Opening…' : 'Use this voice'}</button>
        </div>
      ))}
    </div>
  ) : null;
  const mvSaveJsx = mvSample && !mvRecording ? (
    <>
      {mvFrom && <p className="text-xs font-semibold text-violet-800">Voice: {mvFrom} <span className="font-normal text-slate-500">(the AI learns its sound from the first {Math.round(mvSample.secs)} seconds)</span></p>}
  <>
    <audio src={mvSample.url} controls className="h-9 w-full" />
    <label className="flex items-start gap-2 text-slate-700"><input type="checkbox" checked={mvConsent} onChange={(e) => setMvConsent(e.target.checked)} className="mt-0.5 accent-teal-600" /> This is my own voice, or I have the person's permission to use it.</label>
    <button type="button" onClick={createMyVoice} disabled={!mvConsent || !!aiBusy} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-sm font-bold text-white hover:bg-slate-900 disabled:opacity-50">
      {aiBusy === 'create' ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Saving your voice…</> : 'Save my voice'}
    </button>
  </>
    </>
  ) : null;

  const makeAiVoice = async () => {
    if (!script.trim()) { setMsg('Type the script first, or press "Write it for me".'); return; }
    if (mine && !myVoice) { setMsg('Record your voice first (below), then make the voice-over.'); return; }
    if (script.length > scriptMax) { setMsg(`With your own voice the script can be up to ${scriptMax} characters. Please shorten it.`); return; }
    setMsg(''); setAiBusy('make');
    try {
      const r = await fetch(`${API_BASE}/ads/voiceover`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ text: script, language: aiLang, voice: mine ? 'mine' : aiVoice, pace: aiPace, pitch: mine ? 0 : aiPitch }) });
      if (!r.ok) throw new Error((await readError(r)) || 'Could not make the voice-over. Please try again.');
      await decodeVoice(await r.blob(), mine ? 'My voice (AI)' : `AI voice · ${(AI_VOICES.ads.concat(AI_VOICES.female, AI_VOICES.male).find(([k]) => k === aiVoice) || ['', 'AI'])[1]}`);
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not make the voice-over.'); }
    setAiBusy('');
  };

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setRecSecs((s) => { if (s >= 179) recRef.current?.stop(); return s + 1; }), 1000);
    return () => clearInterval(t);
  }, [recording]);

  // ---- fit the voice-over to the video ----
  const CHARS_PER_SEC = 11; // about how fast the AI voice speaks at Normal speed
  const speechSecs = (text: string) => text.trim().length / (CHARS_PER_SEC * aiPace);
  const speechVoices = voices.filter((v) => !v.bg);
  const voiceEnd = speechVoices.length ? Math.max(...speechVoices.map((v) => v.start + v.buf.duration)) : 0;
  const overBy = Math.max(0, voiceEnd + 0.5 - total);
  // longer photos (up to 12s each) and more of each video (up to what the file has)
  const fitVideo = () => {
    if (!clips.length) { setMsg('Add photos or video clips first.'); return; }
    let extra = overBy;
    if (extra <= 0.05) return;
    snap();
    const cap = (c: Clip) => (c.kind === 'image' ? 12 : c.maxDuration);
    const durs = clips.map((c) => c.duration);
    for (let round = 0; round < 20 && extra > 0.05; round++) {
      const open = clips.map((c, k) => k).filter((k) => durs[k] < cap(clips[k]) - 0.05);
      if (!open.length) break;
      const per = extra / open.length;
      for (const k of open) { const add = Math.min(per, cap(clips[k]) - durs[k]); durs[k] += add; extra -= add; }
    }
    setClips((list) => list.map((c, k) => (durs[k] === undefined ? c : { ...c, duration: Math.round(durs[k] * 10) / 10, maxDuration: Math.max(c.maxDuration, Math.round(durs[k] * 10) / 10) })));
    setMsg(extra > 0.3 ? `The video is now longer, but still ${Math.ceil(extra)}s shorter than the voice-over. Press "Repeat my clips", add more photos, or use a shorter script.` : '');
  };
  // Make the whole video longer: spread the added seconds across the clips (photos up to 20s each, videos up to the file's length).
  const lengthen = (delta: number) => {
    if (!clips.length) { setMsg('Add photos or clips first, then make the video longer.'); return; }
    snap();
    let extra = delta;
    const cap = (c: Clip) => (c.kind === 'image' ? 20 : c.maxDuration);
    const durs = clips.map((c) => c.duration);
    for (let round = 0; round < 40 && extra > 0.05; round++) {
      const open = clips.map((_, k) => k).filter((k) => durs[k] < cap(clips[k]) - 0.05);
      if (!open.length) break;
      const per = extra / open.length;
      for (const k of open) { const add = Math.min(per, cap(clips[k]) - durs[k]); durs[k] += add; extra -= add; }
    }
    setClips((list) => list.map((c, k) => ({ ...c, duration: Math.round(durs[k] * 10) / 10, maxDuration: Math.max(c.maxDuration, Math.round(durs[k] * 10) / 10) })));
    setMsg(extra > 0.3 ? 'The clips are already at their longest. Add more photos or video clips to make the video longer.' : '');
  };
  // play the clips again after the last one until the voice-over fits
  const repeatClips = async () => {
    if (!clips.length || overBy <= 0.05) return;
    snap();
    let need = overBy;
    const add: Clip[] = [];
    for (let k = 0; need > 0.05 && add.length + clips.length < MAX_CLIPS; k++) {
      const c = clips[k % clips.length];
      let el: HTMLImageElement | HTMLVideoElement = c.el;
      if (c.kind === 'video') {
        const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = c.url;
        await new Promise<void>((res) => { v.onloadeddata = () => res(); v.onerror = () => res(); });
        el = v;
      }
      add.push({ ...c, id: uid(), el });
      need -= c.duration - XFADE;
    }
    // the last added clip only needs to be as long as what is left
    if (add.length && need < 0) { const last = add[add.length - 1]; last.duration = Math.max(1, Math.round((last.duration + need) * 10) / 10); }
    setClips((list) => [...list, ...add]);
    if (need > 0.3) setMsg(`Up to ${MAX_CLIPS} photos / clips per video - still ${Math.ceil(need)}s short. Make photos longer or use a shorter script.`);
  };
  // stop every voice-over at the end of the video
  const cutVoiceToVideo = () => {
    if (!voices.some((v) => v.start + v.buf.duration > total + 0.05)) return;
    snap();
    setVoices((l) => l.filter((v) => v.start < total - 0.3).map((v) => (v.start + v.buf.duration > total + 0.05 ? { ...v, ...sliceVoice(v, 0, total - v.start) } : v)));
  };
  // a script short enough for this video (most important lines first)
  // AI rewrite: keeps the user's facts, makes it sound like a spoken ad and fits the video length
  const aiRewriteScript = async () => {
    if (!script.trim() && !title.trim() && !company.trim() && !offer.trim() && !projId) { setMsg('Type a few lines about the project (or choose your project) first, then press "Rewrite with AI".'); return; }
    setMsg(''); setAiBusy('rewrite');
    try {
      const r = await fetch(`${API_BASE}/ads/voiceover-script`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ script, title, company, offer, moreOffers, phone, language: aiLang, pace: aiPace, seconds: clips.length ? total : 0, projectId: projId || undefined, useBrochure, images: clips.filter((c) => c.kind === 'image').slice(0, 8).map((c) => frameOf(c.el, 384)).filter(Boolean) }) });
      if (!r.ok) throw new Error((await readError(r)) || 'Could not rewrite the script. Please try again.');
      const d = await r.json();
      if (script.trim()) setScriptBefore(script);
      setScript(String(d.script || '').slice(0, SCRIPT_MAX));
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not rewrite the script.'); }
    setAiBusy('');
  };
  // the user's projects with their saved photos (loaded when the AI Director opens)
  useEffect(() => {
    if (projects) return;
    fetch(`${API_BASE}/ads/my-project-media`, { headers: authHeader() }).then((r) => (r.ok ? r.json() : { projects: [] })).then((d) => setProjects(Array.isArray(d.projects) ? d.projects : [])).catch(() => setProjects([]));
  }, [projects]); // eslint-disable-line react-hooks/exhaustive-deps
  const proj = projects?.find((p) => p.id === projId) || null;
  // the project this video is for: the one named like the project name on the video, or the only one
  const projAuto = useRef(false);
  useEffect(() => {
    if (!restored || !projects?.length || projId || projAuto.current) return;
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
    const t = norm(title);
    const hit = (t && projects.find((p) => norm(p.name) === t)) || (projects.length === 1 ? projects[0] : null);
    if (!hit) return;
    projAuto.current = true;
    if (clips.length) setProjId(hit.id); else chooseProject(hit.id);
  }, [projects, title, restored]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseProject = (id: string) => {
    setProjId(id);
    const p = projects?.find((x) => x.id === id);
    // Pre-tick the photos only; the walkthrough video (and plans) stay opt-in — the builder ticks them if wanted.
    setProjPick(p ? p.media.filter((m) => m.kind === 'photo').slice(0, MAX_CLIPS).map((m) => m.url) : []);
    if (p) { if (!title.trim()) setTitle(p.name); if (!company.trim() && p.company) setCompany(p.company); if (!phone.trim() && p.phone) setPhone(p.phone); }
    if (p) useSavedLogos(p);
    setLogoFinds(null);
    setBroFinds((old) => { old?.forEach((x) => URL.revokeObjectURL(x.url)); return null; }); setBroPick([]);
  };
  const projectBlob = async (id: string, url: string) => {
    const r = await fetch(`${API_BASE}/ads/project-file?project=${encodeURIComponent(id)}&url=${encodeURIComponent(url)}`, { headers: authHeader() });
    if (!r.ok) throw new Error((await readError(r)) || 'Could not open the file.');
    return r.blob();
  };
  // place a logo saved with the project (company / builder logo, or the project's own logo)
  const useSavedLogo = async (p: ProjectMedia, kind: LogoKind) => {
    const url = kind === 'project' ? p.projectLogo : p.companyLogo;
    if (!url || logoOf(kind)) return false;
    try { const b = await projectBlob(p.id, url); await setLogoFile(kind, new File([b], `${kind}-logo`, { type: b.type })); return true; } catch { return false; /* the builder can still add it */ }
  };
  // place both logos saved in the project's post-property details (company / builder + project)
  const useSavedLogos = async (p: ProjectMedia) => { await useSavedLogo(p, 'company'); await useSavedLogo(p, 'project'); };
  // find the project and company logos: use the logo saved in the project's post-property
  // details first, and only read the brochure (or, without one, the project photos) for what's missing
  const findLogos = async () => {
    if (!proj) return;
    setMsg(''); setAiBusy('logos');
    try {
      // 1) Both logos from the project's post-property details — the quickest, surest source.
      await useSavedLogos(proj);
      const haveCompany = !!logoOf('company'), haveProject = !!logoOf('project');
      const fromDetails = [haveCompany && 'company', haveProject && 'project'].filter(Boolean).length;
      // Both already placed from details — no need to read the brochure at all.
      if (haveCompany && haveProject) {
        setLogoFinds((old) => { old?.forEach((f) => URL.revokeObjectURL(f.url)); return []; });
        setMsg('Used the company and project logos from your project details.');
        setAiBusy(''); return;
      }
      let canvases: HTMLCanvasElement[] = [];
      if (proj.brochure) {
        // Logos live on the cover (sometimes the back page) — look only there, so a
        // big multi-page brochure is still fast and cheap to scan.
        const bro = await openBrochure(await projectBlob(proj.id, proj.brochure));
        const want = bro.count <= 1 ? [0] : [0, bro.count - 1];
        for (const n of want) canvases.push(await bro.render(n, 1400));
      } else {
        for (const m of proj.media.filter((x) => x.kind === 'photo').slice(0, 3)) canvases.push(...await brochurePages(await projectBlob(proj.id, m.url)));
      }
      if (!canvases.length) throw new Error('No brochure pages or photos to look in.');
      // Send a smaller copy to the AI (it fits the server's size limit); the full-res
      // canvases above are kept so the logo is cut out sharp.
      const r = await fetch(`${API_BASE}/ads/find-logos`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ pages: canvases.map((c) => pageJpeg(c, 1100, 880 * 1024)), projectName: proj.name, company: company || proj.company }) });
      if (!r.ok) throw new Error((await readError(r)) || 'Could not look for logos. Please try again.');
      const { logos: found } = await r.json() as { logos: Array<{ page: number; kind: LogoKind; label: string; x: number; y: number; w: number; h: number }> };
      const finds: LogoFind[] = [];
      for (const l of found || []) {
        const c = canvases[l.page]; if (!c) continue;
        // a little room around the box, so a slightly-off box still holds the whole logo
        const pad = 0.15;
        const x0 = Math.max(0, (l.x - l.w * pad) * c.width), y0 = Math.max(0, (l.y - l.h * pad) * c.height);
        const x1 = Math.min(c.width, (l.x + l.w * (1 + pad)) * c.width), y1 = Math.min(c.height, (l.y + l.h * (1 + pad)) * c.height);
        const w = Math.round(x1 - x0), h = Math.round(y1 - y0); if (w < 8 || h < 8) continue;
        const k = Math.min(1, 800 / Math.max(w, h));
        const d = document.createElement('canvas'); d.width = Math.round(w * k); d.height = Math.round(h * k);
        d.getContext('2d')?.drawImage(c, x0, y0, w, h, 0, 0, d.width, d.height);
        const blob = await new Promise<Blob | null>((res) => d.toBlob(res, 'image/png'));
        if (blob) finds.push({ key: uid(), kind: l.kind, label: l.label, url: URL.createObjectURL(blob), blob });
      }
      // Logos already placed from project details — only offer brochure finds for what's still missing.
      const kept = finds.filter((f) => !(f.kind === 'company' && haveCompany) && !(f.kind === 'project' && haveProject));
      finds.filter((f) => !kept.includes(f)).forEach((f) => URL.revokeObjectURL(f.url));
      setLogoFinds((old) => { old?.forEach((f) => URL.revokeObjectURL(f.url)); return kept; });
      const usedMsg = fromDetails ? `Used the ${haveCompany && haveProject ? 'company and project logos' : haveCompany ? 'company logo' : 'project logo'} from your project details. ` : '';
      if (!kept.length) {
        setMsg(fromDetails
          ? `${usedMsg}No other logos were found on the ${proj.brochure ? 'brochure' : 'project photos'} — add any others yourself in Logos.`
          : `No logo was found in the ${proj.brochure ? 'brochure cover' : 'project photos'}. You can add the logos yourself in Logos.`);
      } else {
        setMsg(`${usedMsg}Found ${kept.length} logo${kept.length === 1 ? '' : 's'} on the ${proj.brochure ? 'brochure' : 'project photos'} below.`);
      }
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not look for logos.'); }
    setAiBusy('');
  };
  // floor plans and amenity pictures: use the floor plans saved in the project's post-property
  // details first, and only read the brochure for plans when none are saved. Amenity pictures
  // always come from the brochure — each page (up to 60) goes to the AI a few at a time, it says
  // where each picture is, and the picture is cut out of a sharp copy of the page.
  const findBrochureImages = async () => {
    if (!proj?.brochure) return;
    setMsg(''); setAiBusy('brochure'); setBroStep('Opening the brochure…');
    let bro: Awaited<ReturnType<typeof openBrochure>> | null = null;
    try {
      // 1) Floor plans saved in project details — free, no scan needed.
      const savedPlans: BroFind[] = [];
      for (const m of proj.media.filter((x) => x.kind === 'plan')) {
        try { const b = await projectBlob(proj.id, m.url); savedPlans.push({ key: uid(), kind: 'plan', label: m.label || 'Floor plan', url: URL.createObjectURL(b), blob: b }); } catch { /* skip this one */ }
      }
      const havePlans = savedPlans.length > 0;
      bro = await openBrochure(await projectBlob(proj.id, proj.brochure));
      const hits: Array<{ page: number; kind: 'plan' | 'amenity'; label: string; x: number; y: number; w: number; h: number }> = [];
      const PER = 6;
      for (let from = 0; from < bro.count; from += PER) {
        const nums = Array.from({ length: Math.min(PER, bro.count - from) }, (_, k) => from + k);
        setBroStep(`Looking at pages ${from + 1}-${nums[nums.length - 1] + 1} of ${bro.count}…`);
        const pages: string[] = [];
        for (const n of nums) pages.push(pageJpeg(await bro.render(n, 1000), 1000, 390 * 1024));
        const r = await fetch(`${API_BASE}/ads/brochure-images`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ pages, projectName: proj.name, firstPage: from + 1 }) });
        if (!r.ok) throw new Error((await readError(r)) || 'Could not look through the brochure. Please try again.');
        const { images } = await r.json() as { images: typeof hits };
        for (const im of images || []) if (nums[im.page] !== undefined) hits.push({ ...im, page: nums[im.page] });
      }
      setBroStep('Cutting out the pictures…');
      const finds: BroFind[] = [...savedPlans];
      for (const page of [...new Set(hits.map((h) => h.page))]) {
        const c = await bro.render(page, 2000);
        for (const l of hits.filter((h) => h.page === page)) {
          if (havePlans && l.kind === 'plan') continue; // floor plans already came from project details
          const pad = 0.02; // a little room, so a slightly-off box still holds the whole picture
          const x0 = Math.max(0, (l.x - pad) * c.width), y0 = Math.max(0, (l.y - pad) * c.height);
          const x1 = Math.min(c.width, (l.x + l.w + pad) * c.width), y1 = Math.min(c.height, (l.y + l.h + pad) * c.height);
          const w = Math.round(x1 - x0), h = Math.round(y1 - y0); if (w < 40 || h < 40) continue;
          const k = Math.min(1, 1920 / Math.max(w, h));
          const d = document.createElement('canvas'); d.width = Math.round(w * k); d.height = Math.round(h * k);
          const dx = d.getContext('2d'); if (!dx) continue;
          dx.fillStyle = '#fff'; dx.fillRect(0, 0, d.width, d.height); dx.drawImage(c, x0, y0, w, h, 0, 0, d.width, d.height);
          const blob = await new Promise<Blob | null>((res) => d.toBlob(res, 'image/jpeg', 0.9));
          if (blob) finds.push({ key: uid(), kind: l.kind, label: l.label, url: URL.createObjectURL(blob), blob });
        }
      }
      finds.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'plan' ? -1 : 1));
      setBroFinds((old) => { old?.forEach((x) => URL.revokeObjectURL(x.url)); return finds; });
      setBroPick(finds.map((x) => x.key));
      const plans = finds.filter((x) => x.kind === 'plan').length, ams = finds.length - plans;
      const planSrc = havePlans ? ' (from your project details)' : '';
      setMsg(finds.length ? `Found ${plans} floor plan${plans === 1 ? '' : 's'}${planSrc} and ${ams} amenity picture${ams === 1 ? '' : 's'} from the brochure. Untick any you do not want, then add them.` : 'No floor plans or amenity pictures were found.');
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not look through the brochure.'); }
    bro?.close();
    setBroStep(''); setAiBusy('');
  };
  const useFoundLogo = async (f: LogoFind, kind: LogoKind) => { await setLogoFile(kind, new File([f.blob], `${kind}-logo.png`, { type: 'image/png' })); setMsg(`${kind === 'project' ? 'Project' : 'Company'} logo added - drag it on the picture to move it.`); };
  // The walkthrough video saved with this project (shown in its own panel so the builder notices it).
  const walkVid = proj?.media.find((m) => m.kind === 'video');
  // Photos and plans go in the tick grid; the walkthrough video has its own panel below.
  const gridMedia = proj ? proj.media.filter((m) => m.kind !== 'video') : [];
  const walkAdded = !!walkVid && clips.some((c) => c.kind === 'video' && c.name.includes(walkVid.label));
  const addWalkVideo = async () => {
    if (!proj || !walkVid) return;
    setAiBusy('project'); setMsg('');
    try {
      const r = await fetch(`${API_BASE}/ads/project-file?project=${encodeURIComponent(proj.id)}&url=${encodeURIComponent(walkVid.url)}`, { headers: authHeader() });
      if (!r.ok) throw new Error((await readError(r)) || `could not be opened (${r.status})`);
      const blob = await r.blob();
      const ext = blob.type.split('/')[1]?.replace('quicktime', 'mov') || 'mp4';
      await addFiles([new File([blob], `${proj.name} - ${walkVid.label}.${ext}`.replace(/[\\/:*?"<>|]/g, ' '), { type: blob.type })], -1);
      setProjPick((l) => l.filter((u) => u !== walkVid.url)); // so the grid "Add" does not add it again
      setMsg('Walkthrough video added - it is now in your timeline. Trim it in the editor if you like.');
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not add the walkthrough video.'); }
    setAiBusy('');
  };
  const walkFinder = !proj || !walkVid ? null : (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-700">Walkthrough video from your project</span>
        <button type="button" onClick={() => { addWalkVideo(); }} disabled={aiBusy === 'project' || walkAdded} className="ml-auto inline-flex items-center gap-1 rounded-full bg-fuchsia-600 px-2.5 py-1 text-xs font-bold text-white disabled:opacity-60">{aiBusy === 'project' ? <><span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" /> Adding…</> : walkAdded ? <><Check className="h-3.5 w-3.5" /> Added</> : <><Film className="h-3.5 w-3.5" /> Add walkthrough video</>}</button>
      </div>
      <div className="flex items-center gap-2">
        <video src={mediaSrc(walkVid.url)} muted preload="metadata" className="h-16 w-28 shrink-0 rounded object-cover" />
        <p className="text-[11px] text-slate-600">{walkAdded ? 'Already added to your ad. Find it in the timeline to trim or move it.' : 'Use the walkthrough you uploaded with this project as a clip in your ad.'}</p>
      </div>
    </div>
  );
  const logoFinder = !proj ? null : (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-700">Logos from {proj.brochure ? 'the brochure' : 'the project photos'}</span>
        <button type="button" onClick={() => { findLogos(); }} disabled={aiBusy === 'logos' || (!proj.brochure && !proj.media.some((m) => m.kind === 'photo'))} className="ml-auto inline-flex items-center gap-1 rounded-full bg-fuchsia-600 px-2.5 py-1 text-xs font-bold text-white disabled:opacity-60">{aiBusy === 'logos' ? <><span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" /> Looking…</> : <><Sparkles className="h-3.5 w-3.5" /> {logoFinds ? 'Look again' : 'Find logos with AI'}</>}</button>
      </div>
      {((proj.companyLogo && !logoOf('company')) || (proj.projectLogo && !logoOf('project'))) && <button type="button" onClick={() => { useSavedLogos(proj); }} className="text-xs font-semibold text-teal-700 underline">Use the {proj.companyLogo && !logoOf('company') && proj.projectLogo && !logoOf('project') ? 'logos' : 'logo'} saved with this project</button>}
      {logoFinds && logoFinds.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {logoFinds.map((f) => (
            <div key={f.key} className="rounded-md border border-slate-200 p-1.5">
              <div className="flex h-20 items-center justify-center rounded bg-[repeating-conic-gradient(#f1f5f9_0_25%,#fff_0_50%)] bg-[length:12px_12px]"><img src={f.url} alt={f.label || 'Logo found'} className="max-h-full max-w-full object-contain" /></div>
              <p className="mt-1 truncate text-[11px] text-slate-600">{f.kind === 'project' ? 'Project logo' : 'Company logo'}{f.label ? ` · ${f.label}` : ''}</p>
              <div className="mt-1 flex gap-1">
                <button type="button" onClick={() => { useFoundLogo(f, f.kind); }} className="flex-1 rounded bg-teal-600 px-1.5 py-1 text-[11px] font-bold text-white">Use as {f.kind === 'project' ? 'project' : 'company'} logo</button>
                <button type="button" title={`Use as ${f.kind === 'project' ? 'company' : 'project'} logo`} onClick={() => { useFoundLogo(f, f.kind === 'project' ? 'company' : 'project'); }} className="rounded border border-slate-300 px-1.5 py-1 text-[11px] font-semibold text-slate-600">{f.kind === 'project' ? 'Company' : 'Project'}</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
  // download the ticked project photos / plans / video and add them as clips
  const addProjectMedia = async (): Promise<Clip[]> => {
    if (!proj || (!projPick.length && !broPick.length)) return clips;
    setAiBusy('project'); setMsg('');
    const files: File[] = []; const failed: string[] = [];
    for (const b of (broFinds || []).filter((x) => broPick.includes(x.key))) files.push(new File([b.blob], `${proj.name} - ${b.kind === 'plan' ? (/site|master|layout/i.test(b.label) ? 'Site' : 'Floor') + ' plan' : 'Amenity'} · ${b.label}.jpg`.replace(/[\\/:*?"<>|]/g, ' '), { type: 'image/jpeg' }));
    for (const m of proj.media.filter((x) => projPick.includes(x.url))) {
      try {
        const r = await fetch(`${API_BASE}/ads/project-file?project=${encodeURIComponent(proj.id)}&url=${encodeURIComponent(m.url)}`, { headers: authHeader() });
        if (!r.ok) throw new Error((await readError(r)) || `could not be opened (${r.status})`);
        const blob = await r.blob();
        const ext = blob.type.split('/')[1]?.replace('jpeg', 'jpg').replace('quicktime', 'mov') || 'jpg';
        files.push(new File([blob], `${proj.name} - ${m.label}.${ext}`.replace(/[\\/:*?"<>|]/g, ' '), { type: blob.type }));
      } catch (e) { failed.push(`${m.label} (${e instanceof Error ? e.message : 'could not be opened'})`); }
    }
    const next = files.length ? await addFiles(files, -1) : clips;
    setProjPick([]); setBroPick([]);
    setAiBusy('');
    if (failed.length) setMsg(`Could not add: ${failed.join('; ')}.`);
    return next;
  };
  // Scene-by-scene voice-over: one AI voice clip per line, each starting when its
  // clip (or the contact card) comes on screen; a clip is made longer when its line needs it.
  const voiceScenes = async (list: Clip[], sc: Scene[], voice: string, lang: string) => {
    const use = sc.filter((x) => x.line.trim() && (x.clipId === 'end' || list.some((c) => c.id === x.clipId)));
    if (!use.length) throw new Error('Type a line for at least one scene.');
    const r = await fetch(`${API_BASE}/ads/voiceover-scenes`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ lines: use.map((x) => x.line), language: lang, voice, pace: aiPace, pitch: voice === 'mine' ? 0 : aiPitch }) });
    if (!r.ok) throw new Error((await readError(r)) || 'Could not make the voice-over. Please try again.');
    const { audios } = await r.json() as { audios: Array<string | null> };
    const parts = await Promise.all(use.map(async (x, k) => {
      const b64 = audios?.[k]; if (!b64) return null;
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'audio/mpeg' });
      return { x, blob, buf: await ac().decodeAudioData(bytes.buffer.slice(0)) };
    }));
    // each clip long enough for its line (photos up to 15 s; a video keeps its own length)
    const fitted = list.map((c) => {
      const pt = parts.find((q) => q && q.x.clipId === c.id); if (!pt) return c;
      const need = Math.round((pt.buf.duration + XFADE + 0.15) * 10) / 10;
      if (c.kind !== 'image' || c.duration >= need) return c;
      const d = Math.min(15, need);
      return { ...c, duration: d, maxDuration: Math.max(c.maxDuration, d) };
    });
    const endPart = parts.find((q) => q && q.x.clipId === 'end');
    const endOn = endCard || Boolean(endPart);
    const endD = endPart ? Math.min(10, Math.max(endDur, Math.ceil(endPart.buf.duration + 0.8))) : endDur;
    const segs = buildTimeline(fitted, endOn, endD).segs;
    const name = (AI_VOICES.ads.concat(AI_VOICES.female, AI_VOICES.male).find(([k]) => k === voice) || ['', voice === 'mine' ? 'My voice' : 'AI'])[1];
    const pieces: VoiceClip[] = [];
    for (const pt of parts) {
      if (!pt) continue;
      const sg = pt.x.clipId === 'end' ? segs.find((g) => g.kind === 'end') : segs.find((g) => g.clip?.id === pt.x.clipId);
      if (!sg) continue;
      pieces.push({ id: uid(), buf: pt.buf, url: URL.createObjectURL(pt.blob), start: Math.round((sg.start + 0.25) * 10) / 10, vol: 1, label: `${DIRECTOR_TAG} · ${pt.x.scene} · ${name}`, wave: waveOf(pt.buf), sceneKey: pt.x.key, text: pt.x.line.trim() });
    }
    setClips(fitted);
    if (endOn !== endCard) setEndCard(endOn);
    if (endD !== endDur) setEndDur(endD);
    setVoices((l) => [...l.filter((v) => !v.label.startsWith(DIRECTOR_TAG)), ...pieces]);
    setSelVoice('new');
  };
  const remakeScenes = async () => {
    setMsg(''); setAiBusy('scenes');
    try { snap(); await voiceScenes(clips, scenes, mine ? 'mine' : aiVoice, aiLang); setMsg('Made the scene voice-over again: each line plays with its picture.'); }
    catch (e) { setMsg(e instanceof Error ? e.message : 'Could not make the voice-over.'); }
    setAiBusy('');
  };
  // the voice piece that says a scene's line (older pieces: found by the scene name in the label)
  const pieceOf = (x: Scene) => voices.find((v) => v.sceneKey === x.key) || voices.find((v) => !v.sceneKey && v.label.startsWith(`${DIRECTOR_TAG} · ${x.scene} · `));
  // Make the voice for one line again (after changing its words) and put it back at its place on the timeline
  const remakeLine = async (key: string) => {
    const x = scenes.find((q) => q.key === key); if (!x) return;
    const line = x.line.trim();
    if (!line) { setMsg('Type the words for this line first.'); return; }
    const voice = mine ? 'mine' : aiVoice;
    setMsg(''); setAiBusy(`line:${key}`);
    try {
      const r = await fetch(`${API_BASE}/ads/voiceover-scenes`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ lines: [line], language: aiLang, voice, pace: aiPace, pitch: voice === 'mine' ? 0 : aiPitch }) });
      if (!r.ok) throw new Error((await readError(r)) || 'Could not make this line. Please try again.');
      const b64 = ((await r.json()) as { audios: Array<string | null> }).audios?.[0];
      if (!b64) throw new Error('Could not make this line. Please try again.');
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const buf = await ac().decodeAudioData(bytes.buffer.slice(0));
      snap();
      const old = pieceOf(x);
      // its picture is made longer when the new words need more time (later pieces move along with it)
      let nextClips = clips, nextEnd = endDur, shiftAfter = Infinity, shift = 0;
      const segsNow = buildTimeline(clips, endCard, endDur).segs;
      const sg = x.clipId === 'end' ? segsNow.find((g) => g.kind === 'end') : segsNow.find((g) => g.clip?.id === x.clipId);
      if (!sg) throw new Error(x.clipId === 'end' ? 'Turn on the contact card first (Camera & ending).' : 'The clip for this line was removed.');
      const at = old ? old.start : Math.round((sg.start + 0.25) * 10) / 10;
      const need = Math.round((at - sg.start + buf.duration + XFADE * 0.5) * 10) / 10;
      if (x.clipId === 'end') { if (need > endDur) nextEnd = Math.min(10, Math.ceil(need)); }
      else {
        const c = clips.find((q) => q.id === x.clipId);
        if (c && c.kind === 'image' && c.duration < need) {
          const d = Math.min(15, need); shift = d - c.duration; shiftAfter = sg.start + c.duration - XFADE;
          nextClips = clips.map((q) => (q.id === c.id ? { ...q, duration: d, maxDuration: Math.max(q.maxDuration, d) } : q));
        }
      }
      const name = (AI_VOICES.ads.concat(AI_VOICES.female, AI_VOICES.male).find(([k]) => k === voice) || ['', voice === 'mine' ? 'My voice' : 'AI'])[1];
      const piece: VoiceClip = { id: old?.id || uid(), buf, url: URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' })), start: at, vol: old?.vol ?? 1, label: `${DIRECTOR_TAG} · ${x.scene} · ${name}`, wave: waveOf(buf), sceneKey: x.key, text: line };
      if (nextClips !== clips) setClips(nextClips);
      if (nextEnd !== endDur) setEndDur(nextEnd);
      setVoices((l) => [...l.filter((v) => v !== old).map((v) => (shift && v.start >= shiftAfter ? { ...v, start: Math.round((v.start + shift) * 10) / 10 } : v)), piece]);
      setMsg(`Made the voice for "${x.scene}" again${shift ? ` (its picture is now ${Math.round(shift * 10) / 10}s longer for the new words)` : ''}. Play it to check.`);
      // hear it straight away
      sampleRef.current?.pause(); const a = new Audio(piece.url); sampleRef.current = a; a.play().catch(() => {});
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not make this line.'); }
    setAiBusy('');
  };
  const playLine = (x: Scene) => { const v = pieceOf(x); if (!v) return; sampleRef.current?.pause(); const a = new Audio(v.url); sampleRef.current = a; a.play().catch(() => {}); };
  const setSceneLine = (key: string, line: string) => setScenes((l) => {
    const n = l.map((x) => (x.key === key ? { ...x, line } : x));
    setScript(n.map((x) => x.line.trim()).filter(Boolean).join(' ').slice(0, SCRIPT_MAX)); setScriptBefore('');
    return n;
  });
  // AI Director, last step: the voice-over - scene by scene, or one piece when there are no scene lines.
  const directorVoice = async (next: Clip[], sc: Scene[], sceneMode: boolean, voice: string, lang: string, text: string, done: string) => {
    setAiBusy('director-voice');
    if (sceneMode) {
      try { await voiceScenes(next, sc, voice, lang); setMsg(`${done} The scene script is in Voice-over - change any line and press "Make the scene voice-over again".`); }
      catch (e) { setMsg(`${done} The voice-over could not be made (${e instanceof Error ? e.message : 'please try again'}) - the scene script is in Voice-over; press "Make the scene voice-over again".`); }
      return;
    }
      const vr = await fetch(`${API_BASE}/ads/voiceover`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ text, language: lang, voice, pace: aiPace, pitch: 0 }) });
      if (!vr.ok) { setMsg(`${done} The voice-over could not be made (${(await readError(vr)) || 'please try again'}) - the script is in Voice-over; press "Make AI voice".`); }
      else {
        const blob = await vr.blob();
        const buf = await ac().decodeAudioData(await blob.arrayBuffer());
        const name = (AI_VOICES.female.concat(AI_VOICES.male).find(([k]) => k === voice) || ['', 'AI'])[1];
        const id = uid();
        setVoices((l) => [...l.filter((v) => !v.label.startsWith(DIRECTOR_TAG)), { id, buf, url: URL.createObjectURL(blob), start: 0.5, vol: 1, label: `${DIRECTOR_TAG} voice · ${name}`, wave: waveOf(buf) }]);
        setSelVoice('new');
        // make the photos a little longer if the voice runs past the end
        let need = 0.5 + buf.duration + 0.4 - buildTimeline(next, endCard, endDur).total;
        if (need > 0.05) {
          const durs = next.map((c) => c.duration);
          for (let round = 0; round < 20 && need > 0.05; round++) {
            const open = next.map((_, k) => k).filter((k) => next[k].kind === 'image' && durs[k] < 11.95);
            if (!open.length) break;
            const per = need / open.length;
            for (const k of open) { const add = Math.min(per, 12 - durs[k]); durs[k] += add; need -= add; }
          }
          setClips(next.map((c, k) => (c.kind === 'image' ? { ...c, duration: Math.round(durs[k] * 10) / 10, maxDuration: Math.max(c.maxDuration, Math.round(durs[k] * 10) / 10) } : c)));
        }
        setMsg(done);
      }
  };
  const finishDirector = async (sceneMode: boolean) => {
    setDirStep(5); await new Promise((res) => setTimeout(res, 350));
    setDirOpen(false); setSheet(null); setDirStep(0); setDirPending(null);
    if (sceneMode) setOpenSec('voice');
  };
  // "Make the voice-over" after the builder checked the script (uses the clips, lines, voice and language as they are now)
  const approveDirectorScript = async () => {
    if (!dirPending) return;
    setMsg('');
    try {
      const text = dirPending.sceneMode ? scenes.map((x) => x.line.trim()).filter(Boolean).join(' ') : script.trim();
      if (!text) { setMsg('Type the script first.'); return; }
      await directorVoice(clips, scenes, dirPending.sceneMode, mine ? 'mine' : aiVoice, aiLang, text, dirPending.done);
      await finishDirector(dirPending.sceneMode);
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not make the voice-over.'); }
    setAiBusy('');
  };
  // AI Director: send small pictures of the clips + the details; Claude sends back the plan
  // (order, time and camera move per clip, text, colours, music, script, voice), applied here.
  const runDirector = async (fresh = false) => {
    // already planned: keep this video and script, go straight to the voice-over (steps 1-3 done)
    const sceneMade = scenes.some((x) => x.line.trim());
    // newly ticked project photos / brochure pictures: add them and plan the video again with them
    const picked = !!projId && (projPick.length > 0 || broPick.length > 0);
    if (dirMade && !fresh && !picked && clips.length && (sceneMade || script.trim())) {
      setMsg(''); setDirStep(4); setDirMin(false);
      const done = 'AI Director: your video and script are already made, so they were kept (press "Make a new video & script" for new ones).';
      if (dirReview || mine) { setDirPending({ sceneMode: sceneMade, done }); return; }
      setAiBusy('director-voice');
      try {
        const text = sceneMade ? scenes.map((x) => x.line.trim()).filter(Boolean).join(' ') : script.trim();
        await directorVoice(clips, scenes, sceneMade, aiVoice, aiLang, text, done);
        await finishDirector(sceneMade);
      } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not make the voice-over.'); setDirStep(0); }
      setAiBusy('');
      return;
    }
    let list = clips;
    if (picked) list = await addProjectMedia(); // adds them after any clips already there
    if (!list.length) { setMsg(projId ? 'Tick the project photos to use, or add your own photos or video clips.' : 'Choose your project above, or add your project photos or video clips first.'); return; }
    setMsg(''); setAiBusy('director'); setDirStep(1); setDirPending(null);
    const pause = () => new Promise((res) => setTimeout(res, 350)); // so each step can be seen
    try {
      let shots = list.map((c) => ({ kind: c.kind, name: c.name, seconds: c.kind === 'video' ? c.maxDuration : c.duration, image: frameOf(c.el, 512) }));
      if (JSON.stringify(shots).length > 1500000) shots = shots.map((x, k) => ({ ...x, image: frameOf(list[k].el, 320) })); // stay under the upload limit
      if (shots.some((x) => !x.image)) throw new Error('Could not read one of the clips. Please remove it and try again.');
      const others = voices.filter((v) => !v.bg && !v.label.startsWith(DIRECTOR_TAG));
      const tracks = [...AD_TRACKS.map((t) => ({ id: t.id, title: t.title, mood: t.mood })), ...uploaded.map((t) => ({ id: `up:${t.id}`, title: t.title, mood: t.mood || 'Uploaded' }))];
      const r = await fetch(`${API_BASE}/ads/video-director`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ clips: shots, projectId: projId || undefined, useBrochure, referenceId: refId || undefined, title, company, offer, moreOffers, phone, notes: dirNotes, language: aiLang, pace: aiPace, seconds: dirLen, format, endCard, endDur, hasVoice: others.length > 0, tracks }) });
      if (!r.ok) throw new Error((await readError(r)) || 'The AI Director could not plan the video. Please try again.');
      const p = await r.json() as { clips: Array<{ clip: number; seconds: number; move: string; transition?: string; scene?: string; line?: string }>; textIn?: string; textLoop?: string; textOut?: string; textPosition?: string; cameraSpeed?: string; usedReference?: string; usedStyle?: boolean; endLine?: string; title: string; offer: string; moreOffers: string[]; theme: string; offerStyle: string; music: string; script: string; voiceGender: 'female' | 'male'; voice: string; note: string; language: string };
      const next = (p.clips || []).map((x): Clip | null => {
        const c = list[x.clip]; if (!c) return null;
        const trans = TRANSITIONS.some(([k]) => k === x.transition) ? x.transition : undefined;
        return c.kind === 'image' ? { ...c, duration: x.seconds, maxDuration: Math.max(c.maxDuration, x.seconds), move: x.move, trans } : { ...c, duration: Math.max(1, Math.min(c.maxDuration, x.seconds)), trans };
      }).filter((c): c is Clip => !!c);
      if (!next.length) throw new Error('The AI Director could not plan the video. Please try again.');
      // floor plans / amenity pictures the builder picked from the brochure always stay in, even if the AI left one out
      const planned = next.length;
      next.push(...list.filter((c) => / - (Floor plan|Site plan|Amenity) · /.test(c.name) && !next.some((x) => x.id === c.id)).map((c): Clip => ({ ...c, duration: 3, move: /plan · /.test(c.name) ? 'still' : 'look' })));
      // the scene script: each clip's line, then the closing line on the contact card
      const sc: Scene[] = (p.clips || []).filter((x) => list[x.clip]).map((x, k) => ({ key: uid(), clipId: next[k].id, scene: x.scene || `Clip ${k + 1}`, line: x.line || '' }));
      next.slice(planned).forEach((c) => sc.push({ key: uid(), clipId: c.id, scene: (c.name.match(/(Floor plan|Site plan|Amenity) · .*$/)?.[0] || c.name).replace(/\.\w+$/, ''), line: '' }));
      if (p.endLine) sc.push({ key: uid(), clipId: 'end', scene: 'End card', line: p.endLine });
      snap();
      const left = list.length - next.length;
      // 1. the video: clip order, time and camera move, text on the video, colours
      setClips(next); setAllMove('mixed'); setSel(null); setHead(0);
      if (p.title) setTitle(p.title);
      if (p.offer) setOffer(p.offer);
      if (p.moreOffers?.length) setMoreOffers(p.moreOffers);
      if (COLOURS[p.theme]) setTheme(p.theme);
      if (OFFER_STYLES.some(([k]) => k === p.offerStyle)) setOfferStyle(p.offerStyle);
      // effects: text animation and place, camera speed, changes between clips (the contact card uses the most common one)
      if (p.textIn && FX_IN.some(([k]) => k === p.textIn)) setOfferIn(p.textIn);
      if (p.textLoop && FX_LOOP.some(([k]) => k === p.textLoop)) setOfferLoop(p.textLoop);
      if (p.textOut && FX_OUT.some(([k]) => k === p.textOut)) setOfferOut(p.textOut);
      if (p.textPosition === 'top' || p.textPosition === 'bottom') setOfferPos(p.textPosition);
      if (p.cameraSpeed) setCamSpeed(p.cameraSpeed === 'slow' ? 0.6 : p.cameraSpeed === 'fast' ? 1.5 : 1);
      { const n: Record<string, number> = {}; next.slice(1).forEach((c) => { if (c.trans) n[c.trans] = (n[c.trans] || 0) + 1; }); const top = Object.keys(n).sort((a, b) => n[b] - n[a])[0]; setAllTrans(top || 'fade'); }
      setDirStep(2); await pause();
      // 2. the script, written from the photos in the chosen language
      const fromScenes = sc.map((x) => x.line.trim()).filter(Boolean).join(' ');
      if (fromScenes || p.script) { setScript((fromScenes || p.script).slice(0, SCRIPT_MAX)); setScriptBefore(''); }
      setScenes(sc.some((x) => x.line) ? sc : []);
      setDirMade(true);
      if (p.language) setAiLang(p.language);
      setDirStep(3); await pause();
      // 3. background music
      if (p.music) setMusicId(p.music);
      setDirStep(4); await pause();
      setAiGender(p.voiceGender); setAiVoice(p.voice);
      const done = `AI Director: ${p.note || 'your ad is ready.'}${p.usedReference ? ` Style matched from "${p.usedReference}"${p.usedStyle ? ' - its banner style, colours, text animation, effects and camera speed, with your own offer and details' : ''}.` : ''}${left > 0 ? ` (${left} clip${left === 1 ? '' : 's'} left out - Undo brings them back.)` : ''} Play it, then change anything you like.`;
      const sceneMode = sc.some((x) => x.line);
      if (others.length || !p.script) {
        setMsg(`${done}${others.length ? ' Your video already has a voice-over, so the new script is in Voice-over - press "Make AI voice" to use it.' : ''}`);
      } else if (dirReview) {
        // wait for the builder to check / change the script, then "Make the voice-over"
        setDirPending({ sceneMode, done });
        setMsg('');
        setAiBusy('');
        return;
      } else {
        await directorVoice(next, sc, sceneMode, p.voice, p.language || aiLang, p.script, done);
      }
      await finishDirector(sceneMode);
    } catch (e) { setMsg(e instanceof Error ? e.message : 'The AI Director could not plan the video.'); setDirStep(0); }
    setAiBusy('');
  };
  const writeShortScript = () => {
    const budget = Math.max(30, Math.floor((total - 0.8) * CHARS_PER_SEC * aiPace));
    const name = title.trim(), by = company.trim(), off = offer.trim(), digits = phone.replace(/\D/g, '');
    const lines: Array<[number, string]> = []; // [order, text] picked by priority
    const pick = (order: number, text: string) => { const used = lines.reduce((a, [, t]) => a + t.length + 1, 0); if (text && used + text.length <= budget) lines.push([order, text]); };
    pick(9, digits ? `Call ${digits.split('').join(' ')}.` : 'Book your site visit today.');
    pick(0, name ? `${name}${by ? ` by ${by}` : ''}.` : by ? `${by} presents your dream home.` : digits ? 'Your dream home.' : 'Your dream home is ready.');
    pick(2, off ? `${off}.` : '');
    moreOffers.map((x) => x.trim()).filter(Boolean).forEach((x, k) => pick(3 + k, `${x}.`));
    pick(1, 'Great location, quality homes.');
    if (digits) pick(8, 'Visit today.');
    if (!lines.length) { setMsg('This video is very short. Add photos to make room for a voice-over.'); return; }
    setScript(lines.sort((a, b) => a[0] - b[0]).map(([, t]) => t).join(' ')); setScriptBefore('');
  };

  // Save the finished video to the builder's account, for "My AD videos" in Ad Campaigns
  const saveToCampaigns = async () => {
    if (!result || adSave) return;
    setMsg(''); setAdSave({ pct: 0, stage: 'Getting ready' });
    try {
      const blob = await fetch(result.url).then((r) => r.blob());
      const name = (title.trim() || 'AD video').replace(/[^\w\s-]+/g, '').trim().slice(0, 50) || 'AD video';
      const file = new File([blob], `${name}.${result.ext}`, { type: result.ext === 'mp4' ? 'video/mp4' : 'video/webm' });
      const up = await uploadAdFile(file, (pct, stage) => setAdSave({ pct, stage: stage === 'Compressing' ? 'Making it smaller' : 'Uploading' }));
      const first = clips[0]?.el; const thumb = first ? frameOf(first, 240) : '';
      const r = await fetch(`${API_BASE}/ads/my-videos`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ url: up.url, title: title.trim() || 'AD video', seconds: Math.round(total * 10) / 10, thumb }) });
      if (!r.ok) throw new Error((await readError(r)) || 'Could not save the video. Please try again.');
      setResultSaved(true);
      setMsg('Saved to Ad Campaigns. To use it: Posted Properties -> Promote on your project -> Video -> pick it under "My AD videos" (also under Change banner / video of a campaign).');
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not save the video. Please try again.'); }
    setAdSave(null);
  };
  // Download the finished video to the device — charged like banners/brochures:
  // free once per plan period for subscribers, else to the HomeFeet balance, or
  // paid upfront for builders with no plan. Saving to Ad Campaigns stays free.
  const [vidBusy, setVidBusy] = useState(false);
  const downloadVideo = async () => {
    if (!result || vidBusy) return;
    setMsg(''); setVidBusy(true);
    try {
      const ok = await authorizeCreativeDownload('video', { onNote: setMsg });
      if (ok) {
        const name = (title.trim() || 'AD video').replace(/[^\w\s-]+/g, '').trim().slice(0, 50) || 'homefeet-ad';
        const a = document.createElement('a');
        a.href = result.url; a.download = `${name}.${result.ext}`;
        document.body.appendChild(a); a.click(); a.remove();
      }
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not start the download. Please try again.'); }
    finally { setVidBusy(false); }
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
        const src = (s.clip?.trimStart || 0) + local;
        if (active && live) {
          if (v.paused) { v.currentTime = Math.min(src, v.duration || src); v.play().catch(() => {}); }
          else if (Math.abs(v.currentTime - src) > 0.4) v.currentTime = src;
        } else if (!v.paused) v.pause();
        else if (active && !live && Math.abs(v.currentTime - src) > 0.05) { v.onseeked = () => { v.onseeked = null; drawAt(t, false); }; v.currentTime = Math.min(src, v.duration || src); }
      }
      if (!active) continue;
      ctx.save();
      const cw = cv.width, ch = cv.height;
      const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
      // the clip after this one is coming in with a slide / whip: push this one out to the left
      const nx = list[s.index + 1], nl = nx ? t - nx.start : -1;
      if (nx && nl >= 0 && nl < XFADE) { const nt = nx.clip?.trans || allTrans; if (nt === 'slide' || nt === 'whip') ctx.translate(-easeOut(nl / XFADE) * cw, 0); else if (nt === 'up') ctx.translate(0, -easeOut(nl / XFADE) * ch); }
      // this clip coming in
      const trQ = s.index > 0 && local < XFADE ? local / XFADE : 1;
      const tr = trQ < 1 ? (s.clip?.trans || allTrans) : '';
      if (tr === 'cut' || tr === 'flash') ctx.globalAlpha = trQ >= 0.5 ? 1 : 0;
      else if (tr === 'slide') ctx.translate((1 - easeOut(trQ)) * cw, 0);
      else if (tr === 'whip') { ctx.translate((1 - easeOut(trQ)) * cw, 0); ctx.filter = `blur(${Math.round((1 - trQ) * cw * 0.025)}px)`; }
      else if (tr === 'zoom') { const z = 1.4 - 0.4 * easeOut(trQ); ctx.globalAlpha = Math.min(1, trQ * 1.7); ctx.translate(cw / 2, ch / 2); ctx.scale(z, z); ctx.translate(-cw / 2, -ch / 2); }
      else if (tr === 'up') ctx.translate(0, (1 - easeOut(trQ)) * ch);
      else if (tr === 'wipe') { ctx.beginPath(); ctx.rect(0, 0, cw * easeOut(trQ), ch); ctx.clip(); }
      else if (tr === 'circle') { ctx.beginPath(); ctx.arc(cw / 2, ch / 2, Math.hypot(cw, ch) * 0.5 * easeOut(trQ), 0, Math.PI * 2); ctx.clip(); }
      else if (tr === 'doors') { const e2 = easeOut(trQ); ctx.beginPath(); ctx.rect((cw / 2) * (1 - e2), 0, cw * e2, ch); ctx.clip(); }
      else if (tr === 'spin') { const e2 = easeOut(trQ); ctx.globalAlpha = Math.min(1, trQ * 2); ctx.translate(cw / 2, ch / 2); ctx.rotate(-(1 - e2) * 0.6); ctx.scale(0.45 + 0.55 * e2, 0.45 + 0.55 * e2); ctx.translate(-cw / 2, -ch / 2); }
      else if (tr === 'blur') { ctx.globalAlpha = trQ; ctx.filter = `blur(${Math.round((1 - trQ) * cw * 0.02)}px)`; }
      else if (tr === 'glitch') { ctx.globalAlpha = trQ < 0.25 ? 0 : Math.floor(trQ * 14) % 3 === 1 ? 0.35 : 1; ctx.translate(Math.sin(trQ * 83) * cw * 0.05 * (1 - trQ), 0); }
      else if (tr) ctx.globalAlpha = trQ;
      if (s.kind === 'end') { drawEndCard(ctx, cw, ch, o); endShown = true; (o.texts || []).forEach((it) => { if (it.onCard && it.text.trim()) drawOfferFx(ctx, cw, ch, cardTextOverlay(o, it), Math.max(0, local), s.duration, !live); }); }
      else if (s.clip) {
        const p = local / s.duration;
        if (s.kind === 'image') drawPhoto(ctx, s.clip, cw, ch, camAt(s.clip.move || 'auto', p, s.index, camSpeed), p, o.pal.c1);
        else drawCover(ctx, s.clip.el, cw, ch, 1, 0, 0);
        if (look !== 'none') { ctx.filter = 'none'; drawLook(ctx, look, cw, ch); }
      }
      if (tr === 'flash') { ctx.filter = 'none'; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1 - Math.abs(2 * trQ - 1); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch); }
      if (tr === 'leak') { ctx.filter = 'none'; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = Math.sin(trQ * Math.PI) * 0.85; ctx.globalCompositeOperation = 'screen'; const g = ctx.createRadialGradient(cw * 0.7, ch * 0.3, 0, cw * 0.7, ch * 0.3, Math.max(cw, ch) * 0.8); g.addColorStop(0, 'rgba(255,230,180,1)'); g.addColorStop(0.4, 'rgba(255,140,60,.8)'); g.addColorStop(1, 'rgba(255,80,40,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch); ctx.globalCompositeOperation = 'source-over'; }
      if (tr === 'glitch' && trQ > 0.2) { ctx.filter = 'none'; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 0.5 * (1 - trQ); ctx.globalCompositeOperation = 'screen'; for (let b = 0; b < 5; b++) { const r = Math.sin(Math.floor(trQ * 20) * 13.7 + b * 7.3) * 0.5 + 0.5; ctx.fillStyle = b % 2 ? '#00ffff' : '#ff00ff'; ctx.fillRect(0, r * ch, cw, ch * 0.02 + r * ch * 0.04); } ctx.globalCompositeOperation = 'source-over'; }
      ctx.restore();
    }
    if (fxExtras.length || (look === 'cinema' && !endShown)) {
      // each effect's window: tied to a track (offer / a text) it follows that track's time, else its own from/for
      const effTimes: Record<string, { from: number; till: number }> = {};
      for (const k of fxExtras) {
        const tgt = fxTarget[k];
        if (tgt === 'offer') effTimes[k] = { from: Math.max(0, offerFrom), till: offerTill };
        else if (tgt && tgt.startsWith('text:')) { const it = texts.find((x) => x.id === tgt.slice(5)); if (it) effTimes[k] = { from: it.from, till: it.till }; }
        else if (fxTimes[k]) effTimes[k] = fxTimes[k];
      }
      drawExtras(ctx, cv.width, cv.height, t, fxExtras, look === 'cinema' && !endShown, effTimes);
    }
    const endSeg = list.find((s) => s.kind === 'end');
    if (!endShown || (endSeg && t - endSeg.start < XFADE)) drawOverlays(ctx, cv.width, cv.height, o, t, endSeg ? endSeg.start : list[list.length - 1].start + list[list.length - 1].duration, !live);
  };

  // Still preview: a moment in; the offer is shown in place without effects.
  useEffect(() => { if (!playing && !exporting) drawAt(Math.min(head, total), false); });

  // Plays the video from the start (preview) or records it (export).
  const run = async (record: boolean, from = 0) => {
    if (from >= total - 0.05) from = 0;
    if (!segs.length) { setMsg('Add at least one photo or video clip.'); return; }
    stopPreview(); setMsg(''); setResult(null); setResultSaved(false);
    const ctx = ac();
    const music = await loadMusic(musicId);
    const dest = record ? ctx.createMediaStreamDestination() : null;
    const outs: AudioNode[] = [ctx.destination, ...(dest ? [dest] : [])];
    const now = ctx.currentTime + 0.15;
    const sources: AudioScheduledSourceNode[] = [];
    const left = total - from; // seconds still to play
    // voice pieces still to come, in this run's time (0 = now)
    const all = voices.map((v) => ({ v, at: v.start - from, end: v.start + v.buf.duration - from })).filter((x) => x.end > 0 && x.at < left);
    const vlist = all.filter((x) => !x.v.bg); // voice-overs
    const blist = all.filter((x) => x.v.bg); // sounds moved to the music row
    if (music || blist.length) {
      const g = ctx.createGain();
      // with a voice-over and "same level" on: the music stays at the voice level all through (no rise where no one speaks)
      const steady = steadyMusic && duck < 1 && voices.some((v) => !v.bg);
      const level = steady ? musicVol * duck : musicVol;
      g.gain.setValueAtTime(level, now);
      // music gets quieter while a voice plays (merged when pieces are close)
      if (duck < 1 && !steady) {
        const spans: Array<[number, number]> = [];
        vlist.map((x) => [Math.max(0, x.at), Math.min(left, x.end)] as [number, number]).sort((a, b) => a[0] - b[0])
          .forEach(([a, b]) => { const last = spans[spans.length - 1]; if (last && a - last[1] < 0.8) last[1] = Math.max(last[1], b); else spans.push([a, b]); });
        spans.forEach(([a, b]) => {
          g.gain.setValueAtTime(a > 0.3 ? musicVol : musicVol * duck, now + Math.max(0, a - 0.3)); g.gain.linearRampToValueAtTime(musicVol * duck, now + a);
          g.gain.setValueAtTime(musicVol * duck, now + b); g.gain.linearRampToValueAtTime(musicVol, now + b + 0.5);
        });
      }
      g.gain.setValueAtTime(level, now + Math.max(0, left - 1.5));
      g.gain.linearRampToValueAtTime(0.0001, now + left);
      outs.forEach((o) => g.connect(o));
      if (music) {
        const src = ctx.createBufferSource(); src.buffer = music; src.loop = true;
        src.connect(g);
        src.start(now, from % music.duration); src.stop(now + left + 0.1); sources.push(src);
      }
      blist.forEach(({ v, at }) => {
        const src = ctx.createBufferSource(); src.buffer = v.buf;
        const pg = ctx.createGain(); pg.gain.value = v.vol;
        src.connect(pg); pg.connect(g);
        const offset = Math.max(0, -at);
        src.start(now + Math.max(0, at), offset, Math.max(0.1, Math.min(v.buf.duration - offset, left - Math.max(0, at)))); sources.push(src);
      });
    }
    // voice clean-up: cut low rumble and hiss, then even out loud / quiet words
    let voiceIn: AudioNode | null = null;
    if (vlist.length && voiceClean) {
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 90;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 9000;
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -26; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
      const make = ctx.createGain(); make.gain.value = 1.4;
      hp.connect(lp); lp.connect(comp); comp.connect(make); outs.forEach((o) => make.connect(o));
      voiceIn = hp;
    }
    vlist.forEach(({ v, at }) => {
      const src = ctx.createBufferSource(); src.buffer = v.buf;
      const g = ctx.createGain(); g.gain.value = v.vol;
      src.connect(g);
      if (voiceIn) g.connect(voiceIn); else outs.forEach((o) => g.connect(o));
      const offset = Math.max(0, -at);
      src.start(now + Math.max(0, at), offset, Math.max(0.1, Math.min(v.buf.duration - offset, left - Math.max(0, at)))); sources.push(src);
    });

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
    let raf = 0; let stopped = false; let lastT = from;
    const finish = () => {
      if (stopped) return; stopped = true;
      if (!record) { const h = lastT >= total - 0.05 ? 0 : lastT; setHead(h); onPlayTick.current?.(h, false); }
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
      const t = from + Math.max(0, (performance.now() - t0) / 1000);
      lastT = Math.min(t, total);
      drawAt(lastT, true);
      if (!record) onPlayTick.current?.(lastT, true);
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
  useEffect(() => {
    if (!tlRef.current) return;
    const el = tlRef.current;
    const ro = new ResizeObserver(() => setTlW(el.clientWidth));
    ro.observe(el); setTlW(el.clientWidth);
    const wheel = (e: WheelEvent) => { if (!isMobile && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); el.scrollLeft += e.deltaY; } };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('wheel', wheel); };
  }, [isMobile]);
  useEffect(() => {
    const el = tlRef.current;
    if (!el || playing) return;
    if (isMobile) { if (Math.abs(el.scrollLeft - head * pps) > 1) el.scrollLeft = head * pps; return; }
    const x = 20 + head * pps; // desktop: keep the playhead in view
    if (x < el.scrollLeft + 10 || x > el.scrollLeft + el.clientWidth - 30) el.scrollLeft = Math.max(0, x - 60);
  }, [head, pps, isMobile, tlW, playing]);
  useEffect(() => { if (head > total) setHead(total); }, [total, head]);
  useEffect(() => {
    if (userZoom.current) return;
    setPps(isMobile ? 40 : Math.max(10, Math.min(140, Math.floor((tlW - 60) / Math.max(1, total)))));
  }, [isMobile, tlW, total]);
  const onTlScroll = () => {
    if (!isMobile || playing || exporting) return;
    cancelAnimationFrame(scrollRaf.current);
    scrollRaf.current = requestAnimationFrame(() => { const el = tlRef.current; if (el) setHead(Math.max(0, Math.min(total, Math.round((el.scrollLeft / pps) * 10) / 10))); });
  };
  const voiceLong = voices.some((v) => !v.bg && v.start + v.buf.duration > total + 0.05);
  const box = 'rounded-lg border border-slate-200 bg-white p-4 shadow-sm';
  const label = 'mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500';
  const input = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30';
  const opt = (on: boolean) => `min-w-0 rounded-lg border px-1.5 py-1.5 text-center text-xs font-semibold leading-tight ${on ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-teal-400'}`;
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-xs font-semibold ${on ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-teal-400'}`;

  // ---- phone editor (timeline + toolbar + bottom sheets) ----
  const fitBtn = 'flex flex-col items-start gap-0.5 rounded-lg border border-teal-300 bg-white px-2.5 py-2 text-left text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50';
  const fitPanel = (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
      <p><b>Fit the voice to the video:</b> the voice-over ends at {fmtTime(Math.ceil(voiceEnd))} but the video is {fmtTime(total)}. Pick one:</p>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        <button type="button" onClick={fitVideo} disabled={busy || !clips.length} className={fitBtn}>Make the video longer<span className="font-normal text-slate-500">(photos up to 12s, more of each clip)</span></button>
        <button type="button" onClick={repeatClips} disabled={busy || !clips.length} className={fitBtn}>Repeat my clips<span className="font-normal text-slate-500">(play them again)</span></button>
        <button type="button" onClick={() => { writeShortScript(); setSelVoice(voices.find((v) => v.start + v.buf.duration > total + 0.05)?.id || 'new'); }} disabled={busy} className={fitBtn}>Write a shorter script<span className="font-normal text-slate-500">(then make the voice again)</span></button>
        <button type="button" onClick={cutVoiceToVideo} disabled={busy} className={fitBtn}>Cut the voice at the end<span className="font-normal text-slate-500">(the rest is not heard)</span></button>
      </div>
    </div>
  );
  // the scene script as a table: scene name and its voice-over line (editable)
  const sceneRows = (
      <table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500"><th className="w-1/3 pb-1 pr-2 font-bold">Scene</th><th className="pb-1 font-bold">Voice-over</th></tr></thead>
        <tbody>{scenes.map((x) => {
          const gone = x.clipId !== 'end' && !clips.some((c) => c.id === x.clipId);
          return <tr key={x.key} className="border-t border-fuchsia-100 align-top"><td className={`py-1.5 pr-2 text-xs font-semibold ${gone ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{x.scene}{gone && <span className="block font-normal no-underline">clip removed</span>}</td>
            <td className="py-1"><textarea value={x.line} onChange={(e) => setSceneLine(x.key, e.target.value.slice(0, 300))} rows={2} aria-label={`Voice-over for ${x.scene}`} className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs" />
              {!dirPending && !gone && (() => { const v = pieceOf(x); const changed = !!v && v.text !== undefined && v.text !== x.line.trim(); return (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                  {v && <button type="button" onClick={() => playLine(x)} aria-label={`Play the voice for ${x.scene}`} className="inline-flex items-center gap-1 font-semibold text-teal-700"><Play className="h-3 w-3" /> Play</button>}
                  <button type="button" onClick={() => remakeLine(x.key)} disabled={!!aiBusy || !x.line.trim() || (mine && !myVoice)} aria-label={`Make the voice for ${x.scene} again`} className={`inline-flex items-center gap-1 font-bold disabled:opacity-40 ${changed ? 'rounded bg-fuchsia-600 px-2 py-0.5 text-white' : 'text-fuchsia-700'}`}>{aiBusy === `line:${x.key}` ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Mic className="h-3 w-3" />} {v ? 'Remake this line' : 'Make voice for this line'}</button>
                  {changed && <span className="text-fuchsia-700">Words changed - remake to hear them</span>}
                </div>); })()}</td></tr>;
        })}</tbody></table>
  );
  const settingsPanel = (
        <fieldset disabled={playing || exporting} className="space-y-2.5 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-y-auto lg:overscroll-contain lg:pr-1.5">
          <Section title="Logos" summary={logos.length ? logos.map((l) => (l.kind === 'company' ? 'Company logo' : 'Project logo')).join(' · ') : 'No logo added'} {...sec('logos')}>
            {projects && projects.length > 0 && (
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs text-slate-600"><span className="shrink-0 font-semibold">Your project</span>
                  <select value={projId} onChange={(e) => { if (clips.length) { setProjId(e.target.value); setLogoFinds(null); const p = projects.find((x) => x.id === e.target.value); if (p) useSavedLogos(p); } else chooseProject(e.target.value); }} className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs">
                    <option value="">- choose -</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.brochure ? ' (with brochure)' : ''}</option>)}
                  </select>
                </label>
                {logoFinder}
              </div>
            )}
            <p className="text-xs text-slate-500">Add your company logo and your project logo. Drag them on the picture to place them anywhere, or use a corner button.</p>
            {([['company', 'Company logo'], ['project', 'Project logo']] as const).map(([kind, name]) => {
              const l = logoOf(kind);
              return (
                <div key={kind} className="space-y-2 border-t border-slate-100 pt-3 first:border-t-0 first:pt-0">
                  <div className="flex flex-wrap items-center gap-3">
                    {l ? <img src={l.url} alt={name} className="h-12 w-12 rounded border border-slate-200 object-contain" /> : <div className="flex h-12 w-12 items-center justify-center rounded border border-dashed border-slate-300 text-[10px] text-slate-400">{kind === 'company' ? 'Company' : 'Project'}</div>}
                    <span className="text-sm font-semibold text-slate-800">{name}</span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Upload className="h-4 w-4" /> {l ? 'Change' : 'Upload'}<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { setLogoFile(kind, e.target.files?.[0]); e.target.value = ''; }} /></label>
                    {l && <button type="button" onClick={() => removeLogo(kind)} className="text-sm font-semibold text-red-600">Remove this logo</button>}
                  </div>
                  {l && (
                    <>
                      <div className="grid grid-cols-5 gap-1.5">
                        {([['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']] as const).map(([k, lab]) => <button key={k} type="button" onClick={() => updateLogo(kind, cornerXY(l, k, W, H))} className={opt(false)}>{lab}</button>)}
                        <button type="button" onClick={() => updateLogo(kind, { x: 0.5, y: 0.5 })} className={opt(false)}>Centre</button>
                      </div>
                      <label className="flex items-center gap-2 text-sm text-slate-600">Size <input type="range" min={0.08} max={0.4} step={0.01} value={l.size} onChange={(e) => updateLogo(kind, { size: Number(e.target.value) })} className="flex-1 accent-teal-600" /></label>
                      <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={l.bg} onChange={(e) => updateLogo(kind, { bg: e.target.checked })} className="accent-teal-600" /> White box behind the logo</label>
                      {endCard && <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={l.onCard !== false} onChange={(e) => updateLogo(kind, { onCard: e.target.checked })} className="accent-teal-600" /> Also show on the contact card at the end</label>}
                      <div className="flex flex-wrap items-center gap-1.5 text-sm text-slate-600">Show from
                        <select value={l.from || 0} onChange={(e) => updateLogo(kind, { from: Number(e.target.value) })} aria-label={`${name} starts at`} className="rounded border border-slate-300 px-1 py-0.5 text-sm">{[0, 1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30].concat([0, 1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30].includes(l.from || 0) ? [] : [l.from || 0]).map((n) => <option key={n} value={n}>{n === 0 ? 'the start' : `${n}s`}</option>)}</select>
                        for
                        <select value={l.till || 0} onChange={(e) => updateLogo(kind, { till: Number(e.target.value) })} aria-label={`${name} shows for`} className="rounded border border-slate-300 px-1 py-0.5 text-sm">{[0, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30].concat([0, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30].includes(l.till || 0) ? [] : [l.till || 0]).map((n) => <option key={n} value={n}>{n === 0 ? 'till the end' : `${n}s`}</option>)}</select>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </Section>

          <Section title="Video size" summary={SIZES[format][2]} {...sec('size')}>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(SIZES) as Format[]).map((f) => {
                const [name, use] = SIZE_LABELS[f];
                return (
                  <button key={f} type="button" onClick={() => setFormat(f)} title={SIZES[f][2]} className={`rounded-lg border px-2 py-2 text-center ${format === f ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-teal-400'}`}>
                    <span className="block text-sm font-bold">{name}</span>
                    <span className={`block text-[11px] leading-tight ${format === f ? 'text-teal-50' : 'text-slate-500'}`}>{use}</span>
                  </button>
                );
              })}
            </div>
          </Section>

          <Section title="Text on the video" summary={[title, company, offer, phone].map((x) => x.trim()).filter(Boolean).join(' · ') || 'Project name, company, offer, phone'} {...sec('text')}>
            <label className="block"><span className={label}>Project name</span><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} className={input} placeholder="Golden Leaf, Kokapet" /></label>
            <div className="-mt-1 flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-teal-300 bg-teal-50 px-3 py-1.5 font-semibold text-teal-800 hover:bg-teal-100">
                <ImagePlus className="h-3.5 w-3.5" /> {logoOf('project') ? 'Change project logo' : 'Have a project logo? Add it'}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { setLogoFile('project', e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              <span className="text-[11px] text-slate-500">{logoOf('project') ? 'The logo is shown, so the name is not written on the video.' : title.trim() ? 'No project logo, so the name is written on the video.' : ''}</span>
            </div>
            <label className="block"><span className={label}>Company name</span><input value={company} onChange={(e) => setCompany(e.target.value)} maxLength={60} className={input} placeholder="APR Praveen's Group" /></label>
            <div className="-mt-1 flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-teal-300 bg-teal-50 px-3 py-1.5 font-semibold text-teal-800 hover:bg-teal-100">
                <ImagePlus className="h-3.5 w-3.5" /> {logoOf('company') ? 'Change company logo' : 'Have a company logo? Add it'}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { setLogoFile('company', e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              <span className="text-[11px] text-slate-500">{logoOf('company') ? 'The logo is shown, so the name is not written on the video.' : company.trim() ? 'No company logo, so "by ' + company.trim().slice(0, 30) + '" is written on the video.' : ''}</span>
            </div>
            <label className="block"><span className={label}>Main text (an offer, price or any message)</span><input value={offer} onChange={(e) => setOffer(e.target.value)} maxLength={80} className={input} placeholder="New Year Offer: Free car parking + ₹2 lakh off" /></label>
            {moreOffers.map((v, i) => (
              <div key={i} className="flex items-center gap-2">
                <input value={v} onChange={(e) => setMoreOffers((l) => l.map((x, k) => (k === i ? e.target.value : x)))} maxLength={80} className={input} placeholder={['2 BHK from ₹65 Lakh', '3 BHK from ₹95 Lakh', 'Zero stamp duty this month', 'Easy EMI from ₹35,000'][i] || 'Another line'} aria-label={`Text line ${i + 2}`} />
                <button type="button" onClick={() => setMoreOffers((l) => l.filter((_, k) => k !== i))} title="Remove this line" aria-label={`Remove line ${i + 2}`} className="shrink-0 rounded p-1.5 text-red-500 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
              </div>
            ))}
            {moreOffers.length < 4 && <button type="button" onClick={() => setMoreOffers((l) => [...l, ''])} className="text-xs font-bold text-teal-700 hover:underline">+ Add another line {moreOffers.length === 0 ? '(e.g. different prices)' : ''}</button>}
            {offer.trim() && (
              <div><span className={label}>Background</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" onClick={() => setOfferStyle('plain')} className={opt(offerStyle === 'plain')}>Plain text</button>
                  <button type="button" onClick={() => { if (offerStyle === 'plain') setOfferStyle('classic'); setOpenSec('design'); }} className={opt(offerStyle !== 'plain')}>With a design{offerStyle !== 'plain' ? ` · ${(OFFER_STYLES.find(([k]) => k === offerStyle) || OFFER_STYLES[1])[1]}` : ''}</button>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">{offerStyle === 'plain' ? 'Only the words, no box behind them. Animations in "Text animation & effects" still work.' : 'Pick the design and colours in "Colours & design".'}</p>
              </div>
            )}
            {moreOffers.some((x) => x.trim()) && (
              <div className="grid grid-cols-2 gap-1.5">
                {([['turns', 'One after another'], ['together', 'All together']] as const).map(([k, n]) => <button key={k} type="button" onClick={() => setOfferShow(k)} title={k === 'turns' ? 'Each line takes its turn in the same place' : 'All lines on screen, stacked'} className={opt(offerShow === k)}>{n}</button>)}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              {([['top', 'Text at top'], ['bottom', 'Text at bottom'], ['free', 'Free – drag it']] as const).map(([p, n]) => <button key={p} type="button" onClick={() => setOfferPos(p)} title={p === 'free' ? 'Drag the text anywhere on the picture' : undefined} className={opt(offerPos === p)}>{n}</button>)}
            </div>
            <label className="block"><span className={label}>Phone number</span><input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} className={input} placeholder="98765 43210" /></label>
            {phone.trim() && <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
              <label className="flex items-center gap-2"><input type="checkbox" checked={phoneOnPhotos} onChange={(e) => setPhoneOnPhotos(e.target.checked)} aria-label="Show the phone number on the photos" className="accent-teal-600" /> Show it on the photos (strip at the bottom)</label>
              {endCard && <label className="flex items-center gap-2"><input type="checkbox" checked={phoneOnCard} onChange={(e) => setPhoneOnCard(e.target.checked)} aria-label="Show the phone number on the contact card" className="accent-teal-600" /> Show it on the contact card</label>}
            </div>}
            {endCard && (
              <div className="space-y-1.5 rounded-lg border border-teal-100 bg-teal-50/40 p-2.5">
                <label className="block"><span className={label}>Extra text on the contact card (optional)</span><textarea value={cardText} onChange={(e) => setCardText(e.target.value.slice(0, 120))} rows={2} className={input} placeholder="Site visit open daily, 10 AM - 6 PM" aria-label="Extra text on the contact card" /></label>
                {cardText.trim() && <div><span className={label}>Background behind this text</span><div className="grid grid-cols-3 gap-1.5">{([['none', 'No background'], ['box', 'White box'], ['theme', 'Your colour']] as const).map(([k, n]) => <button key={k} type="button" onClick={() => setCardTextBg(k)} aria-label={`Text background: ${n}`} className={opt(cardTextBg === k)}>{n}</button>)}</div></div>}
                <p className="text-[11px] text-slate-500">Shown under the phone number. To move this text, the phone number{logos.some((l) => l.onCard !== false) ? ' or the logos' : ''} on the contact card: put the playhead on the contact card (Show the contact card), then drag it on the picture.</p>
                {(phoneXY || cardTextXY || logos.some((l) => l.cardX !== undefined)) && <button type="button" onClick={() => { setPhoneXY(null); setCardTextXY(null); setLogos((list) => list.map((l) => ({ ...l, cardX: undefined, cardY: undefined }))); }} className="text-xs font-semibold text-teal-700 underline">Put the text, phone number and logos back in their places</button>}
                {segs.some((g) => g.kind === 'end') && <button type="button" onClick={() => { const sg = segs.find((g) => g.kind === 'end'); if (sg) goTo(Math.min(total, sg.start + Math.min(1, sg.duration / 2))); }} className="ml-3 text-xs font-semibold text-teal-700 underline">Show the contact card</button>}
              </div>
            )}
            <div data-testid="more-text" className="space-y-2 rounded-lg border border-orange-200 bg-orange-50/50 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-orange-900">More text on the video</span>
                <button type="button" onClick={addText} disabled={texts.length >= 6} className="rounded-md bg-orange-500 px-2.5 py-1 text-xs font-bold text-white hover:bg-orange-600 disabled:opacity-50">+ Add text</button>
              </div>
              {!texts.length && <p className="text-[11px] text-slate-600">Add more lines of text (up to 6), each with its own words, design and effects. Each one gets its own row on the timeline: drag the ends of its row to choose when it shows, and drag the text on the picture to place it anywhere.</p>}
              {texts.map((it, k) => (
                <div key={it.id} className={`space-y-1.5 rounded-md border bg-white p-2 ${selText === it.id ? 'border-orange-400' : 'border-slate-200'}`} onFocus={() => setSelText(it.id)}>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-700">Text {k + 1}</span>
                    <span className="text-[11px] text-slate-500">{it.offVideo ? 'contact card only' : <>{fmtTime(Math.min(it.from, textEnd()))} - {it.till > 0 ? fmtTime(Math.min(textEnd(), it.from + it.till)) : 'the end'}{it.onCard ? ' + contact card' : ''}</>}</span>
                    <button type="button" onClick={() => goTo(it.offVideo ? Math.min(total, textEnd() + 0.6) : Math.min(total, it.from + 0.6))} className="text-[11px] font-semibold text-teal-700 underline">Show it</button>
                    {it.onCard && !it.offVideo && endCard && <button type="button" onClick={() => goTo(Math.min(total, textEnd() + 0.6))} className="text-[11px] font-semibold text-teal-700 underline">Show on card</button>}
                    <button type="button" onClick={() => { setTexts((l) => l.filter((x) => x.id !== it.id)); if (selText === it.id) setSelText(''); }} aria-label={`Delete text ${k + 1}`} className="ml-auto text-xs font-semibold text-red-600">Delete</button>
                  </div>
                  <textarea value={it.text} onChange={(e) => patchText(it.id, { text: e.target.value.slice(0, 80) })} rows={2} className={input} aria-label={`Words of text ${k + 1}`} />
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
                    <label className="flex items-center gap-1.5"><input type="checkbox" checked={!it.offVideo} onChange={(e) => patchText(it.id, e.target.checked ? { offVideo: false } : { offVideo: true, onCard: true })} className="accent-orange-500" /> On the video</label>
                    {endCard && <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!it.onCard} onChange={(e) => patchText(it.id, e.target.checked ? { onCard: true } : { onCard: false, offVideo: false })} className="accent-orange-500" /> On the contact card (end of the video)</label>}
                  </div>
                  {it.onCard && endCard && <p className="text-[11px] text-slate-500">On the contact card it has its own place: press "Show on card" (or put the playhead on the card) and drag the text there.</p>}
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] font-semibold text-slate-600">
                    {([['Design', OFFER_STYLES, 'style'], ['Comes in with', FX_IN, 'fxIn'], ['While on screen', FX_LOOP, 'fxLoop'], ['Goes out with', FX_OUT, 'fxOut']] as const).map(([name, list, key]) => (
                      <label key={key} className="block">{name}
                        <select value={it[key]} aria-label={`${name} for text ${k + 1}`} onChange={(e) => patchText(it.id, { [key]: e.target.value } as Partial<TextItem>)} className="mt-0.5 w-full rounded border border-slate-300 px-1 py-1 text-xs font-normal text-slate-800">
                          {list.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              {texts.length > 0 && <p className="text-[11px] text-slate-500">To move a text, put the playhead where it shows ("Show it"), then drag it on the picture.</p>}
            </div>
          </Section>

          <Section title="Colours &amp; design" summary={`${pal.name} · ${(OFFER_STYLES.find(([k]) => k === offerStyle) || OFFER_STYLES[0])[1]}${offerStyle === 'plain' ? '' : ' banner'}`} {...sec('design')}>
            <p className="text-xs text-slate-500">Pick a colour or a designer palette. It colours the offer banner, phone bar and end card.</p>
            <div>
              <span className={label}>Colours</span>
              <div className="flex flex-wrap gap-2">{Object.entries(COLOURS).map(([k, p]) => <button key={k} type="button" onClick={() => setTheme(k)} title={p.name} aria-label={p.name} className={`h-8 w-8 rounded-full ring-offset-2 ${theme === k ? 'ring-2 ring-slate-800' : ''}`} style={{ background: `linear-gradient(135deg, ${p.c1}, ${p.c2})` }} />)}</div>
            </div>
            <div>
              <span className={label}>Designer palettes</span>
              {/* dropdown: the chosen palette, opens to the full list */}
              <button type="button" onClick={() => setPalOpen((x) => !x)} aria-expanded={palOpen} className={`flex w-full items-center gap-2 rounded-lg border bg-white p-1.5 text-left text-sm font-semibold ${palOpen ? 'border-teal-500 ring-2 ring-teal-500/20' : 'border-slate-300 hover:border-teal-400'}`}>
                {PALETTES[theme]
                  ? <><span className="flex h-6 w-12 shrink-0 overflow-hidden rounded">{[PALETTES[theme].c1, PALETTES[theme].c2, PALETTES[theme].accent].map((c, i) => <span key={i} className="flex-1" style={{ background: c }} />)}</span><span className="min-w-0 flex-1 truncate text-slate-800">{PALETTES[theme].name}</span></>
                  : <span className="min-w-0 flex-1 truncate px-1 font-normal text-slate-500">Choose a palette ({Object.keys(PALETTES).length} designs)</span>}
                <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${palOpen ? 'rotate-180' : ''}`} />
              </button>
              {palOpen && (
                <div className="mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-sm">
                  {Object.entries(PALETTES).map(([k, p]) => (
                    <button key={k} type="button" onClick={() => { setTheme(k); setPalOpen(false); }} className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs font-semibold ${theme === k ? 'bg-teal-50 text-teal-800' : 'text-slate-700 hover:bg-slate-50'}`}>
                      <span className="flex h-5 w-12 shrink-0 overflow-hidden rounded">{[p.c1, p.c2, p.accent].map((c, i) => <span key={i} className="flex-1" style={{ background: c }} />)}</span>
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      {theme === k && <span className="text-teal-700">✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div>
              <span className={label}>Your own colours {theme === 'custom' && <span className="font-normal text-teal-700">(in use)</span>}</span>
              <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                {([['c1', 'Main'], ['c2', 'Second'], ['accent', 'Highlight']] as const).map(([key, name]) => (
                  <label key={key} className="flex items-center gap-1.5">
                    <input type="color" value={custom[key]} onChange={(e) => { const v = e.target.value; setCustom((c) => ({ ...c, [key]: v })); setTheme('custom'); }} className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-white p-0.5" />
                    {name}
                  </label>
                ))}
                {theme !== 'custom' && <button type="button" onClick={() => { setCustom({ ...pal, name: 'Your colours' }); setTheme('custom'); }} className="font-semibold text-teal-700 underline">Start from current</button>}
              </div>
            </div>
            <div>
              <span className={label}>Offer banner design</span>
              <div className="grid grid-cols-3 gap-1.5">
                {OFFER_STYLES.map(([k, name]) => (
                  <button key={k} type="button" onClick={() => setOfferStyle(k)} className={`min-w-0 rounded-lg border p-0.5 text-[11px] font-semibold leading-tight ${offerStyle === k ? 'border-slate-800 ring-1 ring-slate-800' : 'border-slate-200 hover:bg-slate-50'}`}>
                    <OfferPreview style={k} pal={pal} text={offer.trim() || '₹2 Lakh Off + Free Parking'} />
                    <span className="mt-0.5 block truncate px-0.5 pb-0.5 text-slate-700">{name}</span>
                  </button>
                ))}
              </div>
              {!offer.trim() && <p className="mt-1 text-xs text-slate-500">Type your offer text above to see it in each design.</p>}
            </div>
          </Section>

          <Section title="Text animation &amp; effects" summary={[FX_IN, FX_LOOP, FX_OUT].map((list, i) => (list.find(([k]) => k === [offerIn, offerLoop, offerOut][i]) || list[0])[1]).join(' · ')} {...sec('fx')}>
            <div>
              <span className={label}>Picture look</span>
              <div className="grid grid-cols-4 gap-1.5">{LOOKS.map(([k, n]) => <button key={k} type="button" onClick={() => setLook(k)} className={opt(look === k)}>{n}</button>)}</div>
            </div>
            <div data-testid="fx-extras">
              <span className={label}>Extra effects (pick any)</span>
              <div className="grid grid-cols-3 gap-1.5">{EXTRAS.map(([k, n, d]) => <button key={k} type="button" title={d} aria-pressed={fxExtras.includes(k)} onClick={() => setFxExtras((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]))} className={opt(fxExtras.includes(k))}>{fxExtras.includes(k) ? '✓ ' : ''}{n}</button>)}</div>
              {fxExtras.length > 0 && <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2">
                <p className="text-[11px] text-slate-500">Choose when each effect shows: across the whole video for a set time, or tied to a text track so it plays only while that text is on screen.</p>
                {EXTRAS.filter(([k]) => fxExtras.includes(k)).map(([k, n]) => { const w = fxTimes[k] || { from: 0, till: 0 }; const setW = (p: Partial<{ from: number; till: number }>) => setFxTimes((m) => ({ ...m, [k]: { ...w, ...p } })); const tgt = fxTarget[k] || ''; return (
                  <div key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700">
                    <span className="min-w-[7rem] font-semibold">{n}</span>
                    <label className="flex items-center gap-1">on
                      <select value={tgt} onChange={(e) => setFxTarget((m) => ({ ...m, [k]: e.target.value }))} className="max-w-[9rem] rounded border border-slate-300 px-1 py-0.5">
                        <option value="">Whole video</option>
                        {offer.trim() && <option value="offer">Offer text</option>}
                        {texts.map((it, i) => <option key={it.id} value={`text:${it.id}`}>Text {i + 1}{it.text.trim() ? ` · ${it.text.trim().slice(0, 16)}` : ''}</option>)}
                      </select>
                    </label>
                    {tgt ? <span className="text-[11px] text-slate-500">plays while that text shows</span> : <>
                      <label className="flex items-center gap-1">from
                        <select value={w.from} onChange={(e) => setW({ from: Number(e.target.value) })} className="rounded border border-slate-300 px-1 py-0.5">{[0, 1, 2, 3, 4, 5, 6, 8, 10, 15].concat([0, 1, 2, 3, 4, 5, 6, 8, 10, 15].includes(w.from) ? [] : [w.from]).sort((a, b) => a - b).map((s) => <option key={s} value={s}>{s === 0 ? 'the start' : `${s}s`}</option>)}</select>
                      </label>
                      <label className="flex items-center gap-1">for
                        <select value={w.till} onChange={(e) => setW({ till: Number(e.target.value) })} className="rounded border border-slate-300 px-1 py-0.5">{[0, 2, 3, 4, 5, 6, 8, 10, 15, 20].concat([0, 2, 3, 4, 5, 6, 8, 10, 15, 20].includes(w.till) ? [] : [w.till]).sort((a, b) => a - b).map((s) => <option key={s} value={s}>{s === 0 ? 'till the end' : `${s}s`}</option>)}</select>
                      </label>
                    </>}
                  </div>); })}
              </div>}
            </div>
            <div data-testid="title-fx">
              <span className={label}>Project name animation</span>
              <div className="grid grid-cols-3 gap-1.5">{TITLE_FX.map(([k, n]) => <button key={k} type="button" onClick={() => setTitleAnim(k)} className={opt(titleAnim === k)}>{n}</button>)}</div>
              {(!title.trim() || logos.some((l) => l.kind === 'project')) && <p className="mt-1 text-[11px] text-slate-500">The project name is written on the video only when you type a name and there is no project logo.</p>}
            </div>
            <p className="border-t border-slate-200 pt-2 text-xs font-bold text-slate-700">Main text (offer)</p>
            <p className="text-xs text-slate-500">How the offer comes in, moves while on screen and goes out. Press Preview to watch it.</p>
            {([['Comes in with', FX_IN, offerIn, setOfferIn], ['While on screen', FX_LOOP, offerLoop, setOfferLoop], ['Goes out with', FX_OUT, offerOut, setOfferOut]] as const).map(([name, list, value, set]) => (
              <div key={name}>
                <span className={label}>{name}</span>
                <div className={`grid gap-1.5 ${list.length > 6 ? 'grid-cols-4' : 'grid-cols-3'}`}>{list.map(([k, n]) => <button key={k} type="button" onClick={() => set(k)} className={opt(value === k)}>{n}</button>)}</div>
              </div>
            ))}
            <div className="flex flex-wrap gap-4 text-sm text-slate-700">
              <label className="flex items-center gap-2">Show from
                <select value={offerFrom} onChange={(e) => setOfferFrom(Number(e.target.value))} className="rounded border border-slate-300 px-1 py-0.5 text-sm">{[0, 1, 2, 3, 4, 5, 6, 8, 10, 15].concat([0, 1, 2, 3, 4, 5, 6, 8, 10, 15].includes(offerFrom) ? [] : [offerFrom]).sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n === 0 ? 'the start' : `${n}s`}</option>)}</select>
              </label>
              <label className="flex items-center gap-2">Show for
                <select value={offerTill} onChange={(e) => setOfferTill(Number(e.target.value))} className="rounded border border-slate-300 px-1 py-0.5 text-sm">{[0, 2, 3, 4, 5, 6, 8, 10, 15, 20].concat([0, 2, 3, 4, 5, 6, 8, 10, 15, 20].includes(offerTill) ? [] : [offerTill]).sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n === 0 ? 'till the end' : `${n}s`}</option>)}</select>
              </label>
            </div>
            {endCard && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={offerOnCard} onChange={(e) => setOfferOnCard(e.target.checked)} className="accent-teal-600" /> Also show the offer on the contact card at the end</label>}
            <p className="text-xs text-slate-500">Tip: drag the ends of the offer and logo bars on the timeline to make them shorter.</p>
            {!offer.trim() && <p className="text-xs text-amber-700">Type your offer text above first.</p>}
          </Section>

          <Section title={<><Mic className="h-4 w-4 text-teal-600" /> Voice-over</>} summary={recording ? 'Recording…' : aiBusy === 'make' ? 'Making the voice-over…' : voices.length ? `${voices.length} voice-over${voices.length > 1 ? 's' : ''} · ${fmtTime(voices.reduce((a, v) => a + v.buf.duration, 0))}` : 'AI voice from a script, or your own voice'} id="voice" open={openSec === 'voice' || recording} onToggle={sec('voice').onToggle}>
            {voices.length > 0 && (
              <div className="space-y-1.5">
                <span className={label}>Your voice-overs</span>
                {voices.map((v, i) => (
                  <button key={v.id} type="button" onClick={() => setSelVoice(v.id)} className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs ${selVoice === v.id ? 'border-teal-600 bg-teal-50' : 'border-slate-200 bg-white hover:border-teal-300'}`}>
                    <b className="text-slate-800">{i + 1}.</b><span className="min-w-0 flex-1 truncate text-slate-700">{v.bg ? `🎵 ${v.label} (background music)` : v.label}</span>
                    <span className="shrink-0 tabular-nums text-slate-500">{fmtT(v.start)} – {fmtT(v.start + v.buf.duration)}</span>
                  </button>
                ))}
                <button type="button" onClick={() => setSelVoice('new')} className={`w-full rounded-lg border border-dashed px-2 py-1.5 text-xs font-bold ${selVoice === 'new' ? 'border-teal-600 bg-teal-50 text-teal-800' : 'border-slate-300 text-teal-700 hover:border-teal-400'}`}>+ Add another voice-over{selVoice === 'new' ? ` (starts at ${fmtT(nextVoiceAt())})` : ''}</button>
                <p className="text-[11px] text-slate-500">{selVoice === 'new' ? 'Record, upload or make an AI voice below - it is added as a new piece. On a phone, move the playhead to choose where it starts.' : 'Recording or making a voice now replaces the selected piece. Tap "+ Add another voice-over" for a new one.'}</p>
              </div>
            )}
            {voiceLong && fitPanel}
            {scenes.length > 0 && (
              <div className="space-y-2 rounded-lg border border-fuchsia-200 bg-fuchsia-50/40 p-2.5">
                <div className="flex items-center gap-2"><span className="text-sm font-bold text-slate-800">Scene script (AI Director)</span>
                  <button type="button" onClick={() => { if (window.confirm('Remove the scene script? (The voice-over pieces stay.)')) setScenes([]); }} className="ml-auto text-xs font-semibold text-slate-500 hover:text-red-600">Remove</button></div>
                {sceneRows}
                <button type="button" onClick={remakeScenes} disabled={aiBusy === 'scenes' || (mine && !myVoice)} className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-br from-fuchsia-600 to-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60">{aiBusy === 'scenes' ? <><span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" /> Making…</> : <><Mic className="h-3.5 w-3.5" /> Make the scene voice-over again</>}</button>
                <p className="text-[11px] text-slate-500">Each line plays when its picture is on screen. To change one line: edit its words, then press <b>Remake this line</b> - only that line is made again, at the same place. Uses the voice and language chosen below.</p>
              </div>
            )}
            {/* AI voice from a typed script */}
            <div className="space-y-2 rounded-lg border border-teal-200 bg-teal-50/40 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-800">AI voice from your script</span>
                <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                  {!aiScriptMin && <>
                    <button type="button" onClick={writeScript} className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:underline"><Wand2 className="h-3.5 w-3.5" /> Write it for me</button>
                    <button type="button" onClick={aiRewriteScript} disabled={aiBusy === 'rewrite'} className="inline-flex items-center gap-1 rounded-full bg-teal-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-60">{aiBusy === 'rewrite' ? <><span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" /> Rewriting…</> : <><Sparkles className="h-3.5 w-3.5" /> Rewrite with AI</>}</button>
                  </>}
                  <button type="button" onClick={() => setAiScriptMin((v) => !v)} aria-expanded={!aiScriptMin} className="inline-flex items-center gap-1 rounded-md border border-teal-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-teal-100">{aiScriptMin ? <><ChevronDown className="h-3.5 w-3.5" /> Show</> : <><ChevronUp className="h-3.5 w-3.5" /> Minimize</>}</button>
                </span>
              </div>
              {aiScriptMin ? (
                <p className="text-xs text-slate-600">Script and voice choices hidden. Press <b>Show</b> to write, change or make the voice-over.</p>
              ) : (<>
              {projects && projects.length > 0 && (
                <label className="flex items-center gap-2 text-xs text-slate-600"><span className="shrink-0 font-semibold">Project details from</span>
                  <select value={projId} onChange={(e) => setProjId(e.target.value)} className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs">
                    <option value="">- none -</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.brochure ? ' (with brochure)' : ''}</option>)}
                  </select>
                </label>
              )}
              <textarea value={script} onChange={(e) => { setScript(e.target.value.slice(0, SCRIPT_MAX)); setScriptBefore(''); }} rows={4} className={input} placeholder="Introducing Green Meadows by APR Group. 2 and 3 BHK flats near the metro. Special offer: free car parking. Call 9 8 7 6 5 4 3 2 1 0." />
              {scriptBefore && <p className="text-[11px] text-slate-500">AI rewrote your script to fit {clips.length ? `the ${fmtTime(total)} video` : 'a 30-second ad'} using only your details{proj ? `, ${proj.name}'s saved details${proj.brochure && useBrochure ? ' and brochure' : ''}` : ''}{clips.some((c) => c.kind === 'image') ? ' and your photos' : ''} - please check it. <button type="button" onClick={() => { setScript(scriptBefore); setScriptBefore(''); }} className="font-bold text-teal-700 underline">Undo</button></p>}
              {script.trim() && (() => {
                const est = speechSecs(script), long = clips.length > 0 && est > total + 0.5;
                return (
                  <div className={`rounded-lg px-2.5 py-1.5 text-xs ${long ? 'bg-amber-50 text-amber-900' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>
                    <b>About {fmtTime(Math.round(est))} of speech</b> · video {fmtTime(total)}{long ? ' - too long, most of it will be cut off.' : ' - fits.'}
                    {long && <button type="button" onClick={writeShortScript} className="ml-1 inline-flex items-center gap-1 font-bold text-teal-700 underline"><Wand2 className="h-3 w-3" /> Write a shorter script for {fmtTime(total)}</button>}
                  </div>
                );
              })()}
              <div className="flex justify-between text-[11px] text-slate-500"><span>Write in the language you pick. Space out phone digits so they are read one by one.</span><span className={`shrink-0 pl-2 ${script.length > scriptMax ? 'font-bold text-red-600' : ''}`}>{script.length}/{scriptMax}</span></div>
              <div className={`grid gap-2 ${mine ? 'grid-cols-2' : 'grid-cols-3'}`}>
                <label className="block"><span className={label}>Language</span>
                  <select value={aiLang} onChange={(e) => setAiLang(e.target.value)} className={input}>{AI_LANGS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
                <label className="block"><span className={label}>Speed</span>
                  <select value={aiPace} onChange={(e) => setAiPace(Number(e.target.value))} className={input}><option value={0.85}>Slow</option><option value={1}>Normal</option><option value={1.15}>Fast</option></select></label>
                {!mine && <label className="block"><span className={label}>Pitch</span>
                  <select value={aiPitch} onChange={(e) => setAiPitch(Number(e.target.value))} className={input}>{PITCHES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>}
              </div>
              <div>
                <span className={label}>Voice</span>
                <div className="mb-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {(['ads', 'female', 'male', 'mine'] as const).map((g) => <button key={g} type="button" onClick={() => { setAiGender(g); if (g !== 'mine') { const v = AI_VOICES[g][0][0]; setAiVoice(v); if (AD_VOICE_LANG[v]) setAiLang(AD_VOICE_LANG[v]); } }} className={opt(aiGender === g)}>{g === 'ads' ? 'Ad voices ★' : g === 'female' ? 'Female voices' : g === 'male' ? 'Male voices' : 'My voice'}</button>)}
                </div>
                {!mine && <>
                  {aiGender === 'ads' && <p className="mb-1.5 text-[11px] text-slate-600">Voices made for ads (Sarvam's newest model). Each speaks the language shown - picking one sets the language.</p>}
                  <div className={`grid gap-1.5 ${aiGender === 'ads' ? 'grid-cols-2' : 'grid-cols-3'}`}>
                    {AI_VOICES[aiGender as 'ads' | 'female' | 'male'].map(([id, n]) => (
                      <div key={id} className={`flex items-center overflow-hidden rounded-lg border ${aiVoice === id ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                        <button type="button" onClick={() => { setAiVoice(id); if (AD_VOICE_LANG[id]) setAiLang(AD_VOICE_LANG[id]); }} className="min-w-0 flex-1 truncate py-1.5 pl-2 text-left text-xs font-semibold">{n}</button>
                        <button type="button" onClick={() => playSample(id)} disabled={!!aiBusy} title={`Listen to ${n}`} aria-label={`Listen to ${n}`} className="px-1.5 py-1.5 disabled:opacity-50">
                          {aiBusy === 'sample:' + id ? <span className="block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Play className="h-3 w-3" />}
                        </button>
                      </div>
                    ))}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Press ▶ to hear a voice before you choose.</p>
                </>}
                {mine && myVoice === undefined && <p className="text-xs text-slate-500">Checking your voice…</p>}
                {mine && myVoice && !mvRedo && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-white px-2.5 py-2 text-xs ring-1 ring-teal-200">
                    <span className="font-bold text-teal-800">✓ Your voice is ready</span>
                    <span className="text-slate-500">recorded {new Date(myVoice.createdAt).toLocaleDateString()}</span>
                    <span className="ml-auto flex gap-3">
                      <button type="button" onClick={() => setMvRedo(true)} className="font-semibold text-teal-700 underline">Record again</button>
                      <button type="button" onClick={deleteMyVoice} disabled={!!aiBusy} className="font-semibold text-red-600 underline">Delete</button>
                    </span>
                  </div>
                )}
                {showRecorder && (
                  <div className="space-y-2 rounded-lg bg-white p-2.5 text-xs ring-1 ring-slate-200">
                    <p className="font-semibold text-slate-700">Record 10–15 seconds of your voice once. The AI then speaks any script in your voice, in any of the languages.</p>
                    <p className="text-slate-500">In a quiet room, close to the microphone, read this aloud{READ_LINE[aiLang] ? '' : ' (or say the same in your language)'}:</p>
                    <p className="rounded bg-slate-50 px-2 py-1.5 text-sm leading-snug text-slate-800">{READ_LINE[aiLang] || READ_LINE['en-IN']}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      {mvRecording ? (
                        <>
                          <span className="h-3 w-3 animate-pulse rounded-full bg-red-600" />
                          <span className="font-bold text-red-700">Recording {fmtTime(mvSecs)}</span>
                          <button type="button" onClick={() => mvRecRef.current?.stop()} className="ml-auto inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 font-bold text-white"><Square className="h-3.5 w-3.5" /> Stop</button>
                        </>
                      ) : (
                        <>
                          <button type="button" onClick={startMvRec} disabled={recording || !!aiBusy} className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 font-bold text-white hover:bg-red-700 disabled:opacity-50"><Mic className="h-3.5 w-3.5" /> {mvSample ? 'Record again' : 'Start recording'}</button>
                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"><Upload className="h-3.5 w-3.5" /> Upload a clip<input type="file" accept="audio/*" className="hidden" onChange={(e) => { const fl = e.target.files?.[0]; if (fl) takeSample(fl); e.target.value = ''; }} /></label>
                          {mvRedo && <button type="button" onClick={() => setMvRedo(false)} className="font-semibold text-slate-500 underline">Cancel</button>}
                        </>
                      )}
                    </div>
                    {libClone('Or use a voice from My voice library (6 seconds or more):')}
                    {mvSaveJsx}
                  </div>
                )}
              </div>
              <button type="button" onClick={makeAiVoice} disabled={!!aiBusy || recording || mvRecording || !script.trim() || (mine && !myVoice)} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-sm font-bold text-white hover:bg-teal-700 disabled:opacity-50">
                {aiBusy === 'make' ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Making the voice-over…</> : <><Mic className="h-4 w-4" /> {voiceBuf ? 'Make the voice-over again' : 'Make voice-over'}</>}
              </button>
              </>)}
            </div>
            <p className="text-xs font-semibold text-slate-500">Or use your own voice:</p>
            <div className="flex flex-wrap items-center gap-2">
              {!recording ? (
                <button type="button" onClick={startRec} className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-sm font-bold text-white hover:bg-red-700"><Mic className="h-4 w-4" /> {voiceBuf ? 'Record again' : 'Record voice'}</button>
              ) : null}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Upload className="h-4 w-4" /> Upload voice file<input type="file" accept="audio/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) decodeVoice(f, 'Uploaded voice'); e.target.value = ''; }} /></label>
              {voiceBuf && <button type="button" onClick={() => { setVoiceBuf(null); if (voiceUrl) URL.revokeObjectURL(voiceUrl); setVoiceUrl(''); }} className="text-sm font-semibold text-red-600">Remove</button>}
            </div>
            <div data-testid="voice-lib" className="rounded-lg border border-violet-200 bg-violet-50/60 p-2.5">
              <p className="flex items-center gap-1.5 text-xs font-bold text-violet-900"><BookmarkPlus className="h-4 w-4" /> My voice library</p>
              {voiceLib === null ? <p className="mt-1 text-xs text-slate-500">Loading…</p> : !voiceLib.length ? (
                <p className="mt-1 text-xs text-slate-600">Save any voice piece here to use it again in other videos: click the piece on the voice-over row (for example the sound of your own video), then press "Save to my voices".</p>
              ) : (
                <div className="mt-1.5 space-y-1">
                  {voiceLib.map((c) => (
                    <div key={c.id} className="flex items-center gap-2 rounded-md bg-white px-2 py-1.5 text-sm">
                      <button type="button" onClick={() => playLib(c)} aria-label={`${libPlay === c.id ? 'Stop' : 'Play'} ${c.title}`} className="rounded-full bg-violet-100 p-1.5 text-violet-700 hover:bg-violet-200">{libPlay === c.id ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}</button>
                      <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{c.title}</span>
                      {c.seconds > 0 && <span className="shrink-0 text-xs text-slate-500">{fmtTime(c.seconds)}</span>}
                      <button type="button" onClick={() => addLibVoice(c)} disabled={!!libBusy || busy} className="shrink-0 rounded-md bg-violet-600 px-2 py-1 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-50">{libBusy === c.id ? 'Adding…' : 'Add to video'}</button>
                      <button type="button" onClick={() => removeLib(c)} aria-label={`Remove ${c.title} from My voice library`} className="shrink-0 rounded p-1 text-slate-400 hover:text-red-600"><X className="h-4 w-4" /></button>
                    </div>
                  ))}
                  <p className="text-[11px] text-slate-500">"Add to video" puts it where the playhead is.</p>
                </div>
              )}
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
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs text-slate-500">Voice-over {fmtTime(voiceBuf.duration)} · video {fmtTime(total)}</p>
                  {curVoice && <button type="button" onClick={() => saveVoiceToLib(curVoice)} disabled={!!libBusy} className="ml-auto inline-flex items-center gap-1 rounded-md border border-violet-300 bg-white px-2 py-1 text-xs font-bold text-violet-700 hover:bg-violet-50 disabled:opacity-50"><BookmarkPlus className="h-3.5 w-3.5" /> {libBusy === curVoice.id ? 'Saving…' : 'Save to my voices'}</button>}
                </div>
                {curVoice && curVoice.start >= total - 0.1 && <p className="text-xs font-semibold text-amber-700">This voice starts after the end of the video, so it is not heard. Move "Starts at" back.</p>}
                <label className="flex items-center gap-2 text-sm text-slate-600">Starts at <input type="range" min={0} max={Math.max(5, Math.floor((total - 0.5) * 10) / 10)} step={0.1} value={voiceStart} onChange={(e) => setVoiceStart(Number(e.target.value))} className="flex-1 accent-teal-600" /> <b className="tabular-nums">{fmtT(voiceStart)}</b></label>
                <label className="flex items-center gap-2 text-sm text-slate-600">Volume <input type="range" min={0.3} max={2} step={0.1} value={voiceVol} onChange={(e) => setVoiceVol(Number(e.target.value))} className="flex-1 accent-teal-600" /></label>
              </>
            )}
            {voices.length > 0 && (
              <div className="space-y-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                <label className="flex items-center gap-2 font-semibold text-slate-600">Music while a voice plays
                  <select value={duck} onChange={(e) => setDuck(Number(e.target.value))} className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-1.5 py-1 text-sm font-normal text-slate-800">{DUCK_LEVELS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
                </label>
                {duck < 1 && <label className="flex items-start gap-2 text-slate-700"><input type="checkbox" checked={steadyMusic} onChange={(e) => setSteadyMusic(e.target.checked)} aria-label="Keep the music at the same level when no one is speaking" className="mt-0.5 accent-teal-600" /><span><b>Same music level all through</b> - the music stays at this level where no one is speaking too (it does not get louder between voice pieces)</span></label>}
                <label className="flex items-start gap-2 text-slate-700"><input type="checkbox" checked={voiceClean} onChange={(e) => setVoiceClean(e.target.checked)} className="mt-0.5 accent-teal-600" /><span><b>Clean up voice</b> - cuts low rumble, fan hum and hiss, and evens out loud and soft words. Recordings here also use the phone's own noise reduction.</span></label>
              </div>
            )}
            {!voices.length && !recording && <p className="text-xs text-slate-500">Tip: speak about the project, location, price and offer, then say the phone number. The music gets quieter while you speak.</p>}
          </Section>

          <Section title={<><Music className="h-4 w-4 text-teal-600" /> Background music</>} summary={musicId === 'none' ? 'No music' : (AD_TRACKS.find((t) => t.id === musicId)?.title || uploaded.find((t) => `up:${t.id}` === musicId)?.title || 'Music')} {...sec('music')}>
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
            {musicId !== 'none' && <label className="flex items-center gap-2 text-sm text-slate-600">While a voice plays
              <select value={duck} onChange={(e) => setDuck(Number(e.target.value))} className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-1.5 py-1 text-sm">{DUCK_LEVELS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>}
            {musicId !== 'none' && duck < 1 && voices.some((v) => !v.bg) && <label className="flex items-start gap-2 text-sm text-slate-600"><input type="checkbox" checked={steadyMusic} onChange={(e) => setSteadyMusic(e.target.checked)} className="mt-1 accent-teal-600" /><span>Same music level all through (no louder music where no one is speaking)</span></label>}
            <p className="text-xs text-slate-500">All tracks are free to use in your ads.</p>
          </Section>

          {isAdmin && (
            <Section title="Music library (admin)" summary={`${uploaded.length} uploaded track${uploaded.length === 1 ? '' : 's'} · add more`} {...sec('library')}>
              <p className="text-xs text-slate-500">Upload tracks you have the rights to use (bought, or from a free-for-commercial-use site). Every builder and owner can then pick them. MP3, WAV, M4A, AAC or OGG, up to 15 MB.</p>
              <input value={newTrack.title} onChange={(e) => setNewTrack({ ...newTrack, title: e.target.value })} maxLength={80} className={input} placeholder="Track name, e.g. Sunrise Corporate" />
              <input value={newTrack.mood} onChange={(e) => setNewTrack({ ...newTrack, mood: e.target.value })} maxLength={40} className={input} placeholder="Mood, e.g. Calm / Festive / Energetic" />
              <input type="file" accept="audio/*" onChange={(e) => setNewTrack({ ...newTrack, file: e.target.files?.[0] || null })} className="block w-full text-sm" />
              <button type="button" onClick={uploadTrack} disabled={musicBusy === 'upload'} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-sm font-bold text-white hover:bg-slate-900 disabled:opacity-50"><Upload className="h-4 w-4" /> {musicBusy === 'upload' ? 'Uploading…' : 'Add to library'}</button>
            </Section>
          )}
        </fieldset>
  );
  const exportStatus = (
          <>
            {exporting && (
              <div className="mt-3 w-full">
                <div className="h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-teal-600 transition-all" style={{ width: `${progress}%` }} /></div>
                <p className="mt-1 text-xs text-slate-500">Making your video… {progress}%. Keep this tab open and on screen until it finishes. <button type="button" onClick={() => stopRef.current?.()} className="font-semibold text-red-600 underline">Cancel</button></p>
              </div>
            )}
            {result && (
              <div className="mt-3 w-full rounded-lg border border-green-200 bg-green-50 p-3 text-sm">
                <p className="font-bold text-green-800">Your video is ready ({(result.size / 1024 / 1024).toFixed(1)} MB, {result.ext.toUpperCase()})</p>
                <button type="button" onClick={downloadVideo} disabled={vidBusy} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-4 py-2 font-bold text-white hover:bg-green-700 disabled:opacity-60"><Download className="h-4 w-4" /> {vidBusy ? 'Working…' : 'Download video'}</button>
                {result.ext === 'mp4' && (resultSaved
                  ? <p className="mt-2 text-xs font-bold text-green-800">✓ Saved to Ad Campaigns - pick it under "My AD videos" when you promote your project.</p>
                  : <button type="button" onClick={saveToCampaigns} disabled={!!adSave} className="ml-2 mt-2 inline-flex items-center gap-1.5 rounded-lg border border-green-600 bg-white px-4 py-2 font-bold text-green-700 hover:bg-green-100 disabled:opacity-60">{adSave ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> {adSave.stage}… {adSave.pct}%</> : <><Upload className="h-4 w-4" /> Save to Ad Campaigns</>}</button>)}
                <p className="mt-2 text-xs text-green-900">{result.ext === 'mp4' ? 'Save it to Ad Campaigns to use it in an ad, or download it to' : 'Download it to'} share on WhatsApp, Facebook, Instagram and YouTube.{result.ext === 'webm' ? ' This browser saved a WebM file; for an MP4, use the latest Chrome or Edge.' : ''}</p>
              </div>
            )}
          </>
  );
  const canvasEl = (cls: string) => (
    <canvas ref={canvasRef} width={W} height={H} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      className={`touch-none rounded-lg bg-slate-900 ${hoverLogo ? 'cursor-grab active:cursor-grabbing' : ''} ${cls}`} />
  );
  const half = 20; // playhead near the left edge of the timeline
  const at = (t: number) => half + t * pps;
  const dragTo = (id: string, dx: number) => {
    const sg = segs.find((x) => x.clip?.id === id); if (!sg) return -1;
    const mid = sg.start + sg.duration / 2 + dx / pps;
    return segs.filter((x) => x.clip && x.clip.id !== id && x.start + x.duration / 2 < mid).length;
  };
  const dropLine = (() => {
    if (!clipDrag) return null;
    const to = dragTo(clipDrag.id, clipDrag.dx), others = segs.filter((x) => x.clip && x.clip.id !== clipDrag.id);
    if (to < 0 || !others.length) return null;
    return to === 0 ? others[0].start : others[to - 1].start + others[to - 1].duration;
  })();
  const selClip = sel?.kind === 'clip' ? clips.find((c) => c.id === sel.id) || null : null;
  const selClipIdx = selClip ? clips.indexOf(selClip) : -1;
  const selVoiceClip = sel?.kind === 'voice' ? voices.find((v) => v.id === sel.id) || null : null;
  const offers = [offer, ...moreOffers].map((x) => x.trim()).filter(Boolean);
  const cardSeg = segs.find((g) => g.kind === 'end') || null;
  const vidEnd = cardSeg ? cardSeg.start : total; // text and logos on the photos end where the contact card starts
  const offerEnd = offerTill > 0 ? Math.min(vidEnd, offerFrom + offerTill) : vidEnd;
  const nT = texts.length; // text track rows on the timeline
  // drag the ends of a text / logo bar to make it shorter or longer (till = 0: till the contact card)
  const barDrag = useRef<{ x: number; from: number; end: number } | null>(null);
  const edges = (from: number, end: number, apply: (from: number, till: number) => void, name: string) => (['l', 'r'] as const).map((edge) => (
    <div key={edge} role="slider" aria-label={`${name} ${edge === 'l' ? 'start' : 'end'}`} aria-valuenow={edge === 'l' ? from : end} title="Drag to make it shorter or longer"
      className="absolute inset-y-0.5 z-10 flex w-3 cursor-ew-resize touch-none items-center justify-center" style={{ left: at(edge === 'l' ? from : end) - (edge === 'l' ? 0 : 12) }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => { if (busy) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); barDrag.current = { x: e.clientX, from, end }; }}
      onPointerMove={(e) => {
        const d = barDrag.current; if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const dt = (e.clientX - d.x) / pps, half05 = (v: number) => Math.round(v * 2) / 2;
        let f = d.from, en = d.end;
        if (edge === 'l') f = Math.max(0, Math.min(d.end - 0.5, half05(d.from + dt))); else en = Math.max(d.from + 0.5, Math.min(vidEnd, half05(d.end + dt)));
        apply(f, en >= vidEnd - 0.05 ? 0 : Math.round((en - f) * 10) / 10);
      }}
      onPointerUp={() => { barDrag.current = null; }}>
      <span className="h-3.5 w-1 rounded-full bg-slate-500/60" />
    </div>
  ));
  // on the contact card or not (shown over the contact card part of the row)
  const cardChip = (on: boolean, toggle: () => void, name: string) => cardSeg && (
    <button type="button" onClick={toggle} aria-pressed={on} aria-label={`${name} on the contact card`} title={on ? `${name} is on the contact card - click to take it off` : `${name} is not on the contact card - click to add it`}
      className={`absolute inset-y-0.5 truncate rounded-md border px-1 text-[10px] font-semibold ${on ? 'border-teal-300 bg-teal-50 text-teal-800' : 'border-dashed border-slate-300 bg-white text-slate-400'}`}
      style={{ left: at(cardSeg.start) + 2, width: Math.max(24, cardSeg.duration * pps - 4) }}>{on ? '✓ Card' : '+ Card'}</button>
  );
  const step = pps >= 30 ? 1 : pps >= 14 ? 2 : 5;
  const ticks = Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step);
  const rowBtn = 'flex h-full w-full items-center justify-center text-slate-500 hover:text-teal-700';
  const empty = (text: string, onClick: () => void) => (
    <button type="button" onClick={onClick} className="absolute inset-y-0.5 truncate whitespace-nowrap rounded-md border border-dashed border-slate-300 bg-slate-50 px-2 text-left text-[11px] text-slate-400" style={{ left: half, width: Math.max(tlW - half - 8, total * pps) }}>{text}</button>
  );
  const tool = (key: string, icon: React.ReactNode, name: string, onClick: () => void, opts: { danger?: boolean; disabled?: boolean } = {}) => (
    <button key={key} type="button" onClick={onClick} disabled={opts.disabled || busy} className={`flex w-[62px] shrink-0 flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-semibold disabled:opacity-40 ${opts.danger ? 'text-red-600' : 'text-slate-700 hover:bg-teal-50 hover:text-teal-700'}`}>{icon}<span className="leading-tight">{name}</span></button>
  );
  const fileTool = (key: string, name: string, after: number) => (
    <label key={key} className={`flex w-[62px] shrink-0 cursor-pointer flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-semibold text-teal-700 hover:bg-teal-50 ${busy ? 'pointer-events-none opacity-40' : ''}`}>
      <Plus className="h-5 w-5" /><span className="leading-tight">{name}</span>
      <input type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => { addFiles(e.target.files, after); e.target.value = ''; }} />
    </label>
  );
  // ---- keep this video on the device until the builder presses "New video" ----
  const draftUser = localStorage.getItem('userId') || localStorage.getItem('phone') || 'me';
  const fileIds = useRef(new Map<string, string>()); // object URL -> saved file id
  const written = useRef(new Set<string>()); // file ids already in IndexedDB
  const saveTimer = useRef(0);
  const saving = useRef<Promise<void> | null>(null);
  const saveAgain = useRef(false);
  const cleared = useRef(false);
  const draftNow = useRef<() => Promise<void>>(async () => {});
  draftNow.current = async () => {
    const startedGen = draftGen();
    const fresh: Record<string, Blob> = {};
    const fid = async (url: string) => {
      const known = fileIds.current.get(url);
      if (known && written.current.has(known)) return known;
      try {
        const b = await (await fetch(url)).blob();
        const id = known || uid(); fileIds.current.set(url, id); fresh[id] = b; return id;
      } catch { return ''; }
    };
    const meta: DraftMeta = {
      v: 1,
      clips: (await Promise.all(clips.map(async (c) => ({ id: c.id, kind: c.kind, name: c.name, file: await fid(c.url), duration: c.duration, maxDuration: c.maxDuration, move: c.move, trimStart: c.trimStart, srcDur: c.srcDur,
        trans: c.trans, fit: c.fit, size: c.size, fitBg: c.fitBg, layout: c.layout, partAnim: c.partAnim, parts: c.parts ? (await Promise.all(c.parts.map(async (x) => ({ file: await fid(x.url), name: x.name })))).filter((x) => x.file) : undefined })))).filter((c) => c.file),
      logos: (await Promise.all(logos.map(async (l) => ({ kind: l.kind, file: await fid(l.url), x: l.x, y: l.y, size: l.size, bg: l.bg, from: l.from, till: l.till, onCard: l.onCard, cardX: l.cardX, cardY: l.cardY })))).filter((l) => l.file),
      voices: (await Promise.all(voices.map(async (v) => ({ id: v.id, file: await fid(v.url), start: v.start, vol: v.vol, label: v.label, bg: v.bg, sceneKey: v.sceneKey, text: v.text })))).filter((v) => v.file),
      finds: logoFinds ? (await Promise.all(logoFinds.map(async (f) => ({ key: f.key, kind: f.kind, label: f.label, file: await fid(f.url) })))).filter((f) => f.file) : null,
      result: result ? { file: await fid(result.url), ext: result.ext, size: result.size } : null,
      s: { format, title, company, offer, moreOffers, offerShow, phone, theme, custom, offerStyle, allMove, allTrans, camSpeed, offerPos, offerXY, offerIn, offerLoop, offerOut, titleAnim, look, fxExtras, fxTimes, fxTarget, texts, offerFrom, offerTill, offerOnCard, phoneXY, cardTextXY, cardTextBg, phoneOnPhotos, phoneOnCard, cardText, endCard, endDur,
        duck, steadyMusic, voiceClean, script, aiLang, scriptBefore, aiGender, aiPitch, aiVoice, aiPace, dirNotes, dirLen, projId, projPick, useBrochure, scenes, dirStep, dirReview, dirPending, dirMade, resultSaved, dirOpen, musicId, musicVol, refId },
    };
    if (meta.result && !meta.result.file) meta.result = null;
    const used = [...new Set([...meta.clips, ...meta.clips.flatMap((c) => c.parts || []), ...meta.logos, ...meta.voices, ...(meta.finds || []), ...(meta.result ? [meta.result] : [])].map((x) => x.file))];
    if (cleared.current) return;
    await saveDraft(draftUser, meta, used, fresh, startedGen);
    Object.keys(fresh).forEach((id) => written.current.add(id));
  };
  const flushDraft = () => {
    if (cleared.current) return;
    if (saving.current) { saveAgain.current = true; return; }
    saving.current = draftNow.current()
      .catch((e) => { if (/quota/i.test(String(e))) setMsg('Not enough space on this device to keep this video. Download it before you leave this page.'); })
      .finally(() => { saving.current = null; if (saveAgain.current) { saveAgain.current = false; flushDraft(); } });
  };
  useEffect(() => {
    if (!restored || recording || exporting || cleared.current) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { saveTimer.current = 0; flushDraft(); }, 800);
  }, [restored, recording, exporting, clips, logos, voices, logoFinds, result, format, title, company, offer, moreOffers, offerShow, phone, theme, custom, offerStyle, allMove, allTrans, camSpeed, offerPos, offerXY, offerIn, offerLoop, offerOut, titleAnim, look, fxExtras, fxTimes, fxTarget, texts, offerFrom, offerTill, offerOnCard, phoneXY, cardTextXY, cardTextBg, phoneOnPhotos, phoneOnCard, cardText, endCard, endDur,
    duck, steadyMusic, voiceClean, script, aiLang, scriptBefore, aiGender, aiPitch, aiVoice, aiPace, dirNotes, dirLen, projId, projPick, useBrochure, scenes, dirStep, dirReview, dirPending, dirMade, resultSaved, dirOpen, musicId, musicVol, refId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = 0; flushDraft(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // put the saved video back when the editor opens
  useEffect(() => {
    let live = true;
    (async () => {
      let d: { meta: DraftMeta; files: Record<string, Blob> } | null = null;
      try { d = await loadDraft<DraftMeta>(draftUser); } catch { /* no IndexedDB (private window): start empty */ }
      if (!live) return;
      if (!d || d.meta?.v !== 1) { setRestored(true); return; }
      const files = d.files, m = d.meta, urls: Record<string, string> = {};
      const urlOf = (f: string) => {
        if (!files[f]) return '';
        if (!urls[f]) { urls[f] = URL.createObjectURL(files[f]); fileIds.current.set(urls[f], f); written.current.add(f); }
        return urls[f];
      };
      const cl: Clip[] = [];
      for (const c of m.clips || []) {
        const url = urlOf(c.file); if (!url) continue;
        const parts: NonNullable<Clip['parts']> = [];
        for (const x of c.parts || []) { const pu = urlOf(x.file); if (!pu) continue; const im = new Image(); im.src = pu; try { await im.decode(); parts.push({ url: pu, el: im, name: x.name }); } catch { /* skip */ } }
        const base = { id: c.id, kind: c.kind, name: c.name, url, duration: c.duration, maxDuration: c.maxDuration, move: c.move, trimStart: c.trimStart, srcDur: c.srcDur, trans: c.trans, fit: c.fit, size: c.size, fitBg: c.fitBg, layout: c.layout, partAnim: c.partAnim, parts: parts.length ? parts : undefined };
        try {
          if (c.kind === 'image') { const img = new Image(); img.src = url; await img.decode(); cl.push({ ...base, el: img }); }
          else {
            const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
            await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error('bad video')); });
            cl.push({ ...base, el: v, thumb: thumbOf(v) });
          }
        } catch { /* skip a file the browser can no longer open */ }
      }
      const lg: LogoItem[] = [];
      for (const l of m.logos || []) {
        const url = urlOf(l.file); if (!url) continue;
        const img = new Image(); img.src = url;
        try { await img.decode(); lg.push({ kind: l.kind, url, img, x: l.x, y: l.y, size: l.size, bg: l.bg, from: l.from, till: l.till, onCard: l.onCard, cardX: l.cardX, cardY: l.cardY }); } catch { /* skip */ }
      }
      const vs: VoiceClip[] = [];
      for (const v of m.voices || []) {
        const url = urlOf(v.file); if (!url) continue;
        try { const buf = await ac().decodeAudioData(await files[v.file].arrayBuffer()); vs.push({ id: v.id, buf, url, start: v.start, vol: v.vol, label: v.label, wave: waveOf(buf), bg: v.bg, sceneKey: v.sceneKey, text: v.text }); } catch { /* skip */ }
      }
      const finds = m.finds ? m.finds.filter((f) => files[f.file]).map((f) => ({ key: f.key, kind: f.kind, label: f.label, url: urlOf(f.file), blob: files[f.file] })) : null;
      const res = m.result && files[m.result.file] ? { url: urlOf(m.result.file), ext: m.result.ext, size: m.result.size } : null;
      if (!live) return;
      const st = m.s || {};
      const put = <T,>(set: (v: T) => void, v: T | undefined) => { if (v !== undefined) set(v); };
      setClips(cl); setLogos(lg); setVoices(vs); setLogoFinds(finds); setResult(res);
      put(setFormat, st.format); put(setTitle, st.title); put(setCompany, st.company); put(setOffer, st.offer); put(setMoreOffers, st.moreOffers); put(setOfferShow, st.offerShow);
      put(setPhone, st.phone); put(setTheme, st.theme); put(setCustom, st.custom); put(setOfferStyle, st.offerStyle); put(setAllMove, st.allMove); put(setCamSpeed, st.camSpeed); put(setAllTrans, st.allTrans);
      put(setOfferPos, st.offerPos); put(setOfferXY, st.offerXY); put(setOfferIn, st.offerIn); put(setOfferLoop, st.offerLoop); put(setOfferOut, st.offerOut); put(setTitleAnim, st.titleAnim); if (Array.isArray(st.texts)) setTexts(st.texts.filter((x: TextItem) => x && typeof x.text === 'string' && x.id)); put(setLook, st.look); if (Array.isArray(st.fxExtras)) setFxExtras(st.fxExtras.filter((k: string) => EXTRAS.some(([e]) => e === k))); if (st.fxTimes && typeof st.fxTimes === 'object') setFxTimes(st.fxTimes); if (st.fxTarget && typeof st.fxTarget === 'object') setFxTarget(st.fxTarget);
      put(setOfferFrom, st.offerFrom); put(setOfferTill, st.offerTill); put(setOfferOnCard, st.offerOnCard); put(setPhoneXY, st.phoneXY); put(setCardTextXY, st.cardTextXY); put(setCardTextBg, st.cardTextBg); put(setPhoneOnPhotos, st.phoneOnPhotos); put(setPhoneOnCard, st.phoneOnCard); put(setCardText, st.cardText); put(setEndCard, st.endCard); put(setEndDur, st.endDur); put(setDuck, st.duck); put(setSteadyMusic, st.steadyMusic); put(setVoiceClean, st.voiceClean);
      put(setDirMade, st.dirMade); put(setResultSaved, st.resultSaved); put(setScript, st.script); put(setAiLang, st.aiLang); put(setScriptBefore, st.scriptBefore); put(setAiGender, st.aiGender); put(setAiPitch, st.aiPitch); put(setAiVoice, st.aiVoice); put(setAiPace, st.aiPace);
      put(setDirNotes, st.dirNotes); put(setDirLen, st.dirLen); put(setProjId, st.projId); put(setProjPick, st.projPick); put(setUseBrochure, st.useBrochure); put(setScenes, st.scenes);
      put(setDirStep, st.dirStep); put(setDirReview, st.dirReview); put(setDirPending, st.dirPending); put(setDirOpen, st.dirOpen); put(setMusicId, st.musicId); put(setMusicVol, st.musicVol); put(setRefId, st.refId);
      setRestored(true);
      if (cl.length || lg.length || vs.length || res) setMsg('Your last video is back as you left it. Press "New video" to start a new one.');
    })();
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const hasWork = !!(clips.length || logos.length || voices.length || result || script.trim() || logoFinds?.length);
  // ---- Previous video: when a new video is started, the old one is kept - on this device and
  // in the builder's account (so it opens on any device). Only the last one is kept.
  type Prev = { key: string; title: string; thumb: string; clips: number; seconds: number; savedAt: number; local: boolean; account: boolean };
  const [history, setHistory] = useState<HistInfo[] | null>(null); // on this device (at most 1)
  const [saved, setSaved] = useState<SavedVideo | null | undefined>(undefined); // in the account
  const [saveSt, setSaveSt] = useState(saveStatus());
  const [histOpen, setHistOpen] = useState(false);
  const [prevBusy, setPrevBusy] = useState('');
  const loadPrev = () => { listHistory(draftUser).then(setHistory).catch(() => setHistory([])); getSaved().then(setSaved).catch(() => setSaved(null)); };
  useEffect(() => { loadPrev(); return onSaveStatus((st) => { setSaveSt(st); if (st.state === 'done') getSaved().then(setSaved).catch(() => {}); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const prevs: Prev[] = [];
  { const lo = history?.[0];
    if (saved) prevs.push({ key: saved.key, title: saved.title, thumb: saved.thumb, clips: saved.clips, seconds: saved.seconds, savedAt: Date.parse(saved.savedAt) || 0, local: !!lo && lo.id === saved.key, account: true });
    // a device copy older than the account copy was replaced from another device: only the newest is kept
    if (lo && (!saved || (lo.id !== saved.key && lo.savedAt > (Date.parse(saved.savedAt) || 0)))) prevs.push({ key: lo.id, title: lo.title, thumb: lo.thumb, clips: lo.clips, seconds: lo.seconds, savedAt: lo.savedAt, local: true, account: false }); }
  const histInfo = () => {
    const first = clips.find((c) => c.el); let thumb = '';
    try { if (first) thumb = frameOf(first.el, 160); } catch { /* no picture */ }
    return { title: (title.trim() || proj?.name || clips[0]?.name.replace(/\.[^.]+$/, '') || 'Untitled video').slice(0, 80), thumb, clips: clips.length, seconds: Math.round(total) };
  };
  // upload a previous video kept on this device to the account (it keeps going after the editor reloads)
  const uploadPrev = async (id: string) => {
    const h = await readHistory(draftUser, id).catch(() => null);
    if (h) uploadSaved({ key: id, title: h.info.title, thumb: h.info.thumb, clips: h.info.clips, seconds: h.info.seconds }, h.meta, h.files);
  };
  // save the latest changes, then keep this video as the previous one (or just clear it when empty)
  const putAway = async () => {
    cleared.current = true;
    clearTimeout(saveTimer.current); saveTimer.current = 0;
    try { await saving.current; } catch { /* ignore */ }
    stopRef.current?.();
    if (!hasWork) { await clearDraft(draftUser).catch(() => {}); return; }
    const info = histInfo();
    try { cleared.current = false; await draftNow.current(); } catch { /* keep what was saved */ } finally { cleared.current = true; }
    const id = await archiveDraft(draftUser, info).catch(() => '');
    if (!id) { await clearDraft(draftUser).catch(() => {}); return; }
    await uploadPrev(id);
  };
  const newVideo = async () => {
    if (hasWork && !window.confirm('Start a new video? This video is kept as your previous video (in Create With AI Director) - on this device and in your account, so you can open it again on any device. Only the last one is kept.')) return;
    await putAway();
    onNew ? onNew() : window.location.reload();
  };
  const openPrev = async (e: Prev) => {
    if (busy || prevBusy) return;
    if (hasWork && !window.confirm(`Open "${e.title}"? The video you are working on now is kept as your previous video instead.`)) return;
    setMsg(''); setPrevBusy(e.key);
    try {
      let data: { meta: unknown; files: Record<string, Blob> } | null = null;
      if (e.local) data = await readHistory(draftUser, e.key).catch(() => null);
      if (!data && e.account && saved) data = { meta: saved.meta, files: await downloadSaved(saved, (d, t) => setMsg(`Opening "${e.title}"… ${d} of ${t} files`)) };
      if (!data) throw new Error('Could not open that video. Please try again.');
      const hadWork = hasWork;
      await putAway();
      await putDraft(draftUser, data.meta, data.files);
      // it is the open video now: when nothing took its place, it leaves the list
      if (!hadWork) { if (e.local) await deleteHistory(draftUser, e.key).catch(() => {}); if (e.account) await deleteSaved(); }
      onNew ? onNew() : window.location.reload();
    } catch (err) {
      cleared.current = false; setPrevBusy(''); loadPrev();
      setMsg(err instanceof Error ? err.message : 'Could not open that video.');
    }
  };
  const removePrev = async (e: Prev) => {
    if (!window.confirm(`Remove "${e.title}"? It cannot be opened again${e.account ? ' on any device' : ''}.`)) return;
    if (e.local) await deleteHistory(draftUser, e.key).catch(() => {});
    if (e.account) await deleteSaved();
    loadPrev();
  };
  const newBtn = (cls: string) => <button type="button" onClick={newVideo} disabled={exporting || recording} title="Start a new video (clears this one)" aria-label="New video" className={`inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 ${cls}`}><FilePlus2 className="h-4 w-4" /><span className={cls.includes('icon') ? 'sr-only' : ''}>New video</span></button>;
  const SHEETS: Record<string, string> = { size: 'Video size', text: 'Text on the video', logos: 'Logos', design: 'Colours & design', fx: 'Text animation & effects', voice: 'Voice-over', music: 'Background music', library: 'Music library', clip: selClip ? `Clip ${selClipIdx + 1}` : 'Clip', camera: 'Camera moves & contact card', export: 'Make video', director: 'Create With AI Director' };
  const goTo = (t: number) => setHead(Math.max(0, Math.min(total, t)));
  // Play / pause the preview (used by the button, the spacebar and a tap on the video).
  const togglePlay = () => {
    if (exporting || recording) return;
    if (playing) stopRef.current?.();
    else if (segs.length) run(false, head >= total - 0.05 ? 0 : head);
  };
  // Spacebar plays / pauses, unless the user is typing in a field or focused on a control.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || el?.isContentEditable) return;
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // no deps: always use the latest playing / segs / head
  onPlayTick.current = (t) => {
    const el = tlRef.current;
    if (el && isMobile) el.scrollLeft = t * pps;
    if (el && !isMobile) {
      const x = at(t);
      if (headLineRef.current) headLineRef.current.style.left = `${x}px`;
      if (x > el.scrollLeft + el.clientWidth - 30) el.scrollLeft = x - 60;
    }
    if (timeRef.current) timeRef.current.textContent = `${fmtT(t)} / ${fmtT(total)}`;
  };
  const tap = isMobile ? 'Tap' : 'Click';
  const openTool = (id: string) => {
    if (isMobile) { setSheet(id); return; }
    if (id === 'clip' || id === 'camera') {
      if (id === 'camera') setSel(null);
      requestAnimationFrame(() => deskPanelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
      return;
    }
    setOpenSec(id);
    setFocusReq((f) => ({ id, n: f.n + 1 }));
  };
  const controlsRow = (
    <div className="flex items-center gap-1 border-t border-slate-200 bg-white px-2 py-1">
      <span ref={timeRef} className="w-[86px] shrink-0 text-xs font-semibold tabular-nums text-slate-700">{fmtT(head)} / {fmtT(total)}</span>
      <button type="button" onClick={() => lengthen(5)} disabled={busy || !clips.length} title="Make the video 5 seconds longer (stretches the clips)" aria-label="Make the video 5 seconds longer" className="shrink-0 rounded-md border border-teal-300 px-1.5 py-0.5 text-[11px] font-bold text-teal-700 hover:bg-teal-50 disabled:opacity-40">+5s</button>
      <div className="flex flex-1 items-center justify-center gap-1">
        <button type="button" onClick={() => goTo(0)} disabled={busy} aria-label="Go to start" className="rounded-full p-2 text-slate-700 disabled:opacity-40"><SkipBack className="h-5 w-5" /></button>
        {!playing
          ? <button type="button" onClick={() => run(false, head)} disabled={exporting || recording || !segs.length} aria-label="Play" className="rounded-full bg-teal-600 p-2.5 text-white shadow disabled:opacity-40"><Play className="h-5 w-5" /></button>
          : <button type="button" onClick={() => stopRef.current?.()} aria-label="Pause" className="rounded-full bg-teal-600 p-2.5 text-white shadow"><Pause className="h-5 w-5" /></button>}
        <button type="button" onClick={() => goTo(total)} disabled={busy} aria-label="Go to end" className="rounded-full p-2 text-slate-700 disabled:opacity-40"><SkipForward className="h-5 w-5" /></button>
      </div>
      <button type="button" onClick={() => { userZoom.current = true; setPps((p) => Math.max(10, Math.round(p / 1.5))); }} aria-label="Zoom out" className="rounded p-1.5 text-slate-500"><Minus className="h-4 w-4" /></button>
      <button type="button" onClick={() => { userZoom.current = true; setPps((p) => Math.min(140, Math.round(p * 1.5))); }} aria-label="Zoom in" className="rounded p-1.5 text-slate-500"><Plus className="h-4 w-4" /></button>
    </div>
  );
  // One sound piece on the timeline (voice-over row, or music row when moved there): drag to move, tap to select.
  const pieceEl = (v: VoiceClip) => {
    const isSel = sel?.kind === 'voice' && sel.id === v.id;
    const td = trimDrag?.kind === 'voice' && trimDrag.id === v.id ? trimDrag : null;
    const dl = td?.side === 'l' ? td.d : 0, vdur = v.buf.duration + (td ? (td.side === 'r' ? td.d : -td.d) : 0);
    return (
      <div key={v.id} role="button" tabIndex={0} aria-label={`${v.bg ? 'Background music' : 'Voice-over'}: ${v.label}`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); voiceDrag.current = { id: v.id, x: e.clientX, start: v.start, moved: false }; }}
        onPointerMove={(e) => { const d = voiceDrag.current; if (!d || d.id !== v.id) return; const dx = e.clientX - d.x; if (Math.abs(dx) > 4) d.moved = true; if (d.moved) patchVoice(v.id, { start: Math.max(0, Math.min(Math.max(0, total - 0.2), Math.round((d.start + dx / pps) * 10) / 10)) }); }}
        onPointerUp={() => { const d = voiceDrag.current; voiceDrag.current = null; if (d && !d.moved) { setSel(isSel ? null : { kind: 'voice', id: v.id }); setSelVoice(v.id); } }}
        onPointerCancel={() => { voiceDrag.current = null; }}
        className={`absolute inset-y-0.5 touch-none overflow-hidden rounded-md border-2 ${v.bg ? 'z-[5] bg-teal-50' : 'bg-rose-50'} ${isSel ? 'z-10 border-amber-400' : v.bg ? 'border-teal-300' : 'border-rose-200'}`}
        style={{ left: at(v.start + dl), width: Math.max(10, vdur * pps), backgroundImage: `url(${v.wave})`, backgroundSize: '100% 70%', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }}>
        <span className={`absolute top-0 max-w-full truncate text-[9px] font-semibold ${v.bg ? 'text-teal-900' : 'text-rose-900'} ${isSel ? 'left-4' : 'left-1'}`}>{td ? `${vdur.toFixed(1)}s` : `${v.bg ? '🎵 ' : ''}${v.label}`}</span>
        {isSel && trimHandle('voice', v.id, 'l', 0, Math.max(0, v.buf.duration - 0.2))}
        {isSel && trimHandle('voice', v.id, 'r', Math.min(0, 0.2 - v.buf.duration), 0)}
      </div>
    );
  };
  const timelineEl = (
    <div className="flex border-t border-slate-200 bg-white">
      <div className="flex w-10 shrink-0 flex-col border-r border-slate-100 pt-4">
        <div className="h-7"><button type="button" aria-label="Music" onClick={() => openTool('music')} className={rowBtn}><Music className="h-4 w-4" /></button></div>
        <div className="h-7"><button type="button" aria-label="Text and offers" onClick={() => openTool('text')} className={rowBtn}><Type className="h-4 w-4" /></button></div>
        {texts.map((it, k) => <div key={it.id} className="h-7"><button type="button" aria-label={`Text ${k + 1}`} title={`Text ${k + 1}`} onClick={() => { setSelText(it.id); openTool('text'); }} className={rowBtn}><Type className="h-4 w-4 text-orange-500" /></button></div>)}
        <div className="h-7"><button type="button" aria-label="Project logo" title="Project logo" onClick={() => openTool('logos')} className={rowBtn}><ImagePlus className="h-4 w-4" /></button></div>
        <div className="h-7"><button type="button" aria-label="Company logo" title="Company logo" onClick={() => openTool('logos')} className={rowBtn}><ImagePlus className="h-4 w-4 text-indigo-600" /></button></div>
        <div className="h-12"><label aria-label="Add photos or videos" className={`${rowBtn} cursor-pointer`}><Film className="h-4 w-4" /><input type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => { addFiles(e.target.files, selClipIdx); e.target.value = ''; }} /></label></div>
        <div className="h-9"><button type="button" aria-label="Voice-over" onClick={() => { setSelVoice('new'); openTool('voice'); }} className={rowBtn}><Mic className="h-4 w-4" /></button></div>
      </div>
      <div className="relative min-w-0 flex-1">
        <div ref={tlRef} onScroll={onTlScroll} className={`overflow-x-auto overflow-y-hidden pb-1 ${isMobile ? '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : ''}`}>
          <div className="relative" style={{ width: isMobile ? total * pps + tlW : Math.max(tlW, total * pps + half + 40), height: 16 + 28 * (4 + nT) + 48 + 36 }}>
            {/* ruler (click to jump there) */}
            <div className="absolute inset-x-0 top-0 z-30 h-4 cursor-pointer touch-none" title="Click or drag to move the playhead"
              onPointerDown={(e) => { if (busy) return; e.currentTarget.setPointerCapture(e.pointerId); const r = e.currentTarget.getBoundingClientRect(); goTo(Math.round(((e.clientX - r.left - half) / pps) * 10) / 10); }}
              onPointerMove={(e) => { if (busy || !e.currentTarget.hasPointerCapture(e.pointerId)) return; const r = e.currentTarget.getBoundingClientRect(); goTo(Math.round(((e.clientX - r.left - half) / pps) * 10) / 10); }} />
            {ticks.map((t) => (
              <div key={t} className="pointer-events-none absolute top-0 h-4 border-l border-slate-300 pl-0.5 text-[9px] leading-3 text-slate-400" style={{ left: at(t) }}>{t % (step * 2) === 0 ? fmtTime(t) : ''}</div>
            ))}
            {/* music (library track, plus sounds moved here - drag to move) */}
            <div className="absolute inset-x-0" style={{ top: 16, height: 28 }}>
              {musicId !== 'none'
                ? <button type="button" onClick={() => openTool('music')} className="absolute inset-y-0.5 truncate rounded-md bg-teal-100 px-2 text-left text-[11px] font-semibold text-teal-900" style={{ left: half, width: total * pps }}>🎵 {AD_TRACKS.find((t) => t.id === musicId)?.title || uploaded.find((t) => `up:${t.id}` === musicId)?.title || 'Music'}</button>
                : !voices.some((v) => v.bg) && empty(`${tap} to add music`, () => openTool('music'))}
              {voices.filter((v) => v.bg).map((v) => pieceEl(v))}
            </div>
            {/* text & offers */}
            <div className="absolute inset-x-0" style={{ top: 44, height: 28 }}>
              {offers.length || title.trim()
                ? <button type="button" onClick={() => openTool('text')} className="absolute inset-y-0.5 truncate rounded-md bg-amber-100 px-2 text-left text-[11px] font-semibold text-amber-900" style={{ left: at(offers.length ? offerFrom : 0), width: Math.max(40, ((offers.length ? offerEnd - offerFrom : total)) * pps) }}>T {offers.length ? offers.join(' · ') : title}</button>
                : empty(`${tap} to add project name, offer, phone`, () => openTool('text'))}
              {offers.length > 0 && edges(Math.min(offerFrom, vidEnd), offerEnd, (f, t) => { setOfferFrom(f); setOfferTill(t); }, 'Offer')}
              {offer.trim() && cardChip(offerOnCard, () => setOfferOnCard(!offerOnCard), 'Offer')}
              {phone.trim() && cardChip(phoneOnCard, () => setPhoneOnCard(!phoneOnCard), 'Phone number')}
            </div>
            {/* text tracks: one row each (drag the ends to choose when it shows) */}
            {texts.map((it, k) => {
              const from = Math.min(it.from, vidEnd), end = it.till > 0 ? Math.min(vidEnd, it.from + it.till) : vidEnd;
              return (
                <div key={it.id} className="absolute inset-x-0" style={{ top: 72 + k * 28, height: 28 }}>
                  {it.offVideo ? (
                    <button type="button" onClick={() => patchText(it.id, { offVideo: false })} aria-label={`Show text ${k + 1} on the video too`} title="Only on the contact card - click to show it on the video too"
                      className="absolute inset-y-0.5 truncate rounded-md border border-dashed border-orange-300 bg-white px-2 text-left text-[11px] font-semibold text-orange-400" style={{ left: at(0) + 2, width: Math.max(30, vidEnd * pps - 4) }}>+ On the video too · T {it.text.trim() || '(empty)'}</button>
                  ) : <>
                    <button type="button" onClick={() => { setSelText(it.id); openTool('text'); }} aria-label={`Text track ${k + 1}: ${it.text}`}
                      className={`absolute inset-y-0.5 truncate rounded-md px-2 text-left text-[11px] font-semibold text-orange-900 ${selText === it.id ? 'bg-orange-200 ring-2 ring-orange-400' : 'bg-orange-100'}`}
                      style={{ left: at(from), width: Math.max(30, (end - from) * pps) }}>T {it.text.trim() || '(empty)'}</button>
                    {edges(from, end, (f2, t2) => patchText(it.id, { from: f2, till: t2 }), `Text ${k + 1}`)}
                  </>}
                  {cardChip(!!it.onCard, () => patchText(it.id, it.onCard ? { onCard: false, offVideo: false } : { onCard: true }), `Text ${k + 1}`)}
                </div>
              );
            })}
            {/* logos: project logo row, then company logo row */}
            {(['project', 'company'] as const).map((kind, k) => {
              const l = logoOf(kind), name = kind === 'project' ? 'Project logo' : 'Company logo';
              const from = Math.min(vidEnd, l?.from || 0), end = l?.till ? Math.min(vidEnd, from + l.till) : vidEnd;
              return (
                <div key={kind} className="absolute inset-x-0" style={{ top: 72 + nT * 28 + k * 28, height: 28 }}>
                  {l
                    ? <button type="button" onClick={() => openTool('logos')} title={`${name}: ${fmtTime(from)} - ${fmtTime(end)}`} className={`absolute inset-y-0.5 flex items-center gap-1 truncate rounded-md px-1.5 text-left text-[11px] font-semibold ${kind === 'project' ? 'bg-sky-100 text-sky-900' : 'bg-indigo-100 text-indigo-900'}`} style={{ left: at(from), width: Math.max(40, (end - from) * pps) }}><img src={l.url} alt="" className="h-5 w-5 shrink-0 rounded bg-white object-contain" />{name}</button>
                    : empty(`${tap} to add ${name.toLowerCase()}`, () => openTool('logos'))}
                  {l && edges(from, end, (f, t) => updateLogo(kind, { from: f, till: t }), name)}
                  {l && cardChip(l.onCard !== false, () => updateLogo(kind, { onCard: l.onCard === false }), name)}
                </div>
              );
            })}
            {/* clips */}
            <div className="absolute inset-x-0" style={{ top: 128 + nT * 28, height: 48 }}>
              {segs.length === 0 && empty(`${tap} + Add clips below to add photos and videos`, () => {})}
              {segs.map((sg) => {
                const isSel = sg.clip && sel?.kind === 'clip' && sel.id === sg.clip.id;
                const bg = sg.clip ? (sg.clip.kind === 'image' ? sg.clip.url : sg.clip.thumb || '') : '';
                const c = sg.clip, td = c && trimDrag?.kind === 'clip' && trimDrag.id === c.id ? trimDrag : null;
                const dl = td?.side === 'l' ? td.d : 0, dur = sg.duration + (td ? (td.side === 'r' ? td.d : -td.d) : 0);
                const dragging = c && clipDrag?.id === c.id ? clipDrag : null;
                return (
                  <button key={sg.clip?.id || 'end'} type="button" aria-label={c ? `Clip ${sg.index + 1}` : 'Contact card'}
                    onClick={() => { if (clipDragged.current) { clipDragged.current = false; return; } if (sg.clip) setSel(isSel ? null : { kind: 'clip', id: sg.clip.id }); else openTool('camera'); }}
                    onPointerDown={(e) => { if (!c || busy || (e.pointerType !== 'mouse' && !isSel)) return; clipDragged.current = false; e.currentTarget.setPointerCapture(e.pointerId); clipDragRef.current = { id: c.id, x: e.clientX, moved: false }; }}
                    onPointerMove={(e) => { const d = clipDragRef.current; if (!d || !c || d.id !== c.id) return; const dx = e.clientX - d.x; if (Math.abs(dx) > 6) d.moved = true; if (d.moved) setClipDrag({ id: c.id, dx }); }}
                    onPointerUp={(e) => { const d = clipDragRef.current; clipDragRef.current = null; setClipDrag(null); if (!d || !c || !d.moved) return; clipDragged.current = true; const to = dragTo(c.id, e.clientX - d.x); const from = clips.findIndex((q) => q.id === c.id); if (to >= 0 && to !== from) { reorder(from, to); setSel({ kind: 'clip', id: c.id }); setMsg(`Moved the clip to place ${to + 1}. Its own sound and voice lines moved with it.`); } }}
                    onPointerCancel={() => { clipDragRef.current = null; setClipDrag(null); }}
                    className={`absolute inset-y-0.5 overflow-hidden rounded-md border-2 text-left ${isSel ? 'z-10 touch-none border-amber-400' : 'border-white'} ${dragging ? 'z-30 cursor-grabbing opacity-80 shadow-lg' : c ? 'cursor-grab' : ''} ${sg.clip ? 'bg-slate-700' : 'bg-gradient-to-br from-teal-600 to-cyan-700'}`}
                    style={{ left: at(sg.start + dl) + (dragging ? dragging.dx : 0), width: Math.max(8, dur * pps), backgroundImage: bg ? `url(${bg})` : undefined, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x' }}>
                    <span className={`absolute bottom-0.5 rounded bg-black/55 px-1 text-[9px] font-semibold text-white ${isSel ? 'left-4' : 'left-1'}`}>{sg.clip ? `${dur.toFixed(1)}s` : 'Contact card'}</span>
                    {isSel && c && trimHandle('clip', c.id, 'l', c.kind === 'video' ? -(c.trimStart || 0) : Math.min(0, c.duration - c.maxDuration), Math.max(0, c.duration - 0.5))}
                    {isSel && c && trimHandle('clip', c.id, 'r', Math.min(0, 0.5 - c.duration), Math.max(0, c.maxDuration - c.duration))}
                  </button>
                );
              })}
              {dropLine !== null && <div data-testid="clip-drop" className="pointer-events-none absolute -inset-y-1 z-40 w-1 -translate-x-1/2 rounded bg-teal-500" style={{ left: at(dropLine) }} />}
            </div>
            {/* voice-overs (drag to move) */}
            <div className="absolute inset-x-0" style={{ top: 176 + nT * 28, height: 36 }}>
              {speechVoices.length === 0 && empty(`${tap} to add voice-over here`, () => { setSelVoice('new'); openTool('voice'); })}
              {speechVoices.map((v) => pieceEl(v))}
            </div>
            {/* playhead (desktop: moves along the timeline) */}
            {!isMobile && <div ref={headLineRef} className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 bg-slate-900" style={{ left: at(head) }}><span className="absolute -left-[5px] top-0 h-3 w-3 rounded-full bg-slate-900" /></div>}
          </div>
        </div>
        {/* playhead (phones: fixed, the timeline slides under it) */}
        {isMobile && <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-slate-900" style={{ left: half }}><span className="absolute -left-[5px] top-0 h-3 w-3 rounded-full bg-slate-900" /></div>}
      </div>
    </div>
  );
  const toolbarEl = (
    <div className="border-t border-slate-200 bg-white">
      {voiceLong && !sel && (
        <button type="button" onClick={() => openTool('voice')} className="flex w-full items-center gap-1.5 bg-amber-50 px-3 py-1.5 text-left text-xs font-semibold text-amber-900">
          The voice-over is {fmtTime(Math.ceil(overBy))} longer than the video. <span className="ml-auto shrink-0 font-bold text-teal-700 underline">Fit it</span>
        </button>
      )}
      {selClip && moveTo && clips.length > 1 && (
        <div data-testid="move-to" className="flex items-center gap-1.5 overflow-x-auto border-b border-teal-100 bg-teal-50 px-2 py-1.5">
          <span className="shrink-0 text-[11px] font-bold text-teal-900">Put clip {selClipIdx + 1}:</span>
          {[{ to: 0, label: 'At the start', thumb: '' }, ...clips.map((q, k) => ({ q, k })).filter(({ k }) => k !== selClipIdx).map(({ q, k }) => ({ to: k < selClipIdx ? k + 1 : k, label: `After clip ${k + 1}`, thumb: q.kind === 'image' ? q.url : q.thumb || '' }))].map((o) => (
            <button key={o.label} type="button" disabled={o.to === selClipIdx} onClick={() => { reorder(selClipIdx, o.to); setMoveTo(false); setMsg(`Moved the clip to place ${o.to + 1}. Its own sound and voice lines moved with it.`); }}
              className="flex shrink-0 items-center gap-1 rounded-md border border-teal-200 bg-white px-1.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-40">
              {o.thumb && <img src={o.thumb} alt="" className="h-6 w-8 rounded object-cover" />}{o.label}{o.to === selClipIdx ? ' (here now)' : ''}
            </button>
          ))}
          <button type="button" onClick={() => setMoveTo(false)} aria-label="Close Move to" className="ml-auto shrink-0 rounded p-1 text-slate-500 hover:bg-white"><X className="h-4 w-4" /></button>
        </div>
      )}
      {selClip ? (
        <div className="flex items-center gap-0.5 overflow-x-auto px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(undoN > 0 || redoN > 0) && tool('undo', <Undo2 className="h-5 w-5" />, 'Undo', undo, { disabled: !undoN })}
          {(undoN > 0 || redoN > 0) && tool('redo', <Redo2 className="h-5 w-5" />, 'Redo', redo, { disabled: !redoN })}
          {tool('split', <Scissors className="h-5 w-5" />, 'Split', async () => { const id = await splitAt(head); if (id) setSel({ kind: 'clip', id }); })}
          {tool('cutb', <ArrowLeftToLine className="h-5 w-5" />, 'Cut before', () => cutClip(selClip.id, 'before'))}
          {tool('cuta', <ArrowRightToLine className="h-5 w-5" />, 'Cut after', () => cutClip(selClip.id, 'after'))}
          {tool('trim', <SlidersHorizontal className="h-5 w-5" />, selClip.kind === 'video' ? 'Trim' : 'Length', () => openTool('clip'))}
          {selClip.kind === 'image' && tool('cam', <Camera className="h-5 w-5" />, 'Camera', () => openTool('clip'))}
          {tool('left', <ChevronLeft className="h-5 w-5" />, 'Move left', () => move(selClipIdx, -1), { disabled: selClipIdx === 0 })}
          {tool('right', <ChevronRight className="h-5 w-5" />, 'Move right', () => move(selClipIdx, 1), { disabled: selClipIdx === clips.length - 1 })}
          {tool('moveto', <MoveHorizontal className="h-5 w-5" />, 'Move to', () => setMoveTo((m) => !m), { disabled: clips.length < 2 })}
          {fileTool('addafter', 'Add after', selClipIdx)}
          {tool('del', <Trash2 className="h-5 w-5" />, 'Delete', () => delClip(selClipIdx), { danger: true })}
          {tool('done', <Check className="h-5 w-5" />, 'Done', () => setSel(null))}
        </div>
      ) : selVoiceClip ? (
        <div className="flex items-center gap-0.5 overflow-x-auto px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(undoN > 0 || redoN > 0) && tool('undo', <Undo2 className="h-5 w-5" />, 'Undo', undo, { disabled: !undoN })}
          {(undoN > 0 || redoN > 0) && tool('redo', <Redo2 className="h-5 w-5" />, 'Redo', redo, { disabled: !redoN })}
          {tool('vsplit', <Scissors className="h-5 w-5" />, 'Split', () => splitVoice(selVoiceClip))}
          {tool('vcutb', <ArrowLeftToLine className="h-5 w-5" />, 'Cut before', () => cutVoice(selVoiceClip, 'before'))}
          {tool('vcuta', <ArrowRightToLine className="h-5 w-5" />, 'Cut after', () => cutVoice(selVoiceClip, 'after'))}
          {tool('vcopy', <Copy className="h-5 w-5" />, 'Copy here', () => copyVoiceHere(selVoiceClip))}
          {tool('vsave', <BookmarkPlus className="h-5 w-5" />, libBusy === selVoiceClip.id ? 'Saving…' : 'Save to my voices', () => saveVoiceToLib(selVoiceClip), { disabled: !!libBusy })}
          {tool('vmove', selVoiceClip.bg ? <Mic className="h-5 w-5" /> : <Music className="h-5 w-5" />, selVoiceClip.bg ? 'Move to voice' : 'Move to music', () => {
            snap(); patchVoice(selVoiceClip.id, { bg: !selVoiceClip.bg });
            setMsg(selVoiceClip.bg ? 'Moved back to the voice-over row.' : 'Moved to background music: it plays at the music volume and gets quieter while a voice speaks. Drag it on the music row to move it.');
          })}
          {tool('here', <SkipForward className="h-5 w-5" />, 'Start here', () => patchVoice(selVoiceClip.id, { start: Math.min(Math.round(head * 10) / 10, Math.max(0, total - 0.2)) }))}
          {tool('edit', <Mic className="h-5 w-5" />, 'Edit', () => { setSelVoice(selVoiceClip.id); openTool('voice'); })}
          {tool('del', <Trash2 className="h-5 w-5" />, 'Delete', () => delVoice(selVoiceClip.id), { danger: true })}
          {tool('done', <Check className="h-5 w-5" />, 'Done', () => setSel(null))}
        </div>
      ) : (
        <div className="flex items-center gap-0.5 overflow-x-auto px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(undoN > 0 || redoN > 0) && tool('undo', <Undo2 className="h-5 w-5" />, 'Undo', undo, { disabled: !undoN })}
          {(undoN > 0 || redoN > 0) && tool('redo', <Redo2 className="h-5 w-5" />, 'Redo', redo, { disabled: !redoN })}
          {fileTool('add', 'Add clips', -1)}
          {tool('size', <Crop className="h-5 w-5" />, 'Size', () => openTool('size'))}
          {tool('text', <Type className="h-5 w-5" />, 'Text', () => openTool('text'))}
          {tool('logos', <ImagePlus className="h-5 w-5" />, 'Logos', () => openTool('logos'))}
          {tool('design', <Palette className="h-5 w-5" />, 'Design', () => openTool('design'))}
          {tool('fx', <Sparkles className="h-5 w-5" />, 'Effects', () => openTool('fx'))}
          {tool('camera', <Camera className="h-5 w-5" />, 'Camera', () => openTool('camera'))}
          {tool('voice', <Mic className="h-5 w-5" />, 'Add voice', () => { setSelVoice('new'); openTool('voice'); })}
          {tool('music', <Music className="h-5 w-5" />, 'Music', () => openTool('music'))}
          {isAdmin && tool('library', <Upload className="h-5 w-5" />, 'Library', () => openTool('library'))}
        </div>
      )}
    </div>
  );
  const clipEditor = selClip && (
    <div className="space-y-3 text-sm">
      <div className="flex items-center gap-3"><div className="h-12 w-16 shrink-0 rounded bg-slate-200 bg-cover bg-center" style={{ backgroundImage: `url(${selClip.kind === 'image' ? selClip.url : selClip.thumb || ''})` }} /><p className="min-w-0 truncate font-semibold text-slate-800">{selClip.name}</p></div>
      {selClip.kind === 'video' && (selClip.srcDur || 0) > 1.5 && (
        <label className="block"><span className={label}>Skip the first</span><span className="flex items-center gap-2"><input type="range" min={0} max={Math.max(0, Math.floor(((selClip.srcDur || 1) - 1) * 10) / 10)} step={0.1} value={selClip.trimStart || 0} onChange={(e) => setTrim(selClipIdx, Number(e.target.value))} className="flex-1 accent-teal-600" /><b className="w-12 text-right tabular-nums">{(selClip.trimStart || 0).toFixed(1)}s</b></span></label>
      )}
      <label className="block"><span className={label}>{selClip.kind === 'image' ? 'Show for' : 'Use'}</span><span className="flex items-center gap-2"><input type="range" min={1} max={selClip.kind === 'image' ? 20 : Math.max(1, Math.floor(selClip.maxDuration * 2) / 2)} step={0.5} value={selClip.duration} onChange={(e) => setDur(selClipIdx, Number(e.target.value))} className="flex-1 accent-teal-600" /><b className="w-12 text-right tabular-nums">{selClip.duration.toFixed(1)}s</b></span></label>
      {selClip.kind === 'video' && (() => {
        const src = Math.min(VIDEO_MAX, Math.max(1, Math.floor((selClip.srcDur || selClip.maxDuration) * 10) / 10));
        const whole = (selClip.trimStart || 0) < 0.05 && selClip.duration >= src - 0.05;
        return (
          <div className="flex items-center justify-between gap-2">
            <button type="button" disabled={whole} onClick={() => { snap(); setClips((list) => list.map((c) => (c.id === selClip.id ? { ...c, trimStart: 0, duration: src, maxDuration: src } : c))); }}
              className="rounded-lg border border-teal-300 px-2.5 py-1 text-xs font-bold text-teal-700 hover:bg-teal-50 disabled:opacity-40">Use the whole video</button>
            <span className="text-[11px] text-slate-500">{whole ? `Using the full length (${src.toFixed(1)}s).` : `Original length: ${src.toFixed(1)}s. Or drag the clip's edge on the track.`}</span>
          </div>
        );
      })()}
      {selClip.kind === 'image' && (
        <div className="space-y-2 rounded-lg border border-slate-200 p-2.5">
          {(selClip.parts?.length || 0) > 0 && (<>
            <span className={label}>{1 + selClip.parts!.length} photos in this frame</span>
            <div className="flex gap-1.5">{[selClip.url, ...selClip.parts!.map((x) => x.url)].map((u, k) => <img key={k} src={u} alt="" className="h-10 w-14 rounded object-cover" />)}</div>
            <div className="grid grid-cols-4 gap-1.5">{([['auto', 'Auto'], ['row', 'Side by side'], ['col', 'Top & bottom'], ['big', 'One big']] as const).map(([k, n]) => <button key={k} type="button" onClick={() => patchClip(selClip.id, { layout: k })} className={opt((selClip.layout || 'auto') === k)}>{n}</button>)}</div>
            <div className="grid grid-cols-2 gap-1.5">{([['one', 'Slide in one by one'], ['all', 'All together']] as const).map(([k, n]) => <button key={k} type="button" onClick={() => patchClip(selClip.id, { partAnim: k })} className={opt((selClip.partAnim || 'one') === k)}>{n}</button>)}</div>
          </>)}
          <span className={label}>Picture size</span>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" onClick={() => patchClip(selClip.id, { fit: 'fill' })} className={opt((selClip.fit || 'fill') === 'fill')}>Fill the frame</button>
            <button type="button" onClick={() => patchClip(selClip.id, { fit: 'whole' })} className={opt(selClip.fit === 'whole')}>Show the whole picture</button>
          </div>
          <p className="text-[11px] text-slate-500">{selClip.fit === 'whole' ? 'Nothing is cut off - good for floor plans and brochures.' : 'Fills the frame; the edges may be cut off. Use "Show the whole picture" for plans.'}</p>
          {selClip.fit === 'whole' && <label className="block"><span className={label}>Size</span><span className="flex items-center gap-2"><input type="range" min={0.5} max={1} step={0.02} value={selClip.size ?? 0.92} onChange={(e) => patchClip(selClip.id, { size: Number(e.target.value) })} className="flex-1 accent-teal-600" aria-label="Picture size" /><span className="w-10 text-right text-xs text-slate-600">{Math.round((selClip.size ?? 0.92) * 100)}%</span></span></label>}
          {(selClip.fit === 'whole' || (selClip.parts?.length || 0) > 0) && <div><span className={label}>Background</span><div className="grid grid-cols-3 gap-1.5">{(((selClip.parts?.length || 0) > 0 ? [['white', 'White'], ['theme', 'Your colour'], ['blur', 'Dark']] : [['blur', 'Blurred photo'], ['white', 'White'], ['theme', 'Your colour']]) as Array<[NonNullable<Clip['fitBg']>, string]>).map(([k, n]) => <button key={k} type="button" onClick={() => patchClip(selClip.id, { fitBg: k })} className={opt((selClip.fitBg || ((selClip.parts?.length || 0) > 0 ? 'white' : 'blur')) === k)}>{n}</button>)}</div></div>}
          <div className="flex flex-wrap gap-2 pt-1">
            {(selClip.parts?.length || 0) < 2 && clips[selClipIdx + 1]?.kind === 'image' && <button type="button" onClick={() => { snap(); joinNext(selClip.id); }} className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-100"><Plus className="h-3.5 w-3.5" /> Put the next photo in this frame</button>}
            {(selClip.parts?.length || 0) > 0 && <button type="button" onClick={() => { snap(); splitParts(selClip.id); }} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Split them apart</button>}
          </div>
        </div>
      )}
      {selClip.kind === 'image' && !(selClip.parts?.length) && (
        <div><span className={label}>Camera move</span>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">{CAM_MOVES.map(([k, n, d]) => <button key={k} type="button" title={d} onClick={() => { setMove(selClipIdx, k); setAllMove('mixed'); }} className={opt((selClip.move || 'auto') === k)}>{n}</button>)}</div>
        </div>
      )}
      {selClipIdx > 0 && (
        <div><span className={label}>Change into this clip</span>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">{([['', 'Same as all', 'Use the change chosen for all clips (Camera & ending)']] as Array<[string, string, string]>).concat(TRANSITIONS).map(([k, n, d]) => <button key={k || 'all'} type="button" title={d} aria-label={`Change into this clip: ${n}`} onClick={() => { snap(); patchClip(selClip.id, { trans: k || undefined }); }} className={opt((selClip.trans || '') === k)}>{n}</button>)}</div>
        </div>
      )}
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">Drag the yellow handles at the ends of a selected clip or voice-over to make it shorter. Cut before / Cut after removes the part of the clip before or after the playhead. To cut out a part in the middle: put the playhead where it starts and {tap.toLowerCase()} <b>Split</b>, move to where it ends and {tap.toLowerCase()} <b>Split</b> again, then select the middle piece and {tap.toLowerCase()} <b>Delete</b>.</p>
    </div>
  );
  const dirBusy = aiBusy === 'director' || (aiBusy === 'director-voice' && !dirPending);
  // reference library: load it, and (admin) add / remove videos
  const loadRefs = () => fetch(`${API_BASE}/ads/references`, { headers: authHeader() }).then((r) => (r.ok ? r.json() : { references: [] })).then((d) => setRefs(Array.isArray(d.references) ? d.references : [])).catch(() => setRefs((l) => l || []));
  useEffect(() => { loadRefs(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Gemini is watching a new reference video: check again every few seconds until its style is read
  const refPolls = useRef(0);
  useEffect(() => {
    if (!refs?.some((v) => v.styleStatus === 'pending') || refBusy.startsWith('style-') || refPolls.current >= 40) return;
    const id = window.setTimeout(() => { refPolls.current += 1; loadRefs(); }, 8000);
    return () => window.clearTimeout(id);
  }, [refs, refBusy]); // eslint-disable-line react-hooks/exhaustive-deps
  const readAllStyles = async () => { for (const v of (refs || []).filter((x) => x.styleStatus !== 'ready' && x.styleStatus !== 'pending')) await analyseRef(v); };
  const analyseRef = async (v: RefVideo) => {
    setRefBusy(`style-${v.id}`);
    setRefs((l) => (l || []).map((x) => (x.id === v.id ? { ...x, styleStatus: 'pending' } : x)));
    try {
      const r = await fetch(`${API_BASE}/admin/ad-references/${v.id}/analyse`, { method: 'POST', headers: authHeader() });
      const d = await r.json().catch(() => ({}));
      setRefs((l) => (l || []).map((x) => (x.id === v.id ? (d.reference || { ...x, styleStatus: 'failed' }) : x)));
      if (!r.ok) throw new Error(d.error || 'Could not read the style of this video.');
      setMsg(`Read the style of "${v.title}". The AI Director will follow it.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not read the style of this video.'); }
    finally { setRefBusy(''); }
  };
  useEffect(() => { if (refs && refId && !refs.some((v) => v.id === refId)) setRefId(''); }, [refs, refId]);
  const uploadRef = async () => {
    const picked = refForm.file; if (!picked) return;
    setRefBusy('upload'); setMsg('');
    try {
      // videos over 20 MB are made smaller on this computer first (up to 500 MB)
      setRefPct(0);
      const f = picked.size > 20 * 1024 * 1024 ? (setRefBusy('compress'), await compressAdVideo(picked, setRefPct)) : picked;
      setRefBusy('upload');
      const { frames, secs } = await grabFrames(f).catch(() => { throw new Error('Could not open this video. Use an MP4, WebM or MOV file.'); });
      const fd = new FormData();
      fd.append('file', f); fd.append('title', refForm.title.trim() || picked.name.replace(/\.[^.]+$/, '')); fd.append('notes', refForm.notes.trim());
      fd.append('seconds', String(Math.round(secs * 10) / 10)); fd.append('frames', JSON.stringify(frames));
      const r = await fetch(`${API_BASE}/admin/ad-references`, { method: 'POST', headers: authHeader(), body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.reference) throw new Error(d.error || 'Could not upload the video. Please try again.');
      setRefs((l) => [d.reference, ...(l || [])]);
      // also put its sound in the music library (when asked)
      if (refForm.music) {
        setRefBusy('music');
        const name = (refForm.title.trim() || picked.name.replace(/\.[^.]+$/, '')).slice(0, 70);
        try {
          const buf = await ac().decodeAudioData(await f.arrayBuffer());
          const ch = buf.getChannelData(0); let peak = 0; for (let i = 0; i < ch.length; i += 50) peak = Math.max(peak, Math.abs(ch[i]));
          if (peak < 0.01) throw new Error('silent');
          const wav = toWav(buf, Math.min(buf.duration, 150));
          const md = new FormData(); md.append('file', new File([wav], `${name}.wav`, { type: 'audio/wav' })); md.append('title', `${name} (music)`); md.append('mood', 'From reference');
          const mr = await fetch(`${API_BASE}/admin/ad-music`, { method: 'POST', headers: authHeader(), body: md });
          const mdj = await mr.json().catch(() => ({}));
          if (!mr.ok || !mdj.track) throw new Error(mdj.error || 'upload');
          setUploaded((u) => [mdj.track, ...u]);
          setMsg(`Added "${name}" to the reference library, and its sound to the Music library as "${name} (music)".`);
        } catch (e) {
          setMsg(`Added "${name}" to the reference library. ${e instanceof Error && e.message === 'silent' ? 'This video has no sound, so nothing was added to the Music library.' : e instanceof Error && /MB|Use an/.test(e.message) ? e.message : 'Could not take the sound out of this video for the Music library.'}`);
        }
      }
      setRefForm({ title: '', notes: '', file: null, music: false });
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not upload the video.'); }
    finally { setRefBusy(''); }
  };
  const removeRef = async (v: RefVideo) => {
    if (!window.confirm(`Remove the reference video "${v.title}"?`)) return;
    setRefBusy(v.id);
    try {
      const r = await fetch(`${API_BASE}/admin/ad-references/${v.id}`, { method: 'DELETE', headers: authHeader() });
      if (!r.ok) throw new Error();
      setRefs((l) => (l || []).filter((x) => x.id !== v.id)); if (refId === v.id) setRefId('');
    } catch { setMsg('Could not remove the reference video.'); }
    finally { setRefBusy(''); }
  };
  const refLibrary = (isAdmin || (refs && refs.length > 0)) && (
    <div id="ad-ref-library" className="scroll-mt-20 space-y-2 rounded-lg border border-indigo-100 bg-indigo-50/40 p-3">
      <div className="flex items-center gap-2"><span className={label}>AD Reference Library</span>
        {isAdmin && (refs || []).some((v) => v.styleStatus !== 'ready' && v.styleStatus !== 'pending') && <button type="button" onClick={readAllStyles} disabled={!!refBusy} className="rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white disabled:opacity-40">{refBusy.startsWith('style-') ? 'Reading styles…' : `Read style of ${(refs || []).filter((v) => v.styleStatus !== 'ready' && v.styleStatus !== 'pending').length} video(s)`}</button>}
        {refId && <button type="button" onClick={() => setRefId('')} className="ml-auto text-xs font-semibold text-teal-700">No reference</button>}</div>
      <p className="text-[11px] text-slate-500">Optional: pick an example ad. The AI copies its style (pace, changes between shots, camera moves, text animation, colours, music mood) with your own photos and details.</p>
      {refs === null ? <p className="text-xs text-slate-500">Loading reference videos…</p> : refs.length === 0 ? <p className="text-xs text-slate-500">No reference videos yet. Add one below; builders will see it here.</p> : (
        <div className="flex max-h-[22rem] flex-wrap gap-2 overflow-y-auto">
          {refs.map((v) => { const on = refId === v.id; return (
            <div key={v.id} className={`flex w-min min-w-[8rem] max-w-full flex-col overflow-hidden rounded-lg border-2 bg-white ${on ? 'border-indigo-600' : 'border-slate-200'}`}>
              {refWatch === v.id
                ? <video src={v.url} controls autoPlay playsInline className="h-56 w-auto max-w-[calc(100vw-5rem)] bg-black object-contain" />
                : <button type="button" aria-pressed={on} aria-label={`Use ${v.title} as the reference`} onClick={() => setRefId(on ? '' : v.id)} className="relative flex h-56 justify-center bg-slate-200">
                    {v.thumb ? <img src={v.thumb} alt="" className="h-56 w-auto max-w-[calc(100vw-5rem)] object-cover" /> : <span className="block h-56 w-32" />}
                    {on && <span className="absolute right-1 top-1 rounded-full bg-indigo-600 p-0.5 text-white"><Check className="h-3.5 w-3.5" /></span>}
                  </button>}
              <div className="flex w-0 min-w-full items-center gap-1.5 px-2 py-1 text-[11px]">
                <button type="button" onClick={() => setRefId(on ? '' : v.id)} title={v.notes || v.title} className={`min-w-0 flex-1 truncate text-left font-semibold ${on ? 'text-indigo-700' : 'text-slate-700'}`}>{v.title}{v.seconds ? ` · ${Math.round(v.seconds)}s` : ''}</button>
                <button type="button" onClick={() => setRefWatch(refWatch === v.id ? '' : v.id)} className="shrink-0 font-semibold text-teal-700">{refWatch === v.id ? 'Close' : 'Watch'}</button>
                {isAdmin && <button type="button" onClick={() => removeRef(v)} disabled={refBusy === v.id} aria-label={`Remove ${v.title}`} className="shrink-0 text-red-600 disabled:opacity-40"><Trash2 className="h-3.5 w-3.5" /></button>}
              </div>
              {(isAdmin || v.styleStatus === 'ready' || refId === v.id) && (
                <div className="w-0 min-w-full space-y-1 px-2 pb-2 text-[10px] leading-snug text-slate-500">
                  <p className="line-clamp-3" title={v.styleSummary || ''}>{v.styleStatus === 'ready' ? <><b className="text-emerald-700">✓ Style read:</b> {v.styleSummary || 'cuts, text animation and camera speed'}</> : v.styleStatus === 'pending' ? 'Watching the video to learn its style…' : !isAdmin ? 'Style not read yet - the AI follows its title, notes and pictures.' : v.styleStatus === 'failed' ? <span className="text-red-600">Could not read its style{v.styleError ? ': ' + v.styleError : '.'}</span> : v.styleStatus === 'none' ? 'Style not read - GEMINI_API_KEY is not set on the server.' : 'Style not read yet.'}</p>
                  {isAdmin && v.styleStatus !== 'pending' && <button type="button" onClick={() => analyseRef(v)} disabled={!!refBusy} aria-label={`Read the style of ${v.title}`} className={`w-full rounded-md px-2 py-1 text-[11px] font-bold disabled:opacity-40 ${v.styleStatus === 'ready' ? 'border border-indigo-200 text-indigo-700' : 'bg-indigo-600 text-white'}`}>{v.styleStatus === 'ready' ? 'Read style again' : 'Read style'}</button>}
                </div>
              )}
            </div>); })}
        </div>
      )}
      {isAdmin && (
        <div className="space-y-1.5 rounded-md border border-dashed border-indigo-200 bg-white p-2">
          <span className="text-xs font-bold text-indigo-800">Admin: add a reference video</span>
          <input value={refForm.title} onChange={(e) => setRefForm((f) => ({ ...f, title: e.target.value.slice(0, 80) }))} placeholder="Name, e.g. Luxury launch - fast cuts" aria-label="Reference video name" className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
          <input value={refForm.notes} onChange={(e) => setRefForm((f) => ({ ...f, notes: e.target.value.slice(0, 400) }))} placeholder="Style notes for the AI (optional), e.g. quick cuts, gold text, calm music" aria-label="Reference style notes" className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
          <div className="flex flex-wrap items-center gap-2">
            <input type="file" accept="video/mp4,video/webm,video/quicktime" aria-label="Reference video file" onChange={(e) => setRefForm((f) => ({ ...f, file: e.target.files?.[0] || null }))} className="min-w-0 flex-1 text-xs" />
            <button type="button" onClick={uploadRef} disabled={!refForm.file || refBusy === 'upload' || refBusy === 'compress' || refBusy === 'music'} className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"><Upload className="h-3.5 w-3.5" /> {refBusy === 'compress' ? `Making it smaller… ${refPct}%` : refBusy === 'upload' ? 'Uploading…' : refBusy === 'music' ? 'Adding the music…' : 'Add to library'}</button>
          </div>
          <p className="text-[11px] text-slate-500">MP4, WebM or MOV, up to 500 MB. Videos over 20 MB are made smaller on this computer before uploading (keep this tab open; it takes about as long as the video).</p>
          <label className="flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" checked={refForm.music} onChange={(e) => setRefForm((f) => ({ ...f, music: e.target.checked }))} className="mt-0.5 accent-indigo-600" aria-label="Also add its sound to the Music library" /> <span>Also add its sound to the Music library (up to 2.5 min). Use this only when the sound is music without talking, and you may use that music.</span></label>
          {refForm.file && <p className="text-[11px] text-slate-600">Chosen: {(refForm.file.size / 1024 / 1024).toFixed(1)} MB{refForm.file.size > 20 * 1024 * 1024 ? ' - will be made smaller first' : ''}</p>}
        </div>
      )}
    </div>
  );
  const directorPanel = (
    <div className="space-y-3">
      {refLibrary}
      {(prevs.length > 0 || saveSt.state === 'saving') && (
        <div data-testid="prev-videos" className="rounded-lg border border-indigo-100 bg-indigo-50/40 p-2.5">
          <button type="button" onClick={() => setHistOpen((v) => !v)} aria-expanded={histOpen} className="flex w-full items-center gap-2 text-left">
            <Film className="h-4 w-4 text-indigo-700" />
            <span className="text-sm font-bold text-indigo-900">Previous video{prevs.length > 1 ? 's' : ''}</span>
            <span className="truncate text-[11px] text-slate-500">{prevs[0] ? `${prevs[0].title} - open it again, with all its steps` : 'saving…'}</span>
            <ChevronDown className={`ml-auto h-4 w-4 shrink-0 text-slate-500 transition-transform ${histOpen ? 'rotate-180' : ''}`} />
          </button>
          {saveSt.state === 'saving' && <p className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-indigo-800"><span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" /> Saving "{saveSt.title}" to your account… {saveSt.done} of {saveSt.total} files</p>}
          {saveSt.state === 'failed' && history?.[0]?.id === saveSt.key && <p className="mt-1.5 text-[11px] text-red-700">Could not save "{saveSt.title}" to your account: {saveSt.error} It is kept on this device. <button type="button" onClick={() => { uploadPrev(saveSt.key); }} className="font-bold underline">Try again</button></p>}
          {histOpen && <div className="mt-2 space-y-1.5">
            {prevs.map((h) => (
              <div key={h.key + h.account} className="flex items-center gap-2 rounded-md bg-white p-1.5 text-sm ring-1 ring-slate-200">
                {h.thumb ? <img src={h.thumb} alt="" className="h-10 w-10 shrink-0 rounded object-cover" /> : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-slate-100"><Film className="h-4 w-4 text-slate-400" /></span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-slate-800">{h.title}</span>
                  <span className="block text-[11px] text-slate-500">{new Date(h.savedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · {h.clips} clip{h.clips === 1 ? '' : 's'}{h.seconds ? ` · ${fmtTime(h.seconds)}` : ''} · {h.account ? (h.local ? 'in your account and on this device' : 'in your account') : 'on this device'}</span>
                </span>
                <button type="button" onClick={() => { openPrev(h); }} disabled={busy || !!prevBusy} aria-label={`Open ${h.title}`} className="shrink-0 rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">{prevBusy === h.key ? 'Opening…' : 'Open'}</button>
                <button type="button" onClick={() => { removePrev(h); }} disabled={!!prevBusy} aria-label={`Remove ${h.title} from Previous videos`} className="shrink-0 rounded p-1 text-slate-400 hover:text-red-600"><X className="h-4 w-4" /></button>
              </div>
            ))}
            <p className="text-[11px] text-slate-500">"New video" keeps the video you are making here (only the last one), on this device and in your account - so you can open it on any phone or computer you sign in on.</p>
          </div>}
        </div>
      )}
      {projects === null ? <p className="text-xs text-slate-500">Looking for your projects…</p> : projects.length > 0 && (
        <div className="space-y-2 rounded-lg border border-fuchsia-100 bg-fuchsia-50/40 p-3">
          <label className="block"><span className={label}>Use photos from your project</span>
            <select value={projId} onChange={(e) => chooseProject(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">- Choose a project -</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.place ? ` · ${p.place}` : ''}</option>)}
            </select>
          </label>
          {proj && (<>
            {gridMedia.length > 0 && <>
              <div className="flex items-center gap-2 text-xs text-slate-600"><span>Tick the ones to use ({projPick.length} of {gridMedia.length})</span>
                <button type="button" onClick={() => setProjPick(gridMedia.slice(0, MAX_CLIPS).map((m) => m.url))} className="ml-auto font-semibold text-teal-700">All</button>
                <button type="button" onClick={() => setProjPick([])} className="font-semibold text-teal-700">None</button></div>
              <div className="grid max-h-56 grid-cols-4 gap-1.5 overflow-y-auto sm:grid-cols-5">
                {gridMedia.map((m) => { const on = projPick.includes(m.url); return (
                  <button key={m.url} type="button" title={m.label} aria-pressed={on} onClick={() => setProjPick((l) => (on ? l.filter((x) => x !== m.url) : [...l, m.url]))} className={`relative aspect-square overflow-hidden rounded-md border-2 bg-slate-200 ${on ? 'border-fuchsia-600' : 'border-transparent opacity-60'}`}>
                    <img src={mediaSrc(m.url)} alt={m.label} loading="lazy" className="h-full w-full object-cover" />
                    <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 text-[10px] text-white">{m.label}</span>
                    {on && <span className="absolute right-0.5 top-0.5 rounded-full bg-fuchsia-600 p-0.5 text-white"><Check className="h-3 w-3" /></span>}
                  </button>); })}
              </div>
              <button type="button" onClick={() => { addProjectMedia(); }} disabled={(!projPick.length && !broPick.length) || aiBusy === 'project'} className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-300 bg-white px-3 py-1.5 text-xs font-bold text-fuchsia-700 hover:bg-fuchsia-50 disabled:opacity-50">{aiBusy === 'project' ? <><span className="h-3 w-3 animate-spin rounded-full border-2 border-fuchsia-600 border-t-transparent" /> Adding…</> : <><ImagePlus className="h-3.5 w-3.5" /> Add {projPick.length + broPick.length} to the video</>}</button>
            </>}
            {proj.brochure && (
              <div data-testid="bro-images" className="space-y-1.5 rounded-lg border border-fuchsia-200 bg-white p-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-700">Floor plans & amenities from the brochure</span>
                  <button type="button" onClick={() => { findBrochureImages(); }} disabled={!!aiBusy} className="ml-auto inline-flex items-center gap-1 rounded-full bg-fuchsia-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-fuchsia-700 disabled:opacity-50">
                    {aiBusy === 'brochure' ? <><span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" /> Looking…</> : <><Sparkles className="h-3 w-3" /> {broFinds ? 'Look again' : 'Find in brochure'}</>}
                  </button>
                </div>
                {aiBusy === 'brochure' && broStep && <p className="text-[11px] text-slate-500">{broStep}</p>}
                {!broFinds && aiBusy !== 'brochure' && <p className="text-[11px] text-slate-500">The AI looks through every page of the brochure and cuts out each floor plan and amenity picture, to use in the video like your photos.</p>}
                {broFinds && broFinds.length > 0 && <>
                  <div className="flex items-center gap-2 text-[11px] text-slate-600"><span>Tick the ones to use ({broPick.length} of {broFinds.length})</span>
                    <button type="button" onClick={() => setBroPick(broFinds.map((x) => x.key))} className="ml-auto font-semibold text-teal-700">All</button>
                    <button type="button" onClick={() => setBroPick([])} className="font-semibold text-teal-700">None</button></div>
                  <div className="grid max-h-56 grid-cols-4 gap-1.5 overflow-y-auto sm:grid-cols-5">
                    {broFinds.map((b) => { const on = broPick.includes(b.key); return (
                      <button key={b.key} type="button" title={b.label} aria-pressed={on} aria-label={`${b.kind === 'plan' ? 'Plan' : 'Amenity'}: ${b.label}`} onClick={() => setBroPick((l) => (on ? l.filter((x) => x !== b.key) : [...l, b.key]))} className={`relative aspect-square overflow-hidden rounded-md border-2 bg-white ${on ? 'border-fuchsia-600' : 'border-transparent opacity-60'}`}>
                        <img src={b.url} alt={b.label} className={`h-full w-full ${b.kind === 'plan' ? 'object-contain' : 'object-cover'}`} />
                        <span className={`absolute left-0.5 top-0.5 rounded px-1 text-[9px] font-bold text-white ${b.kind === 'plan' ? 'bg-indigo-600' : 'bg-emerald-600'}`}>{b.kind === 'plan' ? 'PLAN' : 'AMENITY'}</span>
                        <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 text-[10px] text-white">{b.label}</span>
                        {on && <span className="absolute right-0.5 top-0.5 rounded-full bg-fuchsia-600 p-0.5 text-white"><Check className="h-3 w-3" /></span>}
                      </button>); })}
                  </div>
                  {proj.media.length === 0 ? <button type="button" onClick={() => { addProjectMedia(); }} disabled={(!projPick.length && !broPick.length) || aiBusy === 'project'} className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-300 bg-white px-3 py-1.5 text-xs font-bold text-fuchsia-700 hover:bg-fuchsia-50 disabled:opacity-50">{aiBusy === 'project' ? <><span className="h-3 w-3 animate-spin rounded-full border-2 border-fuchsia-600 border-t-transparent" /> Adding…</> : <><ImagePlus className="h-3.5 w-3.5" /> Add {projPick.length + broPick.length} to the video</>}</button> : <p className="text-[11px] text-slate-500">Added together with the project photos ticked above (or when you press Create my ad). Plans show the whole picture, nothing cut off.</p>}
                </>}
              </div>
            )}
            {walkFinder}
            {logoFinder}
            {proj.brochure && <label className="flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" checked={useBrochure} onChange={(e) => setUseBrochure(e.target.checked)} className="mt-0.5" /> <span>Read the project brochure for details (sizes, amenities, location). <a href={mediaSrc(proj.brochure)} target="_blank" rel="noreferrer" className="font-semibold text-teal-700 underline">Open brochure</a></span></label>}
          </>)}
        </div>
      )}
      <p className="text-sm text-slate-600">Claude AI looks at your photos and project details and makes the whole ad: the order, time and camera move for each photo, the headline and offer text, colours, music and a voice-over in your language. You can change everything after.</p>
      <label className="block"><span className={label}>Anything the AI should know? (optional)</span>
        <textarea value={dirNotes} onChange={(e) => setDirNotes(e.target.value.slice(0, 800))} rows={3} placeholder="e.g. 2 & 3 BHK flats near ORR, gated community, launch offer till 31 Jan" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
      </label>
      <div><span className={label}>Video length</span>
        <div className="grid grid-cols-4 gap-1.5">{DIRECTOR_LENGTHS.map(([n, t]) => <button key={n} type="button" onClick={() => setDirLen(n)} className={opt(dirLen === n)}>{t}</button>)}</div>
      </div>
      <label className="block"><span className={label}>Voice-over language</span>
        <select value={aiLang} onChange={(e) => setAiLang(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">{AI_LANGS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
      </label>
      <div><span className={label}>Voice-over</span>
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" onClick={() => setDirReview(true)} className={opt(dirReview)}>Check the script first</button>
          <button type="button" onClick={() => setDirReview(false)} className={opt(!dirReview)}>Make everything automatically</button>
        </div>
        <p className="mt-1 text-[11px] text-slate-500">{dirReview ? 'The AI stops after writing the script, so you can read and change it before the voice-over is made.' : 'The AI makes the voice-over straight away. You can still change the script later in Voice-over.'}</p>
      </div>
      <p className="text-xs text-slate-500">Uses the project name, offer and phone number from "Text on the video" if you filled them in.</p>
      {dirMade && !dirBusy && <p className="rounded-md bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800 ring-1 ring-emerald-200">Your video and script are already made - <b>Create my ad</b> keeps them and goes straight to the voice-over. For a new plan from the AI, press <b>Make a new video &amp; script</b>.</p>}
      <button type="button" onClick={() => { runDirector(); }} disabled={dirBusy || aiBusy === 'project' || aiBusy === 'brochure' || (!clips.length && !projPick.length && !broPick.length)} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-br from-fuchsia-600 to-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:from-fuchsia-700 hover:to-indigo-700 disabled:opacity-60">
        {dirBusy ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> {aiBusy === 'director' ? 'AI Director is planning your ad… (up to a minute)' : 'Making the voice-over…'}</> : <><Wand2 className="h-4 w-4" /> Create my ad</>}
      </button>
      {dirMade && !dirBusy && <button type="button" onClick={() => { if (window.confirm('Make a new video and script with the AI? The order, timing, text and script you have now will be replaced (Undo brings them back).')) runDirector(true); }} disabled={aiBusy === 'project' || !clips.length} className="w-full rounded-lg border border-fuchsia-300 bg-white px-4 py-2 text-sm font-bold text-fuchsia-700 hover:bg-fuchsia-50 disabled:opacity-60">Make a new video &amp; script</button>}
      {dirStep > 0 && (
        <ol className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
          {[`Making the video from your photos (order, timing, camera moves, text)`, `Writing the script from your photos in ${(AI_LANGS.find(([k]) => k === aiLang) || ['', 'English'])[1]}`, 'Adding background music', 'Making the voice-over'].map((t, k) => {
            const n = k + 1, done = dirStep > n, now = dirStep === n, waiting = now && Boolean(dirPending) && aiBusy !== 'director-voice';
            return <li key={t} className={`flex items-center gap-2 ${done ? 'text-teal-700' : waiting ? 'font-semibold text-amber-700' : now ? 'font-semibold text-slate-900' : 'text-slate-400'}`}>
              {done ? <Check className="h-4 w-4 shrink-0" /> : waiting ? <span className="h-4 w-4 shrink-0 rounded-full border-2 border-amber-500 bg-amber-100" /> : now ? <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-fuchsia-600 border-t-transparent" /> : <span className="h-4 w-4 shrink-0 rounded-full border-2 border-slate-300" />}
              <span>{n}. {t}{waiting ? ' - waiting for you to check the script below' : ''}</span></li>;
          })}
        </ol>
      )}
      {dirPending && (
        <div className="space-y-2 rounded-lg border-2 border-amber-300 bg-amber-50/60 p-3">
          <div className="flex items-center gap-2"><p className="text-sm font-bold text-slate-900">Check the script</p>
            <button type="button" onClick={() => setDirMin((v) => !v)} aria-expanded={!dirMin} className="ml-auto inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-amber-100">{dirMin ? <><ChevronDown className="h-3.5 w-3.5" /> Show</> : <><ChevronUp className="h-3.5 w-3.5" /> Minimize</>}</button></div>
          {dirMin ? <p className="text-xs text-slate-600">Script and voice choice hidden. Press <b>Show</b> to read or change them, or make the voice-over now.</p> : <>
          <p className="text-xs text-slate-600">{dirPending.done.replace(/ Play it, then change anything you like\.$/, '')} Read the voice-over below and change any line if needed. The video is already made - you can also play it now.</p>
          {dirPending.sceneMode ? sceneRows : <textarea value={script} onChange={(e) => { setScript(e.target.value.slice(0, SCRIPT_MAX)); setScriptBefore(''); }} rows={5} aria-label="Voice-over script" className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" />}
          {(() => {
            // choose the voice before it is made: hear each one say the first line of this script
            const first = ((dirPending.sceneMode ? scenes.map((x) => x.line) : [script]).find((x) => x.trim()) || '').trim();
            const line = first.length <= 160 ? first : first.slice(0, 160).replace(/\s+\S*$/, '');
            const groups: Array<['ads' | 'female' | 'male' | 'mine', string]> = [['ads', 'Ad voices ★'], ['female', 'Female'], ['male', 'Male'], ['mine', 'My voice']];
            const g = aiGender as 'ads' | 'female' | 'male' | 'mine';
            return (
              <div className="space-y-2 rounded-md border border-amber-200 bg-white p-2.5">
                <p className="text-xs font-bold text-slate-800">Choose the voice <span className="font-normal text-slate-500">- press ▶ to hear it say your first line</span></p>
                <div className="grid grid-cols-4 gap-1.5">{groups.map(([k, n]) => <button key={k} type="button" onClick={() => { setAiGender(k); if (k === 'mine') return; const v = AI_VOICES[k][0][0]; setAiVoice(v); if (AD_VOICE_LANG[v]) setAiLang(AD_VOICE_LANG[v]); }} className={opt(g === k)}>{n}</button>)}</div>
                {g === 'mine' ? (
                  <div data-testid="dir-my-voice" className="space-y-2 rounded-lg bg-slate-50 p-2 text-xs">
                    {myVoice === undefined && <p className="text-slate-500">Checking your voice…</p>}
                    {myVoice && !mvRedo && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-bold text-teal-800">✓ Your voice is ready</span>
                        <span className="text-slate-500">saved {new Date(myVoice.createdAt).toLocaleDateString()}</span>
                        <button type="button" onClick={() => setMvRedo(true)} className="ml-auto font-semibold text-teal-700 underline">Use another voice</button>
                      </div>
                    )}
                    {myVoice !== undefined && (!myVoice || mvRedo) && <>
                      <p className="text-slate-700">Pick a voice from My voice library. The AI learns how it sounds - its pitch and tone - and speaks your scene script in it.</p>
                      {libClone('My voice library (6 seconds or more):') || <p className="text-slate-500">My voice library is empty. Save a voice first: click a voice piece on the voice-over row and press "Save to my voices". Or record your voice in Voice-over → AI voice → My voice.</p>}
                      {mvSaveJsx}
                      {mvRedo && myVoice && <button type="button" onClick={() => { setMvRedo(false); setMvFrom(''); if (mvSample) URL.revokeObjectURL(mvSample.url); setMvSample(null); }} className="font-semibold text-slate-500 underline">Keep my current voice</button>}
                    </>}
                    <p className="text-[11px] text-slate-500">Up to {MY_SCRIPT_MAX} letters of script in your own voice.</p>
                  </div>
                ) : (
                  <div className={`grid gap-1.5 ${g === 'ads' ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
                    {AI_VOICES[g].map(([id, n]) => (
                      <div key={id} className={`flex items-center overflow-hidden rounded-lg border ${aiVoice === id ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                        <button type="button" onClick={() => { setAiVoice(id); if (AD_VOICE_LANG[id]) setAiLang(AD_VOICE_LANG[id]); }} aria-pressed={aiVoice === id} className="min-w-0 flex-1 truncate py-1.5 pl-2 text-left text-xs font-semibold">{n}</button>
                        <button type="button" onClick={() => playSample(id, line)} disabled={!!aiBusy} title={`Hear ${n}`} aria-label={`Hear ${n} say your first line`} className="px-2 py-1.5 disabled:opacity-50">
                          {aiBusy === 'sample:' + id ? <span className="block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Play className="h-3 w-3" />}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {g !== 'mine' && <div><span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Pitch</span>
                  <div className="mt-0.5 grid grid-cols-5 gap-1">{PITCHES.map(([v, n]) => <button key={v} type="button" onClick={() => setAiPitch(v)} aria-label={`Pitch: ${n}`} className={`${opt(aiPitch === v)} !px-1 text-[11px]`}>{n}</button>)}</div></div>}
                <div><span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Speed</span>
                  <div className="mt-0.5 grid grid-cols-3 gap-1">{([[0.85, 'Slow'], [1, 'Normal'], [1.15, 'Fast']] as Array<[number, string]>).map(([v, n]) => <button key={v} type="button" onClick={() => setAiPace(v)} aria-label={`Speed: ${n}`} className={`${opt(aiPace === v)} text-[11px]`}>{n}</button>)}</div></div>
                {g !== 'mine' && <button type="button" onClick={() => playSample(aiVoice, line)} disabled={!!aiBusy || !line} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-teal-600 px-3 py-1.5 text-xs font-bold text-teal-700 disabled:opacity-50">{aiBusy === 'sample:' + aiVoice ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Play className="h-3 w-3" />} Hear {(AI_VOICES[g].find(([k]) => k === aiVoice) || ['', 'this voice'])[1]} with this pitch and speed</button>}
                <p className="text-[11px] text-slate-500">{(AI_LANGS.find(([k]) => k === aiLang) || ['', aiLang])[1]} · the voice, pitch and speed you pick here are used for the voice-over.</p>
              </div>
            );
          })()}
          </>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { approveDirectorScript(); }} disabled={aiBusy === 'director-voice' || (mine && !myVoice)} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-br from-fuchsia-600 to-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60">{aiBusy === 'director-voice' ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Making the voice-over…</> : <><Mic className="h-4 w-4" /> Make the voice-over</>}</button>
            <button type="button" onClick={() => { const sm = dirPending.sceneMode; setMsg(`${dirPending.done} No voice-over yet - the script is in Voice-over when you want it.`); finishDirector(sm); }} disabled={aiBusy === 'director-voice'} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-60">Skip voice-over</button>
          </div>
        </div>
      )}
      {!clips.length && !projPick.length && !broPick.length && <p className="text-xs font-semibold text-amber-700">Choose your project photos above, or add your own photos or video clips first.</p>}
    </div>
  );
  const cameraEditor = (
    <div className="space-y-3 text-sm">
      <div><span className={label}>Camera move for all photos</span>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">{CAM_MOVES.map(([k, n, d]) => <button key={k} type="button" title={d} onClick={() => setAllMoves(k)} className={opt(allMove === k)}>{n}</button>)}</div>
      </div>
      <div><span className={label}>Camera speed</span><div className="grid grid-cols-3 gap-1.5">{CAM_SPEEDS.map(([v, n]) => <button key={v} type="button" onClick={() => setCamSpeed(v)} className={opt(camSpeed === v)}>{n}</button>)}</div></div>
      <div><span className={label}>Change between clips</span><div className="grid grid-cols-3 gap-1.5">{TRANSITIONS.map(([k, n, d]) => <button key={k} type="button" title={d} aria-label={`Change between all clips: ${n}`} onClick={() => { snap(); setAllTrans(k); setClips((cs) => cs.map((c) => (c.trans ? { ...c, trans: undefined } : c))); }} className={opt(allTrans === k && !clips.some((c, i) => i > 0 && c.trans && c.trans !== k))}>{n}</button>)}</div>
        {clips.some((c, i) => i > 0 && c.trans && c.trans !== allTrans) && <p className="mt-1 text-[11px] text-slate-500">Some clips have their own change (set in each clip). Pick one here to use it for all.</p>}</div>
      <label className="flex items-center gap-2 text-slate-700"><input type="checkbox" checked={endCard} onChange={(e) => setEndCard(e.target.checked)} className="accent-teal-600" /> End with a contact card for
        <select value={endDur} onChange={(e) => setEndDur(Number(e.target.value))} className="rounded border border-slate-300 px-1 py-0.5 text-sm">{[2, 3, 4, 5, 6, 7, 8, 10].concat([2, 3, 4, 5, 6, 7, 8, 10].includes(endDur) ? [] : [endDur]).map((n) => <option key={n} value={n}>{n}s</option>)}</select></label>
    </div>
  );
  if (isMobile) return (
    <div ref={rootRef} className="flex scroll-mt-14 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50" style={{ height: 'calc(100dvh - 4rem)' }}>
      {/* top bar */}
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-1.5">
        <Film className="h-5 w-5 shrink-0 text-teal-600" /><span className="hidden font-black text-slate-900 min-[440px]:inline">AD Video Maker</span>
        <button type="button" onClick={() => setSheet('director')} disabled={busy} aria-label="Create With AI Director" className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-gradient-to-br from-fuchsia-600 to-indigo-600 px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-50"><Wand2 className="h-4 w-4" /> <span className="hidden min-[440px]:inline">Create With </span>AI Director</button>
        {newBtn('icon px-2 py-1.5 text-xs')}
        <button type="button" onClick={() => { run(true); setSheet('export'); }} disabled={busy || !segs.length} className="ml-auto shrink-0 inline-flex items-center gap-1 rounded-lg bg-gradient-to-br from-teal-600 to-cyan-700 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50"><Download className="h-4 w-4" /> Make video</button>
      </div>
      {/* preview */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center p-2">
        {canvasEl('max-h-full max-w-full shadow-md')}
        <button type="button" onClick={() => canvasRef.current?.requestFullscreen?.().catch(() => {})} aria-label="Full screen" className="absolute bottom-2 right-2 rounded-lg bg-white/90 p-1.5 text-slate-700 shadow"><Maximize2 className="h-4 w-4" /></button>
        {msg && <button type="button" onClick={() => setMsg('')} className="absolute inset-x-2 top-2 rounded-lg bg-amber-50 px-3 py-2 text-left text-xs font-semibold text-amber-900 shadow">{msg} <span className="text-amber-700 underline">OK</span></button>}
      </div>
      {/* play controls */}
      {controlsRow}
      {/* timeline */}
      {timelineEl}
      {/* toolbar */}
      {toolbarEl}
      {/* bottom sheet */}
      {(sheet || recording) && (
        <>
          <div className="fixed inset-0 z-40 bg-slate-900/30" onClick={() => { if (!recording && !exporting) setSheet(null); }} />
          <div role="dialog" aria-label={SHEETS[sheet || 'voice']} className="fixed inset-x-0 bottom-0 z-50 flex max-h-[75vh] flex-col rounded-t-2xl bg-white shadow-2xl">
            <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2.5">
              <span className="mx-auto h-1 w-10 rounded-full bg-slate-200 absolute left-1/2 top-1 -translate-x-1/2" />
              <h2 className="font-bold text-teal-800">{SHEETS[sheet || 'voice']}</h2>
              <button type="button" onClick={() => setSheet(null)} disabled={recording || exporting} className="ml-auto inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1 text-sm font-bold text-white disabled:opacity-40">Done</button>
            </div>
            <div className="overflow-y-auto overscroll-contain px-4 pb-6 pt-3">
              {sheet === 'clip' && selClip && clipEditor}
              {sheet === 'camera' && cameraEditor}
              {sheet === 'director' && directorPanel}
              {sheet === 'export' && (exporting || result ? exportStatus : <p className="text-sm text-slate-500">Getting ready…</p>)}
              <SheetCtx.Provider value={sheet && !['clip', 'camera', 'export', 'director'].includes(sheet) ? sheet : recording ? 'voice' : null}>{settingsPanel}</SheetCtx.Provider>
            </div>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div ref={rootRef} className="scroll-mt-16 space-y-4">
      {/* title with the intro beside it */}
      <div className="lg:flex lg:items-baseline lg:gap-4">
        <h1 className="flex shrink-0 items-center gap-2 text-2xl font-black text-slate-950"><Film className="h-6 w-6 text-teal-600" /> AD Video Maker</h1>
        <p className="text-sm text-slate-500">Ad video from your photos and clips with your logos, offer, phone number, voice-over and music. Kept on your device, even if you leave this page, until you press New video.</p>
        <button type="button" onClick={() => setDirOpen((o) => !o)} className="mt-2 inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-br from-fuchsia-600 to-indigo-600 px-4 py-2 text-sm font-bold text-white shadow hover:from-fuchsia-700 hover:to-indigo-700 lg:ml-auto lg:mt-0"><Wand2 className="h-4 w-4" /> Create With AI Director</button>
        {(isAdmin || (refs && refs.length > 0)) && <button type="button" onClick={() => { setDirOpen(true); setTimeout(() => document.getElementById('ad-ref-library')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }} className="ml-2 mt-2 inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-2 text-sm font-bold text-indigo-700 hover:bg-indigo-50 lg:mt-0"><Film className="h-4 w-4" /> AD Reference Library{refs?.length ? ` (${refs.length})` : ''}</button>}
        {newBtn('ml-2 mt-2 px-3 py-2 text-sm lg:mt-0')}
      </div>
      {dirOpen && (
        <div className={`${box} border-fuchsia-200`}>
          <div className="mb-2 flex items-center gap-2">
            <h2 className="flex items-center gap-1.5 font-bold text-slate-900"><Wand2 className="h-4 w-4 text-fuchsia-600" /> Create With AI Director</h2>
            <button type="button" onClick={() => setDirOpen(false)} aria-label="Close" className="ml-auto rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </div>
          {directorPanel}
        </div>
      )}
      {msg && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">{msg}</p>}

      <FocusCtx.Provider value={focusReq}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
        {/* left: editor */}
        <div className="min-w-0 space-y-3">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 shadow-sm">
            {/* top bar */}
            <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
              <span className="text-sm font-semibold text-slate-600">{clips.length} clip{clips.length === 1 ? '' : 's'} · Length {fmtTime(total)}</span>
              <button type="button" onClick={() => run(true)} disabled={busy || !segs.length} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-br from-teal-600 to-cyan-700 px-4 py-2 text-sm font-bold text-white hover:from-teal-700 hover:to-cyan-800 disabled:opacity-50"><Download className="h-4 w-4" /> Make video</button>
            </div>
            {(exporting || result) && <div className="border-b border-slate-200 bg-white px-3 pb-3">{exportStatus}</div>}
            {/* preview */}
            <div className="relative flex items-center justify-center p-3">
              {canvasEl('h-auto max-h-[max(240px,calc(100vh-34rem))] w-auto max-w-full shadow-md')}
              <button type="button" onClick={() => canvasRef.current?.requestFullscreen?.().catch(() => {})} aria-label="Full screen" title="Full screen" className="absolute bottom-3 right-3 rounded-lg bg-white/90 p-1.5 text-slate-700 shadow hover:bg-white"><Maximize2 className="h-4 w-4" /></button>
            </div>
            {(logos.length > 0 || offer.trim()) && !playing && !exporting && <p className="-mt-2 pb-2 text-center text-xs text-slate-500">Tip: drag the {logos.length ? 'logos and the ' : ''}offer banner on the picture to place {logos.length ? 'them' : 'it'} anywhere.</p>}
            {controlsRow}
            {timelineEl}
            {toolbarEl}
          </div>

          {/* selected clip, or settings for all clips */}
          <div ref={deskPanelRef} className={`${box} scroll-mt-20`}>
            {selClip ? (
              <>
                <div className="mb-3 flex items-center gap-2">
                  <h2 className="font-bold text-slate-900">Clip {selClipIdx + 1} of {clips.length}</h2>
                  <button type="button" onClick={() => setSel(null)} className="ml-auto rounded-lg border border-slate-300 px-3 py-1 text-sm font-semibold text-slate-700 hover:bg-slate-50">Done</button>
                </div>
                {clipEditor}
              </>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <h2 className="font-bold text-slate-900">Photos &amp; video clips ({clips.length})</h2>
                  <button type="button" onClick={() => { setDirOpen(true); rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-300 px-3 py-2 text-sm font-bold text-fuchsia-700 hover:bg-fuchsia-50">From my projects</button>
                  <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-sm font-bold text-white hover:bg-teal-700 ${busy ? 'pointer-events-none opacity-50' : ''}`}>
                    <ImagePlus className="h-4 w-4" /> Add photos / videos
                    <input type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => { addFiles(e.target.files, -1); e.target.value = ''; }} />
                  </label>
                </div>
                <p className="mb-3 text-xs text-slate-500">{clips.length === 0 ? 'Add project photos, walkthrough clips or drone shots. They play in order with a smooth fade between them.' : 'Click a clip in the timeline to trim it, split it, move it or change its camera move.'}</p>
                {cameraEditor}
              </>
            )}
          </div>
        </div>

        {/* right: settings */}
        {settingsPanel}
      </div>
      </FocusCtx.Provider>
    </div>
  );
};

// "New video" starts the editor again from empty (a new key remounts it).
const AdVideoMakerPage: React.FC<{ isAdmin?: boolean }> = ({ isAdmin = false }) => {
  const [n, setN] = useState(0);
  return <AdVideoMaker key={n} isAdmin={isAdmin} onNew={() => setN((x) => x + 1)} />;
};
export default AdVideoMakerPage;
