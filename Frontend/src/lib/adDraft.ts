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
