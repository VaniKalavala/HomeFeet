// Shared canvas editor for the Banner & Brochure studio. Renders one template
// page over the project's data and lets you move (drag), resize, restyle and
// show/hide each element, swap the background (project photo / uploaded image /
// solid colour) and recolour via the theme. Used by BannerMaker (bound to a
// real project) and AdminCreativeTemplates (bound to sample data).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, Image as ImageIcon, Bold, AlignLeft, AlignCenter, AlignRight, ChevronUp, ChevronDown } from 'lucide-react';
import {
  drawPage, hitTestLayer, layerPixelBox, THEMES,
  type TemplatePage, type Layer, type CreativeData, type CreativeImages, type ColorRef
} from '../lib/creatives';

const COLOR_TOKENS: { token: ColorRef; label: string }[] = [
  { token: 'text', label: 'Text' }, { token: 'accent', label: 'Accent' }, { token: 'sub', label: 'Muted' },
  { token: 'chip', label: 'Chip' }, { token: 'chipText', label: 'On chip' }, { token: 'onAccent', label: 'On accent' },
  { token: 'bg', label: 'Base' }, { token: '#ffffff', label: 'White' }, { token: '#111111', label: 'Black' }
];

type DragState = { mode: 'move' | 'resize'; id: string; startX: number; startY: number; ox: number; oy: number; ow: number; oh: number };

export default function CreativeEditor({
  page, W, H, data, images, themeKey, onChange, onUploadBackground, imgVersion = 0
}: {
  page: TemplatePage;
  W: number; H: number;
  data: CreativeData;
  images: CreativeImages;
  themeKey: string;
  onChange: (page: TemplatePage) => void;
  onUploadBackground?: (file: File) => Promise<string>;
  imgVersion?: number;
}) {
  const theme = THEMES[themeKey] || THEMES.teal;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [selId, setSelId] = useState<string>('');
  const [, force] = useState(0);
  const bgInputRef = useRef<HTMLInputElement>(null);

  const selected = page.layers.find((l) => l.id === selId) || null;

  // Draw on any change.
  useEffect(() => {
    const c = canvasRef.current; if (!c) return;
    c.width = W; c.height = H;
    const ctx = c.getContext('2d'); if (!ctx) return;
    try { drawPage(ctx, W, H, page, data, theme, images); } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W, H, themeKey, imgVersion, JSON.stringify(page), JSON.stringify(data)]);

  const patchLayer = (id: string, patch: Partial<Layer>) =>
    onChange({ ...page, layers: page.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) });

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

            {(isText || selected.type === 'logo' || isShape) && (
              <label className="block text-[11px] text-slate-600">Size
                <input type="range" min={isShape ? 1 : 2} max={isShape ? 100 : 14} step={0.5}
                  value={isShape ? Math.round(selected.w * 100) : (selected.fontScale || 5)}
                  onChange={(e) => patchLayer(selected.id, isShape ? { w: Number(e.target.value) / 100 } : { fontScale: Number(e.target.value) })}
                  className="w-full" />
              </label>
            )}

            {isText && (
              <>
                <div className="flex gap-1">
                  <button type="button" onClick={() => patchLayer(selected.id, { bold: !selected.bold })} className={`rounded border p-1 ${selected.bold ? 'border-[#0AA6A6] bg-[#0AA6A6]/10' : 'border-slate-200'}`}><Bold size={13} /></button>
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
                        style={{ background: (THEMES[themeKey] as any)?.[c.token] || c.token }} />
                    ))}
                    <input type="color" value={/^#/.test(selected.color || '') ? selected.color : '#ffffff'} onChange={(e) => patchLayer(selected.id, { color: e.target.value })} className="h-5 w-6 rounded border border-slate-300" />
                  </div>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  <input type="checkbox" checked={!!selected.fill} onChange={(e) => patchLayer(selected.id, { fill: e.target.checked ? 'chip' : undefined })} />
                  Background behind text
                </label>
                {selected.fill && (
                  <div className="flex flex-wrap gap-1">
                    {COLOR_TOKENS.slice(0, 7).map((c) => (
                      <button key={c.token} type="button" title={c.label} onClick={() => patchLayer(selected.id, { fill: c.token })}
                        className={`h-5 w-5 rounded border ${selected.fill === c.token ? 'ring-2 ring-[#0AA6A6]' : 'border-slate-300'}`}
                        style={{ background: (THEMES[themeKey] as any)?.[c.token] || c.token }} />
                    ))}
                  </div>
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
              </>
            )}

            <div className="flex items-center gap-1 pt-1">
              <button type="button" onClick={() => moveZ(selected.id, 1)} className="rounded border border-slate-200 p-1" title="Bring forward"><ChevronUp size={13} /></button>
              <button type="button" onClick={() => moveZ(selected.id, -1)} className="rounded border border-slate-200 p-1" title="Send back"><ChevronDown size={13} /></button>
              <button type="button" onClick={() => patchLayer(selected.id, { hidden: true })} className="ml-auto rounded border border-red-200 px-2 py-1 text-xs font-semibold text-red-600">Hide</button>
            </div>
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">Tap an element on the picture or in the list to edit it. Drag to move; drag the corner to resize.</p>
        )}
      </div>
    </div>
  );
}
