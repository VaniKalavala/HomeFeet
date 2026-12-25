// AD Video Maker: the builder's previous video kept in their account, so it opens on
// any device. Files go up one by one (each up to 60 MB), then the video is saved,
// which replaces the one before. The upload keeps going after "New video" reloads the
// editor; its progress is kept here so the new editor can show it.
import { API_BASE } from './api';

export type SavedInfo = { key: string; title: string; thumb: string; clips: number; seconds: number };
export type SavedVideo = SavedInfo & { savedAt: string; size: number; meta: unknown; files: Array<{ id: string; fileId: string; size: number; type: string }> };
export type SaveStatus = { state: 'idle' | 'saving' | 'done' | 'failed'; key: string; title: string; done: number; total: number; error: string };

const MAX_FILE = 60 * 1024 * 1024;
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token') || ''}` });
const errOf = async (r: Response, fallback: string) => { try { return ((await r.json()).error as string) || fallback; } catch { return fallback; } };

let status: SaveStatus = { state: 'idle', key: '', title: '', done: 0, total: 0, error: '' };
const listeners = new Set<(s: SaveStatus) => void>();
const set = (p: Partial<SaveStatus>) => { status = { ...status, ...p }; listeners.forEach((f) => f(status)); };
export const saveStatus = () => status;
export const onSaveStatus = (f: (s: SaveStatus) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
let running: Promise<boolean> | null = null;
export const savingNow = () => running;

type MetaWithResult = { result?: { file?: string } | null };

// Uploads a video (meta + its files) to the account. The made video (result) is left out
// when it is over 60 MB - it can be made again; any other file that big stops the upload.
export function uploadSaved(info: SavedInfo, meta: unknown, files: Record<string, Blob>) {
  const run = async () => {
    const m = { ...(meta as object) } as MetaWithResult;
    const ids = Object.keys(files).filter((id) => {
      if (files[id].size <= MAX_FILE) return true;
      if (m.result?.file === id) { m.result = null; return false; }
      return true; // checked below
    });
    set({ state: 'saving', key: info.key, title: info.title, done: 0, total: ids.length, error: '' });
    try {
      if (ids.some((id) => files[id].size > MAX_FILE)) throw new Error('A photo or clip is over 60 MB, too big to keep in your account.');
      const out: Array<{ id: string; fileId: string }> = [];
      let next = 0;
      const worker = async () => {
        while (next < ids.length) {
          const id = ids[next++];
          const fd = new FormData(); fd.append('file', files[id], id);
          const r = await fetch(`${API_BASE}/ads/saved-video/file`, { method: 'POST', headers: auth(), body: fd });
          if (!r.ok) throw new Error(await errOf(r, 'Could not upload the video.'));
          out.push({ id, fileId: (await r.json()).fileId });
          set({ done: status.done + 1 });
        }
      };
      await Promise.all([worker(), worker()]);
      const r = await fetch(`${API_BASE}/ads/saved-video`, { method: 'PUT', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ info, meta: m, files: out }) });
      if (!r.ok) throw new Error(await errOf(r, 'Could not save the video to your account.'));
      set({ state: 'done' });
      return true;
    } catch (e) {
      set({ state: 'failed', error: e instanceof Error ? e.message : 'Could not save the video to your account.' });
      return false;
    }
  };
  running = (running || Promise.resolve(true)).then(run, run).finally(() => { running = null; });
  return running;
}

export async function getSaved(): Promise<SavedVideo | null> {
  const r = await fetch(`${API_BASE}/ads/saved-video`, { headers: auth() });
  if (!r.ok) throw new Error(await errOf(r, 'Could not load your previous video.'));
  return (await r.json()).video || null;
}

export async function downloadSaved(v: SavedVideo, onFile?: (done: number, total: number) => void) {
  const files: Record<string, Blob> = {};
  let done = 0;
  for (const f of v.files) {
    const r = await fetch(`${API_BASE}/ads/saved-video/file/${f.fileId}`, { headers: auth() });
    if (!r.ok) throw new Error(await errOf(r, 'Could not download the video.'));
    const b = await r.blob();
    files[f.id] = f.type && b.type !== f.type ? new Blob([b], { type: f.type }) : b;
    onFile?.(++done, v.files.length);
  }
  return files;
}

export async function deleteSaved() {
  await fetch(`${API_BASE}/ads/saved-video`, { method: 'DELETE', headers: auth() }).catch(() => {});
}
