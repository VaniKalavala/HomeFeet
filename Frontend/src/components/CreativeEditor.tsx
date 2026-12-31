// Shared canvas editor for the Banner & Brochure studio. Renders one template
// page over the project's data and lets you move (drag), resize, restyle and
// show/hide each element, swap the background (project photo / uploaded image /
// solid colour) and recolour via the theme. Used by BannerMaker (bound to a
// real project) and AdminCreativeTemplates (bound to sample data).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, Image as ImageIcon, Bold, Italic, AlignLeft, AlignCenter, AlignRight, ChevronUp, ChevronDown, Plus, Trash2 } from 'lucide-react';
import {
  drawPage, hitTestLayer, layerPixelBox, THEMES, QR_BINDS, FONT_FAMILIES, loadStudioFonts, ensureFontsFor, SHAPE_STYLES,
  type TemplatePage, type Layer, type LayerType, type CreativeData, type CreativeImages, type ColorRef, type ThemeColors
} from '../lib/creatives';

// Elements the user can add to build richer styles (badges, headings, panels…).
const ADD_ELEMENTS: { label: string; make: () => Partial<Layer> & { type: LayerType } }[] = [
  { label: 'Heading', make: () => ({ type: 'text', label: 'Heading', text: 'Your heading', x: 0.1, y: 0.1, w: 0.8, h: 0.14, align: 'center', color: 'text', bold: true, fontScale: 9 }) },
  { label: 'Text', make: () => ({ type: 'text', label: 'Text', text: 'Your text here', x: 0.15, y: 0.4, w: 0.7, h: 0.1, align: 'center', color: 'text', fontScale: 5 }) },
  { label: 'Panel', make: () => ({ type: 'shape', label: 'Panel', x: 0.1, y: 0.42, w: 0.8, h: 0.18, color: 'accent', radius: 3, fillOpacity: 1 }) },
  { label: 'Photo tile', make: () => ({ type: 'photo', label: 'Photo tile', x: 0.62, y: 0.1, w: 0.3, h: 0.2, radius: 3, photoIndex: 0 }) },
  { label: 'Photo circle', make: () => ({ type: 'photo', label: 'Photo circle', mask: 'circle', ringColor: 'accent', x: 0.1, y: 0.62, w: 0.26, h: 0.26, photoIndex: 0 }) },
  { label: 'QR code', make: () => ({ type: 'qr', label: 'QR code', qrBind: 'location', x: 0.74, y: 0.74, w: 0.2, h: 0.2, radius: 2 }) }
];

