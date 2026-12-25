// AD Video Maker: keeps the builder's video (photos, clips, logos, voice-overs,
// script, settings and the last made video) on this device in IndexedDB, so it
// is still there when they come back, until they press "New video".
const DB = 'homefeet-ad-maker';
const DRAFTS = 'drafts';
const FILES = 'files';

let gen = 0; // bumped by clearDraft so a save that started before it is dropped

const open = () => new Promise<IDBDatabase>((res, rej) => {
  const q = indexedDB.open(DB, 1);
  q.onupgradeneeded = () => {
    const d = q.result;
    if (!d.objectStoreNames.contains(DRAFTS)) d.createObjectStore(DRAFTS);
    if (!d.objectStoreNames.contains(FILES)) d.createObjectStore(FILES);
  };
  q.onsuccess = () => res(q.result);
  q.onerror = () => rej(q.error);
});
const done = (t: IDBTransaction) => new Promise<void>((res, rej) => {
  t.oncomplete = () => res();
  t.onerror = () => rej(t.error);
  t.onabort = () => rej(t.error || new Error('aborted'));
});
const ask = <T>(q: IDBRequest<T>) => new Promise<T>((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });

type Stored<M> = { meta: M; files: string[]; savedAt: number };

export const draftGen = () => gen;

// Saves meta plus the files it uses. `fresh` holds only files not written before
// (by id); files of this draft that are no longer used are deleted.
export async function saveDraft<M>(user: string, meta: M, used: string[], fresh: Record<string, Blob>, startedGen: number) {
  const d = await open();
  try {
    if (startedGen !== gen) return false;
    const t = d.transaction([DRAFTS, FILES], 'readwrite');
    const drafts = t.objectStore(DRAFTS), files = t.objectStore(FILES);
    const old = await ask(drafts.get(user) as IDBRequest<Stored<M> | undefined>);
    const keep = new Set(used);
    (old?.files || []).filter((f) => !keep.has(f)).forEach((f) => files.delete(`${user}:${f}`));
    Object.entries(fresh).forEach(([id, b]) => files.put(b, `${user}:${id}`));
    drafts.put({ meta, files: used, savedAt: Date.now() } as Stored<M>, user);
    await done(t);
    return true;
  } finally { d.close(); }
}

export async function loadDraft<M>(user: string): Promise<{ meta: M; files: Record<string, Blob> } | null> {
  const d = await open();
  try {
    const t = d.transaction([DRAFTS, FILES], 'readonly');
    const s = await ask(t.objectStore(DRAFTS).get(user) as IDBRequest<Stored<M> | undefined>);
    if (!s) return null;
    const files: Record<string, Blob> = {};
    for (const f of s.files) {
      const b = await ask(t.objectStore(FILES).get(`${user}:${f}`) as IDBRequest<Blob | undefined>);
      if (b) files[f] = b;
    }
    return { meta: s.meta, files };
  } finally { d.close(); }
}

export async function clearDraft(user: string) {
  gen++;
  const d = await open();
  try {
    const t = d.transaction([DRAFTS, FILES], 'readwrite');
    const s = await ask(t.objectStore(DRAFTS).get(user) as IDBRequest<Stored<unknown> | undefined>);
    (s?.files || []).forEach((f) => t.objectStore(FILES).delete(`${user}:${f}`));
    t.objectStore(DRAFTS).delete(user);
    await done(t);
  } finally { d.close(); }
}

// ---- Previous videos: when the builder starts a new video, the old one is kept here
// (the last HIST_MAX per user, on this device) and can be opened again. Each one keeps
// its own copy of the files, under "hist:<user>:<id>:<file>".
const HIST_MAX = 1; // only the last previous video (a copy is also kept in the builder's account: lib/adSaved)
export type HistInfo = { id: string; title: string; savedAt: number; thumb: string; clips: number; seconds: number };
type HistStored<M> = Stored<M> & { info: Omit<HistInfo, 'id'> };
const hkey = (user: string, id: string) => `hist:${user}:${id}`;
const histRange = (user: string) => IDBKeyRange.bound(`hist:${user}:`, `hist:${user}:\uffff`);

const histEntries = async (t: IDBTransaction, user: string) => {
  const keys = await ask(t.objectStore(DRAFTS).getAllKeys(histRange(user)) as IDBRequest<IDBValidKey[]>);
  const out: Array<{ key: string; s: HistStored<unknown> }> = [];
  for (const k of keys) { const s = await ask(t.objectStore(DRAFTS).get(k) as IDBRequest<HistStored<unknown> | undefined>); if (s) out.push({ key: String(k), s }); }
  return out.sort((a, b) => b.s.savedAt - a.s.savedAt);
};
const dropHist = (t: IDBTransaction, key: string, s: HistStored<unknown>) => {
  (s.files || []).forEach((f) => t.objectStore(FILES).delete(`${key}:${f}`));
  t.objectStore(DRAFTS).delete(key);
};

