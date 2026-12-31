// Admin builder for the Banner & Brochure Studio template library. Admins start
// from a starter layout, design it in the shared CreativeEditor over sample data
// (upload a background, drag/restyle elements, pick a theme) and save it to the
// shared library that builders see in their studio.
import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Pencil, Check, X } from 'lucide-react';
import { API_BASE } from '../lib/api';
import {
  loadImage, BANNER_SIZES, BROCHURE_PAGE, SAMPLE_DATA,
  type CreativeTemplate, type TemplatePage, type CreativeImages, type BannerSizeKey, type LoadedImage
} from '../lib/creatives';
import { builtinTemplates, cloneTemplate, THEME_LIST } from '../lib/creativeTemplates';
import CreativeEditor from './CreativeEditor';
import BannerMaker from './BannerMaker';
import { useQrImages } from '../lib/useQrImages';

const authHeader = () => ({ Authorization: `Bearer ${localStorage.getItem('token') || ''}` });
const api = async (path: string, method = 'GET', body?: object) => {
  const res = await fetch(`${API_BASE}/admin${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...authHeader() }, body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};

export default function AdminCreativeTemplates() {
  const [list, setList] = useState<CreativeTemplate[]>([]);
  const [kind, setKind] = useState<'banner' | 'brochure'>('banner');
  const [editing, setEditing] = useState<(Omit<CreativeTemplate, 'id'> & { id?: string }) | null>(null);
  const [sizeKey, setSizeKey] = useState<BannerSizeKey>('square');
  const [pageIdx, setPageIdx] = useState(0);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const bgCache = useRef<Map<string, LoadedImage>>(new Map());
  const [bgImg, setBgImg] = useState<HTMLImageElement | null>(null);
  const [imgVersion, setImgVersion] = useState(0);

  // Reference images (plain uploaded banners for inspiration — no editor).
  const [refs, setRefs] = useState<any[]>([]);
  const [refTitle, setRefTitle] = useState('');
  const [uploadingRef, setUploadingRef] = useState(false);
  const refFileRef = useRef<HTMLInputElement>(null);

  // The admin's own projects, so they can design a banner (and use references) here too.
  const [properties, setProperties] = useState<any[]>([]);
  const [showStudio, setShowStudio] = useState(false);

  const loadList = () => api('/creative-templates').then((d) => setList(Array.isArray(d.templates) ? d.templates : [])).catch(() => {});
  const loadRefs = () => api('/creative-references').then((d) => setRefs(Array.isArray(d.references) ? d.references : [])).catch(() => {});
  // Admins design for any approved project, not just their own listings.
  const loadProperties = async () => {
    try {
      const res = await fetch(`${API_BASE}/admin/properties`, { headers: authHeader() });
      if (res.ok) {
        const d = await res.json();
        const all = Array.isArray(d) ? d : [];
        setProperties(all.filter((p: any) => p.status === 'approved'));
      }
    } catch { /* ignore */ }
  };
  useEffect(() => { loadList(); loadRefs(); loadProperties(); }, []);

  const uploadRef = async (file?: File) => {
    if (!file) return;
    setErr(''); setUploadingRef(true);
    try {
      const fd = new FormData(); fd.append('file', file); fd.append('kind', kind); fd.append('title', refTitle.trim());
      const res = await fetch(`${API_BASE}/admin/creative-references`, { method: 'POST', headers: authHeader(), body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Upload failed.');
      setRefTitle(''); await loadRefs();
    } catch (e: any) { setErr(e?.message || 'Could not upload the reference.'); } finally { setUploadingRef(false); }
  };
  const deleteRef = async (id: string) => {
    if (!window.confirm('Delete this reference image?')) return;
    try { await api(`/creative-references/${id}`, 'DELETE'); await loadRefs(); } catch (e: any) { setErr(e?.message || 'Could not delete.'); }
  };
  useEffect(() => () => { bgCache.current.forEach((l) => l.revoke()); }, []);

  const ensureBg = async (url?: string): Promise<HTMLImageElement | null> => {
    if (!url) return null;
    const c = bgCache.current.get(url); if (c) return c.img;
    try { const li = await loadImage(url); bgCache.current.set(url, li); return li.img; } catch { return null; }
  };

  const currentPage: TemplatePage | null = editing ? editing.pages[Math.min(pageIdx, editing.pages.length - 1)] : null;
  useEffect(() => {
    let cancelled = false;
    const bg = currentPage?.background;
    if (bg?.type === 'image' && bg.url) ensureBg(bg.url).then((img) => { if (!cancelled) { setBgImg(img); setImgVersion((v) => v + 1); } });
    else setBgImg(null);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage?.background?.url, currentPage?.background?.type, pageIdx, editing?.name]);

  const qrImgs = useQrImages(editing as any, SAMPLE_DATA, () => setImgVersion((v) => v + 1));
  const images: CreativeImages = { logo: null, photos: [], background: bgImg, qr: qrImgs };
  const pageDims = () => (editing?.kind === 'banner' ? (BANNER_SIZES.find((s) => s.key === sizeKey) || BANNER_SIZES[0]) : BROCHURE_PAGE);

  const startNew = (base: CreativeTemplate) => {
    const c = cloneTemplate(base);
    setEditing({ ...c, id: undefined, source: 'admin' });
    setName(''); setCategory(''); setPageIdx(0); setErr(''); setMsg('');
  };
  const edit = (t: CreativeTemplate & { id?: string }) => {
    setEditing(cloneTemplate(t) as any); setName(t.name); setCategory(t.category || ''); setKind(t.kind); setPageIdx(0); setErr(''); setMsg('');
  };

  const updatePage = (p: TemplatePage) => {
    if (!editing) return;
    setEditing({ ...editing, pages: editing.pages.map((pg, i) => (i === Math.min(pageIdx, editing.pages.length - 1) ? p : pg)) });
  };
  const setTheme = (themeKey: string) => editing && setEditing({ ...editing, theme: themeKey });

  // Admin background upload → GridFS (served URL saved in the template JSON).
  const onUploadBackground = async (file: File): Promise<string> => {
    const fd = new FormData(); fd.append('file', file);
    const res = await fetch(`${API_BASE}/admin/creative-templates/bg`, { method: 'POST', headers: authHeader(), body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Upload failed.');
    return data.url;
  };

  const save = async () => {
    if (!editing) return;
    setErr(''); setMsg(''); setBusy('save');
    try {
      const payload = { id: editing.id, kind: editing.kind, name: name.trim() || 'Template', category: category.trim(), theme: editing.theme, pages: editing.pages, active: true };
      await api('/creative-templates', 'POST', payload);
      setMsg('Saved to the library.'); setEditing(null); await loadList();
    } catch (e: any) { setErr(e?.message || 'Could not save.'); } finally { setBusy(''); }
  };

  const remove = async (id?: string) => {
    if (!id || !window.confirm('Delete this template?')) return;
    try { await api(`/creative-templates/${id}`, 'DELETE'); await loadList(); } catch (e: any) { setErr(e?.message || 'Could not delete.'); }
  };
  const toggleActive = async (t: CreativeTemplate & { id?: string; active?: boolean }) => {
    try { await api('/creative-templates', 'POST', { ...t, active: !(t.active !== false) }); await loadList(); } catch (e: any) { setErr(e?.message || 'Could not update.'); }
  };

  if (editing) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setEditing(null)} className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700"><X size={15} /> Cancel</button>
          <span className="text-sm font-semibold capitalize text-slate-700">{editing.kind} template</span>
          {editing.kind === 'banner' ? (
            <div className="ml-auto flex flex-wrap gap-1">
              {BANNER_SIZES.map((s) => (
                <button key={s.key} type="button" onClick={() => setSizeKey(s.key)} className={`rounded-lg border px-2 py-1 text-xs font-semibold ${sizeKey === s.key ? 'border-teal-600 bg-teal-50' : 'border-slate-200 text-slate-600'}`}>{s.label}</button>
              ))}
            </div>
          ) : (
            <div className="ml-auto flex flex-wrap gap-1">
              {editing.pages.map((_, i) => (
                <button key={i} type="button" onClick={() => setPageIdx(i)} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${pageIdx === i ? 'border-teal-600 bg-teal-50' : 'border-slate-200 text-slate-600'}`}>Page {i + 1}</button>
              ))}
            </div>
          )}
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Template name" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category (e.g. Photo, Bold)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </div>

        <div className="mb-3">
          <p className="mb-1 text-xs font-bold text-slate-700">Theme</p>
          <div className="flex flex-wrap gap-1.5">
            {THEME_LIST.map((t) => (
              <button key={t.key} type="button" onClick={() => setTheme(t.key)} title={t.label}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${editing.theme === t.key ? 'border-teal-600 bg-teal-50' : 'border-slate-200'}`}>
                <span className="h-3 w-3 rounded-full" style={{ background: t.swatch }} /> {t.label}
              </button>
            ))}
          </div>
        </div>

        {err && <p className="mb-2 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
        <p className="mb-2 text-xs text-slate-500">Preview uses sample project data. Drag elements to place them; builders' real project data fills in automatically.</p>

        {currentPage && (
          <CreativeEditor page={currentPage} W={pageDims().w} H={pageDims().h} data={SAMPLE_DATA} images={images}
            themeKey={editing.theme} onChange={updatePage} onUploadBackground={onUploadBackground} imgVersion={imgVersion} />
        )}

        <div className="mt-3 flex items-center gap-2">
          <button type="button" disabled={busy === 'save'} onClick={save} className="flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"><Check size={16} /> {busy === 'save' ? 'Saving…' : 'Save to library'}</button>
          {msg && <span className="text-sm text-emerald-700">{msg}</span>}
        </div>
      </div>
    );
  }

  return (
    <div>
    {/* Design a banner for a project right here (same studio builders use —
        reference banners, "Use for my project", logo maker, elevation upload). */}
    <div className="mb-4 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-black text-slate-900">Design a banner / brochure for a project</h2>
        <button type="button" onClick={() => setShowStudio((s) => !s)} className="ml-auto rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-bold text-white">{showStudio ? 'Hide studio' : 'Open studio'}</button>
      </div>
      {!showStudio && <p className="mt-1 text-xs text-slate-500">Open the studio to pick a project, choose a reference banner and tap “Use for my project”, add your elevation image and logo, then download.</p>}
      {showStudio && <div className="mt-3"><BannerMaker properties={properties} /></div>}
    </div>

    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-black text-slate-900">Banner & Brochure templates</h2>
        <div className="ml-auto flex gap-1">
          {(['banner', 'brochure'] as const).map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-lg px-3 py-1.5 text-sm font-bold ${kind === k ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600'}`}>{k === 'banner' ? 'Banners' : 'Brochures'}</button>
          ))}
        </div>
      </div>
      {msg && <p className="mb-2 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{msg}</p>}
      {err && <p className="mb-2 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}

      <p className="mb-2 text-xs font-bold text-slate-700">Start a new {kind} from a layout:</p>
      <div className="mb-4 flex flex-wrap gap-2">
        {builtinTemplates(kind).map((b) => (
          <button key={b.id} type="button" onClick={() => startNew(b)} className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:border-teal-500"><Plus size={14} /> {b.name}</button>
        ))}
      </div>

      <p className="mb-2 text-xs font-bold text-slate-700">Library ({list.filter((t) => t.kind === kind).length})</p>
      <div className="space-y-2">
        {list.filter((t) => t.kind === kind).map((t: any) => (
          <div key={t.id} className="flex items-center gap-2 rounded-lg border border-slate-200 p-2">
            <span className="font-semibold text-slate-800">{t.name}</span>
            <span className="text-xs text-slate-400">{t.category}</span>
            <span className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-bold ${t.active !== false ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-500'}`}>{t.active !== false ? 'Live' : 'Hidden'}</span>
            <div className="ml-auto flex gap-1">
              <button type="button" onClick={() => toggleActive(t)} className="rounded border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600">{t.active !== false ? 'Hide' : 'Show'}</button>
              <button type="button" onClick={() => edit(t)} className="rounded border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600"><Pencil size={13} /></button>
              <button type="button" onClick={() => remove(t.id)} className="rounded border border-red-200 px-2 py-1 text-xs font-semibold text-red-600"><Trash2 size={13} /></button>
            </div>
          </div>
        ))}
        {!list.filter((t) => t.kind === kind).length && <p className="text-sm text-slate-400">No {kind} templates yet — start one from a layout above.</p>}
      </div>

      {/* Reference images (inspiration only — no editor) */}
      <div className="mt-6 border-t border-slate-200 pt-4">
        <p className="text-sm font-black text-slate-900">Reference {kind}s (inspiration)</p>
        <p className="mb-2 text-xs text-slate-500">Upload finished {kind} images for builders to browse. They recreate the look with their own photos/background — no need to build a template here.</p>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input value={refTitle} onChange={(e) => setRefTitle(e.target.value)} placeholder="Title (optional)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <input ref={refFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { uploadRef(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" disabled={uploadingRef} onClick={() => refFileRef.current?.click()} className="flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-60"><Plus size={14} /> {uploadingRef ? 'Uploading…' : 'Upload reference image'}</button>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {refs.filter((r) => r.kind === kind).map((r) => (
            <div key={r.id} className="group relative overflow-hidden rounded-lg border border-slate-200">
              <img src={r.url} alt={r.title || 'Reference'} className="h-36 w-full bg-slate-50 object-contain" />
              {r.title && <p className="truncate px-1.5 py-1 text-[11px] font-semibold text-slate-700">{r.title}</p>}
              <button type="button" onClick={() => deleteRef(r.id)} className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-red-600 shadow"><Trash2 size={13} /></button>
            </div>
          ))}
          {!refs.filter((r) => r.kind === kind).length && <p className="col-span-full text-sm text-slate-400">No reference {kind}s yet.</p>}
        </div>
      </div>
    </div>
    </div>
  );
}