// Ready-made badges/tags in different styles, so users can design richer banners.
// `bg` is a preview swatch for the button; `make` builds the layer.
const BADGE_PRESETS: { label: string; bg: string; make: () => Partial<Layer> & { type: LayerType } }[] = [
  { label: 'Special Offer', bg: '#0AA6A6', make: () => ({ type: 'text', label: 'Badge', text: 'SPECIAL OFFER', x: 0.3, y: 0.06, w: 0.4, h: 0.09, align: 'center', color: 'chipText', fill: 'accent', bold: true, fontScale: 4.5, radius: 4 }) },
  { label: 'New Launch', bg: '#e11d48', make: () => ({ type: 'text', label: 'Badge', text: 'NEW LAUNCH', x: 0.04, y: 0.05, w: 0.34, h: 0.09, align: 'center', color: '#ffffff', fill: '#e11d48', bold: true, fontScale: 4.5, radius: 1.5 }) },
  { label: 'Book Now', bg: '#2563eb', make: () => ({ type: 'text', label: 'Badge', text: 'BOOK NOW', x: 0.33, y: 0.85, w: 0.34, h: 0.1, align: 'center', color: '#ffffff', fill: '#2563eb', bold: true, fontScale: 5, radius: 6 }) },
  { label: 'Limited Period', bg: '#f59e0b', make: () => ({ type: 'text', label: 'Badge', text: 'LIMITED PERIOD', x: 0.28, y: 0.06, w: 0.44, h: 0.08, align: 'center', color: '#111111', fill: '#f59e0b', bold: true, fontScale: 4, radius: 1 }) },
  { label: 'Ready to Move', bg: '#16a34a', make: () => ({ type: 'text', label: 'Badge', text: 'READY TO MOVE', x: 0.04, y: 0.05, w: 0.38, h: 0.09, align: 'center', color: '#ffffff', fill: '#16a34a', bold: true, fontScale: 4.2, radius: 4 }) },
  { label: 'Pre-Launch', bg: '#7c3aed', make: () => ({ type: 'text', label: 'Badge', text: 'PRE-LAUNCH', x: 0.04, y: 0.05, w: 0.32, h: 0.09, align: 'center', color: '#ffffff', fill: '#7c3aed', bold: true, fontScale: 4.5, radius: 4 }) },
  { label: '% OFF', bg: '#dc2626', make: () => ({ type: 'text', label: 'Badge', text: '25% OFF', x: 0.74, y: 0.06, w: 0.2, h: 0.2, align: 'center', color: '#ffffff', fill: '#dc2626', bold: true, fontScale: 5, radius: 50 }) },
  { label: 'Sold Out', bg: '#334155', make: () => ({ type: 'text', label: 'Badge', text: 'SOLD OUT', x: 0.3, y: 0.45, w: 0.4, h: 0.1, align: 'center', color: '#ffffff', fill: '#334155', bold: true, fontScale: 5, radius: 1 }) },
  { label: 'Price Tag', bg: '#0f766e', make: () => ({ type: 'text', label: 'Badge', text: '₹65 L*', x: 0.05, y: 0.85, w: 0.26, h: 0.1, align: 'center', color: '#ffffff', fill: '#0f766e', bold: true, fontScale: 5.5, radius: 3 }) },
  { label: 'Open House', bg: '#be185d', make: () => ({ type: 'text', label: 'Badge', text: 'OPEN HOUSE', x: 0.33, y: 0.06, w: 0.34, h: 0.09, align: 'center', color: '#ffffff', fill: '#be185d', bold: true, fontScale: 4.5, radius: 6 }) }
];

const COLOR_TOKENS: { token: ColorRef; label: string }[] = [
  { token: 'text', label: 'Text' }, { token: 'accent', label: 'Accent' }, { token: 'sub', label: 'Muted' },
  { token: 'chip', label: 'Chip' }, { token: 'chipText', label: 'On chip' }, { token: 'onAccent', label: 'On accent' },
  { token: 'bg', label: 'Base' }, { token: '#ffffff', label: 'White' }, { token: '#111111', label: 'Black' }
];

type DragState = { mode: 'move' | 'resize'; id: string; startX: number; startY: number; ox: number; oy: number; ow: number; oh: number };