// Moves the current video into Previous videos (and clears it). Gives its id, or '' when there is none.
export async function archiveDraft(user: string, info: Omit<HistInfo, 'id' | 'savedAt'>): Promise<string> {
  gen++;
  const d = await open();
  try {
    const t = d.transaction([DRAFTS, FILES], 'readwrite');
    const drafts = t.objectStore(DRAFTS), files = t.objectStore(FILES);
    const cur = await ask(drafts.get(user) as IDBRequest<Stored<unknown> | undefined>);
    if (!cur) { await done(t); return ''; }
    const now = Date.now(), id = now.toString(36), key = hkey(user, id);
    for (const f of cur.files) {
      const b = await ask(files.get(`${user}:${f}`) as IDBRequest<Blob | undefined>);
      if (b) files.put(b, `${key}:${f}`);
      files.delete(`${user}:${f}`);
    }
    drafts.put({ meta: cur.meta, files: cur.files, savedAt: now, info: { ...info, savedAt: now } } as HistStored<unknown>, key);
    drafts.delete(user);
    // keep only the newest HIST_MAX
    const all = await histEntries(t, user);
    all.slice(HIST_MAX).forEach((e) => dropHist(t, e.key, e.s));
    await done(t);
    return id;
  } finally { d.close(); }
}

export async function listHistory(user: string): Promise<HistInfo[]> {
  const d = await open();
  try {
    const t = d.transaction([DRAFTS], 'readonly');
    const all = await histEntries(t, user);
    return all.map((e) => ({ ...e.s.info, id: e.key.slice(hkey(user, '').length), savedAt: e.s.savedAt }));
  } finally { d.close(); }
}

// Makes a previous video the current one again (it leaves the list). The caller first
// moves the current video into the list (archiveDraft) so nothing is lost.
export async function restoreHistory(user: string, id: string) {
  gen++;
  const d = await open();
  try {
    const t = d.transaction([DRAFTS, FILES], 'readwrite');
    const drafts = t.objectStore(DRAFTS), files = t.objectStore(FILES);
    const key = hkey(user, id);
    const h = await ask(drafts.get(key) as IDBRequest<HistStored<unknown> | undefined>);
    if (!h) { await done(t); return false; }
    const cur = await ask(drafts.get(user) as IDBRequest<Stored<unknown> | undefined>);
    (cur?.files || []).forEach((f) => files.delete(`${user}:${f}`));
    for (const f of h.files) {
      const b = await ask(files.get(`${key}:${f}`) as IDBRequest<Blob | undefined>);
      if (b) files.put(b, `${user}:${f}`);
    }
    drafts.put({ meta: h.meta, files: h.files, savedAt: Date.now() } as Stored<unknown>, user);
    dropHist(t, key, h);
    await done(t);
    return true;
  } finally { d.close(); }
}

export async function deleteHistory(user: string, id: string) {
  const d = await open();
  try {
    const t = d.transaction([DRAFTS, FILES], 'readwrite');
    const key = hkey(user, id);
    const h = await ask(t.objectStore(DRAFTS).get(key) as IDBRequest<HistStored<unknown> | undefined>);
    if (h) dropHist(t, key, h);
    await done(t);
  } finally { d.close(); }
}

// A previous video with its files (to upload it, or to open it).
export async function readHistory<M>(user: string, id: string): Promise<{ meta: M; files: Record<string, Blob>; info: HistInfo } | null> {
  const d = await open();
  try {
    const t = d.transaction([DRAFTS, FILES], 'readonly');
    const key = hkey(user, id);
    const h = await ask(t.objectStore(DRAFTS).get(key) as IDBRequest<HistStored<M> | undefined>);
    if (!h) return null;
    const files: Record<string, Blob> = {};
    for (const f of h.files) { const b = await ask(t.objectStore(FILES).get(`${key}:${f}`) as IDBRequest<Blob | undefined>); if (b) files[f] = b; }
    return { meta: h.meta, files, info: { ...h.info, id, savedAt: h.savedAt } };
  } finally { d.close(); }
}

// Makes the given video (meta + files) the current one, replacing what is there.
export async function putDraft<M>(user: string, meta: M, files: Record<string, Blob>) {
  await clearDraft(user);
  return saveDraft(user, meta, Object.keys(files), files, gen);
}