export default function CreativeEditor({
  page, W, H, data, images, themeKey, customTheme, onChange, onUploadBackground, onLayerImage, imgVersion = 0
}: {
  page: TemplatePage;
  W: number; H: number;
  data: CreativeData;
  images: CreativeImages;
  themeKey: string;
  customTheme?: ThemeColors;
  onChange: (page: TemplatePage) => void;
  onUploadBackground?: (file: File) => Promise<string>;
  onLayerImage?: (layerId: string, file: File | null) => void | Promise<void>;
  imgVersion?: number;
}) {
  const theme = customTheme || THEMES[themeKey] || THEMES.teal;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [selId, setSelId] = useState<string>('');
  const [, force] = useState(0);
  const [fontsReady, setFontsReady] = useState(0);
  const bgInputRef = useRef<HTMLInputElement>(null);
  const layerImgRef = useRef<HTMLInputElement>(null);

  const selected = page.layers.find((l) => l.id === selId) || null;

  // Inject the Google Fonts stylesheet once.
  useEffect(() => { loadStudioFonts(); }, []);

  // Load the specific fonts used on this page (on demand), then redraw so the
  // preview + export use them instead of a fallback.
  const usedFontKeys = page.layers.map((l) => l.font).filter(Boolean).join(',');
  useEffect(() => {
    let alive = true;
    ensureFontsFor(usedFontKeys ? usedFontKeys.split(',') : []).then(() => { if (alive) setFontsReady((n) => n + 1); });
    return () => { alive = false; };
  }, [usedFontKeys]);

  // Draw on any change.
  useEffect(() => {
    const c = canvasRef.current; if (!c) return;
    c.width = W; c.height = H;
    const ctx = c.getContext('2d'); if (!ctx) return;
    try { drawPage(ctx, W, H, page, data, theme, images); } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W, H, themeKey, imgVersion, fontsReady, JSON.stringify(page), JSON.stringify(data)]);

  const patchLayer = (id: string, patch: Partial<Layer>) =>
    onChange({ ...page, layers: page.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) });

  const addLayer = (partial: Partial<Layer> & { type: LayerType }) => {
    const maxZ = page.layers.reduce((m, l) => Math.max(m, l.z || 0), 0);
    const minZ = page.layers.reduce((m, l) => Math.min(m, l.z || 0), 0);
    const id = `u${Date.now().toString(36)}`;
    // Panels/shapes are decorative bands — drop them behind the text so they don't
    // cover it; everything else goes on top. (Use forward/back to re-order.)
    const z = partial.type === 'shape' ? minZ - 1 : maxZ + 1;
    const layer = { id, x: 0.2, y: 0.4, w: 0.6, h: 0.12, z, ...partial } as Layer;
    onChange({ ...page, layers: [...page.layers, layer] });
    setSelId(id);
  };
  const removeLayer = (id: string) => { onChange({ ...page, layers: page.layers.filter((l) => l.id !== id) }); setSelId(''); };

  // Press Delete/Backspace to remove the selected element (unless typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (!selId) return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      e.preventDefault();
      removeLayer(selId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId, page]);

  const moveZ = (id: string, dir: 1 | -1) => {
    const l = page.layers.find((x) => x.id === id); if (!l) return;
    patchLayer(id, { z: Math.max(0, (l.z || 0) + dir) });
  };

  // ---- pointer drag (move / resize) ----
  const relPoint = (e: React.PointerEvent) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { px: ((e.clientX - r.left) / r.width) * W, py: ((e.clientY - r.top) / r.height) * H, scale: W / r.width };
  };
  const HANDLE = 22; // px in display space

  const onDown = (e: React.PointerEvent) => {
    const { px, py, scale } = relPoint(e);
    // resize handle of the selected layer?
    if (selected) {
      const b = layerPixelBox(selected, W, H);
      const hx = b.x + b.w, hy = b.y + b.h;
      if (Math.abs(px - hx) <= HANDLE * scale && Math.abs(py - hy) <= HANDLE * scale) {
        dragRef.current = { mode: 'resize', id: selected.id, startX: px, startY: py, ox: selected.x, oy: selected.y, ow: selected.w, oh: selected.h };
        wrapRef.current!.setPointerCapture(e.pointerId); return;
      }
    }
    const hit = hitTestLayer(page, px, py, W, H);
    if (hit) {
      setSelId(hit.id);
      dragRef.current = { mode: 'move', id: hit.id, startX: px, startY: py, ox: hit.x, oy: hit.y, ow: hit.w, oh: hit.h };
      wrapRef.current!.setPointerCapture(e.pointerId);
    } else setSelId('');
  };
  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current; if (!d) return;
    const { px, py } = relPoint(e);
    const dx = (px - d.startX) / W, dy = (py - d.startY) / H;
    if (d.mode === 'move') {
      patchLayer(d.id, { x: Math.max(0, Math.min(1 - d.ow, d.ox + dx)), y: Math.max(0, Math.min(1 - d.oh, d.oy + dy)) });
    } else {
      patchLayer(d.id, { w: Math.max(0.05, Math.min(1 - d.ox, d.ow + dx)), h: Math.max(0.03, Math.min(1 - d.oy, d.oh + dy)) });
    }
  };
  const onUp = () => { dragRef.current = null; force((n) => n + 1); };

  const selBox = useMemo(() => (selected ? { left: `${selected.x * 100}%`, top: `${selected.y * 100}%`, width: `${selected.w * 100}%`, height: `${selected.h * 100}%` } : null), [selected]);

  const bg = page.background || { type: 'solid' };
  const setBg = (patch: Partial<typeof bg>) => onChange({ ...page, background: { ...bg, ...patch } });
  const handleBgFile = async (f?: File) => {
    if (!f) return;
    if (onUploadBackground) { const url = await onUploadBackground(f); setBg({ type: 'image', url, fileId: undefined }); }
  };

  const isText = selected && (selected.type === 'field' || selected.type === 'text');
  const isShape = selected && selected.type === 'shape';

  // Shape style picker (+ slant/taper slider) — shared by panels and badges, so a
  // user can taper/squeeze/skew either into ribbons, tags, arrows, etc.
  const renderShapeStyle = (lyr: Layer) => (
    <div>
      <p className="text-[11px] text-slate-600">Shape</p>
      <div className="flex flex-wrap gap-1">
        {SHAPE_STYLES.map((s) => (
          <button key={s.key} type="button" onClick={() => patchLayer(lyr.id, { shapeStyle: s.key })}
            className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${(lyr.shapeStyle || 'rect') === s.key ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>{s.label}</button>
        ))}
      </div>
      {(lyr.shapeStyle === 'parallelogram' || lyr.shapeStyle === 'trapezoid') && (
        <label className="mt-1 block text-[11px] text-slate-600">Slant / taper
          <input type="range" min={0} max={1} step={0.05} value={lyr.skew ?? 0.25} onChange={(e) => patchLayer(lyr.id, { skew: Number(e.target.value) })} className="w-full" />
        </label>
      )}
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
      {/* canvas + selection overlay */}
      <div className="flex items-start justify-center rounded-lg bg-slate-100 p-3">
        <div ref={wrapRef} className="relative inline-block touch-none select-none"
          style={{ maxHeight: 520 }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <canvas ref={canvasRef} className="block w-auto max-w-full rounded shadow" style={{ maxHeight: 520 }} />
          {selBox && (
            <div className="pointer-events-none absolute border-2 border-dashed border-[#0AA6A6]" style={selBox}>
              <span className="absolute -bottom-1 -right-1 h-4 w-4 rounded-sm border-2 border-[#0AA6A6] bg-white" />
            </div>
          )}
        </div>
      </div>

      {/* controls */}
      <div className="space-y-3 text-sm">
        {/* background */}
        <div className="rounded-lg border border-slate-200 p-2">
          <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><ImageIcon size={13} /> Background</p>
          <div className="flex flex-wrap gap-1">
            {(['photo', 'solid', 'gradient'] as const).map((t) => (
              <button key={t} type="button" onClick={() => setBg({ type: t, colors: t === 'solid' ? [theme.bg] : t === 'gradient' ? [theme.bg, theme.accent] : bg.colors })}
                className={`rounded border px-2 py-1 text-xs font-semibold capitalize ${bg.type === t ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200'}`}>{t === 'photo' ? 'Project photo' : t}</button>
            ))}
            <button type="button" onClick={() => bgInputRef.current?.click()}
              className={`rounded border px-2 py-1 text-xs font-semibold ${bg.type === 'image' ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200'}`}>Upload image</button>
            <input ref={bgInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => { handleBgFile(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
          {bg.type === 'solid' && (
            <input type="color" value={bg.colors?.[0] || theme.bg} onChange={(e) => setBg({ colors: [e.target.value] })} className="mt-2 h-7 w-full rounded" />
          )}
          {bg.type === 'gradient' && (
            <div className="mt-2 flex items-center gap-2">
              <input type="color" title="Top colour" value={bg.colors?.[0] || theme.bg} onChange={(e) => setBg({ colors: [e.target.value, bg.colors?.[1] || theme.accent] })} className="h-7 w-full rounded" />
              <input type="color" title="Bottom colour" value={bg.colors?.[1] || theme.accent} onChange={(e) => setBg({ colors: [bg.colors?.[0] || theme.bg, e.target.value] })} className="h-7 w-full rounded" />
            </div>
          )}
          {(bg.type === 'photo' || bg.type === 'image') && (
            <div className="mt-2 space-y-1">
              <label className="block text-[11px] text-slate-600">Zoom
                <input type="range" min={1} max={3} step={0.05} value={bg.scale ?? 1} onChange={(e) => setBg({ scale: Number(e.target.value) })} className="w-full" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[11px] text-slate-600">Left / right
                  <input type="range" min={-1} max={1} step={0.05} value={bg.offsetX ?? 0} onChange={(e) => setBg({ offsetX: Number(e.target.value) })} className="w-full" />
                </label>
                <label className="block text-[11px] text-slate-600">Up / down
                  <input type="range" min={-1} max={1} step={0.05} value={bg.offsetY ?? 0} onChange={(e) => setBg({ offsetY: Number(e.target.value) })} className="w-full" />
                </label>
              </div>
              {(bg.scale || bg.offsetX || bg.offsetY) ? (
                <button type="button" onClick={() => setBg({ scale: 1, offsetX: 0, offsetY: 0 })} className="text-[11px] font-semibold text-[#0AA6A6]">Reset photo fit</button>
              ) : null}
            </div>
          )}
        </div>

        {/* add elements — build richer styles (badges, headings, panels, photo tiles) */}
        <div className="rounded-lg border border-slate-200 p-2">
          <p className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700"><Plus size={13} /> Add element</p>
          <div className="flex flex-wrap gap-1">
            {ADD_ELEMENTS.map((a) => (
              <button key={a.label} type="button" onClick={() => addLayer(a.make())}
                className="rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0AA6A6]">+ {a.label}</button>
            ))}
          </div>
          <p className="mb-1 mt-2 text-[11px] font-bold text-slate-600">Badges & tags</p>
          <div className="flex flex-wrap gap-1">
            {BADGE_PRESETS.map((b) => (
              <button key={b.label} type="button" onClick={() => addLayer(b.make())}
                title={`Add "${b.label}" badge`}
                className="rounded-full px-2 py-1 text-[10px] font-bold text-white hover:opacity-90" style={{ background: b.bg }}>+ {b.label}</button>
            ))}
          </div>
        </div>

        {/* layers list */}
        <div className="rounded-lg border border-slate-200 p-2">
          <p className="mb-1 text-xs font-bold text-slate-700">Elements — tap to select, drag on the picture to move</p>
          <div className="flex flex-wrap gap-1">
            {page.layers.map((l) => (
              <span key={l.id} className={`flex items-center gap-1 rounded border px-1.5 py-1 text-[11px] ${selId === l.id ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200'}`}>
                <button type="button" onClick={() => setSelId(l.id)} className={l.hidden ? 'text-slate-400 line-through' : 'font-semibold text-slate-700'}>{l.label || l.bind || l.type}</button>
                <button type="button" onClick={() => patchLayer(l.id, { hidden: !l.hidden })} title={l.hidden ? 'Show' : 'Hide'}>{l.hidden ? <EyeOff size={12} /> : <Eye size={12} />}</button>
              </span>
            ))}
          </div>
        </div>

        {/* selected element controls */}
        {selected ? (
          <div className="space-y-2 rounded-lg border border-slate-200 p-2">
            <p className="text-xs font-bold text-slate-700">{selected.label || selected.type}</p>

            {selected.type === 'text' && (
              <input value={selected.text || ''} onChange={(e) => patchLayer(selected.id, { text: e.target.value })} placeholder="Text" className="w-full rounded border border-slate-300 px-2 py-1 text-xs" />
            )}

            {selected.type === 'field' && (
              <div>
                <input value={selected.text || ''} onChange={(e) => patchLayer(selected.id, { text: e.target.value })}
                  placeholder={`Edit text (default: project ${selected.bind || 'field'})`}
                  className="w-full rounded border border-slate-300 px-2 py-1 text-xs" />
                {selected.text ? (
                  <button type="button" onClick={() => patchLayer(selected.id, { text: '' })} className="mt-0.5 text-[10px] font-semibold text-[#0AA6A6]">Reset to project data</button>
                ) : (
                  <p className="mt-0.5 text-[10px] text-slate-400">Leave blank to use the project’s {selected.bind || 'value'} automatically.</p>
                )}
              </div>
            )}

            {(isText || selected.type === 'logo') && (
              <label className="block text-[11px] text-slate-600">Size
                <input type="range" min={2} max={14} step={0.5}
                  value={selected.fontScale || 5}
                  onChange={(e) => patchLayer(selected.id, { fontScale: Number(e.target.value) })}
                  className="w-full" />
              </label>
            )}

            {(isShape || selected.type === 'logo' || selected.type === 'photo' || selected.type === 'photoGrid' || selected.type === 'unitsTable' || selected.type === 'qr') && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[11px] text-slate-600">Width
                  <input type="range" min={2} max={100} step={1} value={Math.round(selected.w * 100)}
                    onChange={(e) => patchLayer(selected.id, { w: Math.max(0.02, Math.min(1, Number(e.target.value) / 100)) })} className="w-full" />
                </label>
                <label className="block text-[11px] text-slate-600">Height
                  <input type="range" min={2} max={100} step={1} value={Math.round(selected.h * 100)}
                    onChange={(e) => patchLayer(selected.id, { h: Math.max(0.02, Math.min(1, Number(e.target.value) / 100)) })} className="w-full" />
                </label>
              </div>
            )}

            {/* Position — move any element precisely in both directions */}
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-[11px] text-slate-600">Left / right
                <input type="range" min={0} max={100} step={1} value={Math.round(selected.x * 100)}
                  onChange={(e) => patchLayer(selected.id, { x: Math.max(0, Math.min(1 - selected.w, Number(e.target.value) / 100)) })} className="w-full" />
              </label>
              <label className="block text-[11px] text-slate-600">Up / down
                <input type="range" min={0} max={100} step={1} value={Math.round(selected.y * 100)}
                  onChange={(e) => patchLayer(selected.id, { y: Math.max(0, Math.min(1 - selected.h, Number(e.target.value) / 100)) })} className="w-full" />
              </label>
            </div>

            {isText && (
              <>
                <label className="block text-[11px] text-slate-600">Font
                  <select value={selected.font || 'sans'} onChange={(e) => patchLayer(selected.id, { font: e.target.value })} className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs">
                    {[...new Set(FONT_FAMILIES.map((f) => f.cat))].map((cat) => (
                      <optgroup key={cat} label={cat}>
                        {FONT_FAMILIES.filter((f) => f.cat === cat).map((f) => (
                          <option key={f.key} value={f.key} style={{ fontFamily: f.stack }}>{f.label}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <div className="flex gap-1">
                  <button type="button" onClick={() => patchLayer(selected.id, { bold: !selected.bold })} className={`rounded border p-1 ${selected.bold ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200'}`}><Bold size={13} /></button>
                  <button type="button" onClick={() => patchLayer(selected.id, { italic: !selected.italic })} className={`rounded border p-1 ${selected.italic ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200'}`}><Italic size={13} /></button>
                  {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([a, Icon]) => (
                    <button key={a} type="button" onClick={() => patchLayer(selected.id, { align: a })} className={`rounded border p-1 ${(selected.align || 'left') === a ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200'}`}><Icon size={13} /></button>
                  ))}
                </div>
                <div>
                  <p className="text-[11px] text-slate-600">Text colour</p>
                  <div className="flex flex-wrap gap-1">
                    {COLOR_TOKENS.map((c) => (
                      <button key={c.token} type="button" title={c.label} onClick={() => patchLayer(selected.id, { color: c.token })}
                        className={`h-5 w-5 rounded border ${selected.color === c.token ? 'ring-2 ring-[#0AA6A6]' : 'border-slate-300'}`}
                        style={{ background: (theme as any)?.[c.token] || c.token }} />
                    ))}
                    <input type="color" value={/^#/.test(selected.color || '') ? selected.color : '#ffffff'} onChange={(e) => patchLayer(selected.id, { color: e.target.value })} className="h-5 w-6 rounded border border-slate-300" />
                  </div>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  <input type="checkbox" checked={!!selected.fill} onChange={(e) => patchLayer(selected.id, { fill: e.target.checked ? 'chip' : undefined })} />
                  Background behind text
                </label>
                {selected.fill && (
                  <>
                    <div className="flex flex-wrap gap-1">
                      {COLOR_TOKENS.slice(0, 7).map((c) => (
                        <button key={c.token} type="button" title={c.label} onClick={() => patchLayer(selected.id, { fill: c.token })}
                          className={`h-5 w-5 rounded border ${selected.fill === c.token ? 'ring-2 ring-[#0AA6A6]' : 'border-slate-300'}`}
                          style={{ background: (theme as any)?.[c.token] || c.token }} />
                      ))}
                      <input type="color" value={/^#/.test(selected.fill || '') ? selected.fill : '#0AA6A6'} onChange={(e) => patchLayer(selected.id, { fill: e.target.value })} className="h-5 w-6 rounded border border-slate-300" />
                    </div>
                    {renderShapeStyle(selected)}
                  </>
                )}
              </>
            )}

            {isShape && (
              <>
                <input type="color" value={/^#/.test(selected.color || '') ? selected.color : '#000000'} onChange={(e) => patchLayer(selected.id, { color: e.target.value })} className="h-7 w-full rounded" />
                <label className="block text-[11px] text-slate-600">Opacity
                  <input type="range" min={0} max={1} step={0.05} value={selected.fillOpacity ?? 1} onChange={(e) => patchLayer(selected.id, { fillOpacity: Number(e.target.value) })} className="w-full" />
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  <input type="checkbox" checked={!!selected.gradient} onChange={(e) => patchLayer(selected.id, { gradient: e.target.checked })} /> Fade (scrim)
                </label>
                {!selected.gradient && renderShapeStyle(selected)}
              </>
            )}

            {selected.type === 'photo' && (
              <>
                <div>
                  <p className="text-[11px] text-slate-600">Shape</p>
                  <div className="flex gap-1">
                    {(['rect', 'circle'] as const).map((m) => (
                      <button key={m} type="button" onClick={() => patchLayer(selected.id, { mask: m })}
                        className={`rounded border px-2 py-1 text-[11px] font-semibold ${(selected.mask || 'rect') === m ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>{m === 'rect' ? 'Rectangle' : 'Circle'}</button>
                    ))}
                  </div>
                </div>
                {onLayerImage && (
                  <div>
                    <p className="text-[11px] text-slate-600">Your own image (amenities, floor plan, anything)</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1">
                      <input ref={layerImgRef} type="file" accept="image/*" className="hidden"
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) onLayerImage(selected.id, f); e.currentTarget.value = ''; }} />
                      <button type="button" onClick={() => layerImgRef.current?.click()} className="rounded bg-slate-800 px-2 py-1 text-[11px] font-bold text-white">Upload image</button>
                      {images.custom?.[selected.id] && (
                        <button type="button" onClick={() => onLayerImage(selected.id, null)} className="rounded border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-600">Use project photo</button>
                      )}
                    </div>
                  </div>
                )}
                <label className="block text-[11px] text-slate-600">Or project photo #
                  <input type="number" min={1} max={8} value={(selected.photoIndex || 0) + 1}
                    onChange={(e) => patchLayer(selected.id, { photoIndex: Math.max(0, Number(e.target.value) - 1) })}
                    className="ml-2 w-16 rounded border border-slate-300 px-2 py-0.5 text-xs" />
                </label>
                {selected.mask === 'circle' && (
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                    <input type="checkbox" checked={!!selected.ringColor} onChange={(e) => patchLayer(selected.id, { ringColor: e.target.checked ? 'accent' : undefined })} /> Coloured ring
                  </label>
                )}
              </>
            )}

            {selected.type === 'qr' && (
              <>
                <div>
                  <p className="text-[11px] text-slate-600">QR links to</p>
                  <div className="flex flex-wrap gap-1">
                    {QR_BINDS.map((q) => (
                      <button key={q.key} type="button" onClick={() => patchLayer(selected.id, { qrBind: q.key })}
                        className={`rounded border px-2 py-1 text-[11px] font-semibold ${(selected.qrBind || 'location') === q.key ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200 text-slate-600'}`}>{q.label}</button>
                    ))}
                  </div>
                </div>
                {selected.qrBind === 'custom' && (
                  <input value={selected.text || ''} onChange={(e) => patchLayer(selected.id, { text: e.target.value })} placeholder="https://…" className="w-full rounded border border-slate-300 px-2 py-1 text-xs" />
                )}
                <p className="text-[11px] text-slate-400">Add a small text label (e.g. “Location”) above it if you like.</p>
              </>
            )}

            <div className="flex items-center gap-1 pt-1">
              <button type="button" onClick={() => moveZ(selected.id, 1)} className="rounded border border-slate-200 p-1" title="Bring forward"><ChevronUp size={13} /></button>
              <button type="button" onClick={() => moveZ(selected.id, -1)} className="rounded border border-slate-200 p-1" title="Send back"><ChevronDown size={13} /></button>
              <button type="button" onClick={() => patchLayer(selected.id, { hidden: true })} className="ml-auto rounded border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600">Hide</button>
              <button type="button" onClick={() => removeLayer(selected.id)} title="Delete element (or press Delete)" className="rounded border border-red-200 p-1 text-red-600"><Trash2 size={13} /></button>
            </div>
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">Tap an element on the picture or in the list to edit it. Drag to move; drag the corner to resize.</p>
        )}
      </div>
    </div>
  );
}
